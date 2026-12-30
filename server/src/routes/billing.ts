import { Router } from 'express'
import type { RequestHandler } from 'express'
import { z } from 'zod'
import { Prisma } from '@prisma/client'
import type { AppContext } from '../lib/access.js'
import { assertWritable, assertZoneAccess, requirePrisma, writeAudit } from '../lib/access.js'
import { addPeriod, billingInfo, CURRENCY, planLimits, priceMinor, spotLimitFor } from '../lib/billing.js'
import { badRequest, conflict, notFound, unauthorized } from '../lib/errors.js'
import { enqueueJob } from '../lib/jobs.js'
import { paymentReceiptEmail } from '../lib/email-templates.js'
import { randomToken } from './helpers.js'
import type { AuthMember } from '../middleware/auth.js'

const planSchema = z.enum(['Starter', 'Growth', 'Pro'])
const cycleSchema = z.enum(['Monthly', 'Yearly'])

export function billingStateFromSubscription(sub: { plan: string; cycle: string; status: string; trialEndsAt: Date | null; paidUntil: Date | null; lockedAt: Date | null; suspendedAt: Date | null; createdAt: Date } | null) {
  if (!sub) return null
  return {
    plan: sub.plan === 'STARTER' ? 'Starter' as const : sub.plan === 'PRO' ? 'Pro' as const : 'Growth' as const,
    method: 'Paystack' as const,
    cycle: sub.cycle === 'YEARLY' ? 'Yearly' as const : 'Monthly' as const,
    trialEnds: sub.trialEndsAt?.getTime(), paidUntil: sub.paidUntil?.getTime(), manualLock: Boolean(sub.lockedAt || sub.suspendedAt), custom: false,
  }
}

function invoiceOut(invoice: { id: string; number: string; amountMinor: number; currency: string; status: string; method: string; reference: string | null; paystackReference: string | null; paidAt: Date | null; createdAt: Date; periodStart: Date | null; periodEnd: Date | null }) {
  return {
    id: invoice.id, number: invoice.number, amountMinor: invoice.amountMinor, amount: invoice.amountMinor / 100, currency: invoice.currency,
    status: invoice.status, method: invoice.method, reference: invoice.reference ?? invoice.paystackReference ?? undefined,
    date: (invoice.paidAt ?? invoice.createdAt).getTime(), periodStart: invoice.periodStart?.getTime(), periodEnd: invoice.periodEnd?.getTime(),
  }
}

export async function completePaystackPayment(
  ctx: AppContext,
  input: { reference: string; amountMinor: number; currency: string; customerCode?: string; paidAt?: Date },
): Promise<{ duplicate: boolean; invoiceId?: string; hotelId?: string }> {
  const prisma = requirePrisma(ctx)
  const invoice = await prisma.invoice.findUnique({ where: { paystackReference: input.reference } })
  if (!invoice) throw notFound('Payment reference was not found.', 'PAYMENT_NOT_FOUND')
  if (invoice.status === 'paid') return { duplicate: true, invoiceId: invoice.id, hotelId: invoice.hotelId }
  if (input.amountMinor !== invoice.amountMinor) throw badRequest('Payment amount does not match the invoice.', 'AMOUNT_MISMATCH')
  if (input.currency.toUpperCase() !== invoice.currency.toUpperCase()) throw badRequest('Payment currency does not match the invoice.', 'CURRENCY_MISMATCH')
  let meta: { plan?: string; cycle?: string } = {}
  try { meta = JSON.parse(invoice.notes ?? '{}') as { plan?: string; cycle?: string } } catch { meta = {} }
  const plan = (meta.plan === 'STARTER' || meta.plan === 'GROWTH' || meta.plan === 'PRO' ? meta.plan : undefined) as 'STARTER' | 'GROWTH' | 'PRO' | undefined
  const cycle = (meta.cycle === 'MONTHLY' || meta.cycle === 'YEARLY' ? meta.cycle : undefined) as 'MONTHLY' | 'YEARLY' | undefined
  const result = await prisma.$transaction(async tx => {
    const sub = await tx.subscription.findUniqueOrThrow({ where: { hotelId: invoice.hotelId } })
    const paidAt = input.paidAt ?? new Date()
    const base = new Date(Math.max(paidAt.getTime(), (sub.paidUntil ?? sub.trialEndsAt ?? paidAt).getTime()))
    const nextCycle = cycle ?? sub.cycle
    const paidUntil = addPeriod(base, nextCycle)
    const periodStart = sub.paidUntil ?? sub.trialEndsAt ?? paidAt
    // Claim the invoice atomically so two concurrent webhooks can never extend access twice.
    const claimed = await tx.invoice.updateMany({ where: { id: invoice.id, status: { not: 'paid' } }, data: { status: 'paid', paidAt, periodStart, periodEnd: paidUntil } })
    if (claimed.count === 0) return { duplicate: true as const, invoiceId: invoice.id, hotelId: invoice.hotelId }
    await tx.subscription.update({
      where: { hotelId: invoice.hotelId },
      data: {
        plan: plan ?? sub.plan, cycle: nextCycle, paidUntil, status: 'ACTIVE', lockedAt: null,
        ...(input.customerCode ? { paystackCustomerCode: input.customerCode } : {}),
      },
    })
    await tx.auditLog.create({ data: { hotelId: invoice.hotelId, action: ctx.adapters.payment.mode === 'fake' ? 'Sample payment recorded' : 'Payment received', target: invoice.number, details: `${plan ?? sub.plan} · ${nextCycle === 'YEARLY' ? 'Yearly' : 'Monthly'} · ${input.currency.toUpperCase()} ${(invoice.amountMinor / 100).toFixed(2)}.`, before: sub.status, after: 'ACTIVE' } })
    const owner = await tx.user.findFirst({ where: { hotelId: invoice.hotelId, role: 'OWNER', status: 'ACTIVE' }, select: { email: true, name: true } })
    const hotel = await tx.hotel.findUniqueOrThrow({ where: { id: invoice.hotelId }, select: { name: true, contactEmail: true } })
    const to = owner?.email || hotel.contactEmail
    if (to) {
      const receiptEmail = paymentReceiptEmail({ name: owner?.name ?? hotel.name, hotelName: hotel.name, amount: (invoice.amountMinor / 100).toFixed(2), currency: input.currency.toUpperCase(), invoiceNumber: invoice.number, paidUntil: paidUntil.toUTCString(), appUrl: ctx.env.appUrl })
      await enqueueJob(tx, 'SEND_EMAIL', {
        to, subject: receiptEmail.subject, body: receiptEmail.text, html: receiptEmail.html, kind: 'receipt', hotelId: invoice.hotelId,
      })
    }
    return { duplicate: false as const, invoiceId: invoice.id, hotelId: invoice.hotelId }
  })
  return result
}

export function createBillingRouter(ctx: AppContext, deps: { requireBilling: RequestHandler }): Router {
  const router = Router()

  router.get('/', deps.requireBilling, async (req, res) => {
    const prisma = requirePrisma(ctx)
    const member = req.member as AuthMember
    const now = Date.now()
    const [subscription, invoices, spotCount, reviews30d, hotel] = await Promise.all([
      prisma.subscription.findUnique({ where: { hotelId: member.hotelId } }),
      prisma.invoice.findMany({ where: { hotelId: member.hotelId }, orderBy: { createdAt: 'desc' }, take: 100 }),
      prisma.spot.count({ where: { hotelId: member.hotelId } }),
      prisma.review.count({ where: { hotelId: member.hotelId, createdAt: { gte: new Date(now - 30 * 86_400_000) } } }),
      prisma.hotel.findUniqueOrThrow({ where: { id: member.hotelId }, select: { name: true, contactEmail: true } }),
    ])
    const info = billingInfo(subscription, now)
    const limit = spotLimitFor(subscription, now)
    res.json({
      state: billingStateFromSubscription(subscription),
      stage: info.stage, readOnly: info.locked, activeTrial: info.activeTrial, trialDays: info.trialDays, paymentDays: info.paymentDays, graceDays: info.graceDays,
      invoices: invoices.map(invoiceOut),
      usage: { spots: spotCount, spotLimit: limit, reviews30d },
      plans: (['STARTER', 'GROWTH', 'PRO'] as const).map(plan => ({ id: plan, name: plan === 'STARTER' ? 'Starter' : plan === 'GROWTH' ? 'Growth' : 'Pro', spots: planLimits[plan], monthlyMinor: priceMinor(plan, 'MONTHLY'), yearlyMinor: priceMinor(plan, 'YEARLY') })),
      currency: CURRENCY,
      paymentMode: ctx.adapters.payment.mode,
      checkoutEnabled: ctx.adapters.payment.mode !== 'disabled',
      hotelName: hotel.name,
    })
  })

  router.post('/checkout', deps.requireBilling, async (req, res) => {
    const prisma = requirePrisma(ctx)
    const member = req.member as AuthMember
    const body = z.object({ plan: planSchema, cycle: cycleSchema }).parse(req.body)
    const [subscription, hotel, spotCount, owner] = await Promise.all([
      prisma.subscription.findUnique({ where: { hotelId: member.hotelId } }),
      prisma.hotel.findUniqueOrThrow({ where: { id: member.hotelId }, select: { name: true, contactEmail: true } }),
      prisma.spot.count({ where: { hotelId: member.hotelId } }),
      prisma.user.findFirst({ where: { hotelId: member.hotelId, role: 'OWNER', status: 'ACTIVE' }, select: { email: true } }),
    ])
    if (!subscription) throw notFound('Subscription not found.')
    const planDb = body.plan.toUpperCase() as 'STARTER' | 'GROWTH' | 'PRO'
    const cycleDb = body.cycle.toUpperCase() as 'MONTHLY' | 'YEARLY'
    if (spotCount > planLimits[planDb]) throw conflict(`The ${body.plan} plan allows ${planLimits[planDb]} spots. You have ${spotCount}.`, 'PLAN_LIMIT')
    if (subscription.suspendedAt) throw conflict('This workspace is suspended. Contact Revanta support before paying.', 'WORKSPACE_SUSPENDED')
    const email = owner?.email || hotel.contactEmail
    if (!email) throw badRequest('Add a contact email in Settings before paying.', 'CONTACT_EMAIL_REQUIRED')
    const reference = `RV-${randomToken(5)}-${Date.now().toString(36).toUpperCase()}`
    const amountMinor = priceMinor(planDb, cycleDb)
    const count = await prisma.invoice.count({ where: { hotelId: member.hotelId } })
    let invoice: Awaited<ReturnType<typeof prisma.invoice.create>> | undefined
    for (let attempt = 0; attempt < 5 && !invoice; attempt++) {
      try {
        invoice = await prisma.invoice.create({
          data: {
            hotelId: member.hotelId, subscriptionId: subscription.id, number: `REV-${String(1000 + count + attempt + 1)}`, amountMinor, currency: CURRENCY,
            status: 'pending', paystackReference: reference, reference, method: 'PAYSTACK', notes: JSON.stringify({ plan: planDb, cycle: cycleDb }),
          },
        })
      } catch (error) {
        if ((error as { code?: string }).code === 'P2002' && attempt < 4) continue
        throw error
      }
    }
    if (!invoice) throw conflict('Could not create a unique invoice number. Try again.', 'INVOICE_NUMBER')
    try {
      const init = await ctx.adapters.payment.initialize({
        email, amountMinor, currency: CURRENCY, reference, metadata: { hotelId: member.hotelId, plan: planDb, cycle: cycleDb, invoiceId: invoice.id },
        callbackUrl: `${ctx.env.appUrl}/settings`,
      })
      await writeAudit(prisma, { hotelId: member.hotelId, actorId: member.id, action: 'Checkout started', target: invoice.number, details: `${body.plan} · ${body.cycle} · ${CURRENCY} ${(amountMinor / 100).toFixed(2)} via ${ctx.adapters.payment.mode === 'fake' ? 'Paystack (local fake)' : 'Paystack'}.` })
      res.status(201).json({ authorizationUrl: init.authorizationUrl, reference: init.reference, invoiceId: invoice.id, mode: ctx.adapters.payment.mode })
    } catch (error) {
      await prisma.invoice.update({ where: { id: invoice.id }, data: { status: 'failed' } })
      throw error
    }
  })

  return router
}

/** Local fake only: simulates the Paystack callback page. Disabled when a real Paystack key is configured or in production. */
export function fakeCheckoutHandler(ctx: AppContext): RequestHandler {
  return async (req, res) => {
    if (ctx.adapters.payment.mode !== 'fake') throw notFound('Not found.')
    const reference = z.string().min(4).max(120).parse(req.query.reference)
    const prisma = requirePrisma(ctx)
    const invoice = await prisma.invoice.findUnique({ where: { paystackReference: reference } })
    if (!invoice) throw notFound('Payment reference was not found.', 'PAYMENT_NOT_FOUND')
    const result = await completePaystackPayment(ctx, { reference, amountMinor: invoice.amountMinor, currency: invoice.currency, customerCode: 'fake-customer', paidAt: new Date() })
    res.type('html').send(`<!doctype html><html><head><title>Revanta payment</title><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="font-family:system-ui;padding:32px;max-width:520px;margin:auto"><h1>Payment successful</h1><p>This was a local test payment for invoice ${invoice.number}. No money was collected.</p><p>${result.duplicate ? 'This payment was already recorded.' : 'Your workspace is now Active.'}</p><p><a href="${ctx.env.appUrl}/settings">Back to Revanta</a></p></body></html>`)
  }
}

/** Raw-body Paystack webhook handler. Signature, amount and duplicate checks live here. */
export async function handlePaystackWebhook(ctx: AppContext, rawBody: Buffer, signature: string | undefined) {
  const prisma = requirePrisma(ctx)
  const record = async (data: { event: string; reference?: string | null; ok: boolean; signatureValid?: boolean; error?: string | null }) => {
    try { await prisma.webhookEvent.create({ data: { provider: 'paystack', event: data.event, reference: data.reference ?? null, ok: data.ok, signatureValid: data.signatureValid ?? true, error: data.error ?? null } }) } catch { /* Logging must never break webhook handling. */ }
  }
  if (!ctx.adapters.payment.verifyWebhook(rawBody, signature)) {
    await record({ event: 'unknown', ok: false, signatureValid: false, error: 'Invalid Paystack signature.' })
    throw unauthorized('Invalid Paystack signature.', 'INVALID_WEBHOOK_SIGNATURE')
  }
  let eventName = 'unknown'
  let reference: string | null = null
  try {
    const event = ctx.adapters.payment.parseWebhook(rawBody)
    eventName = event.event || 'unknown'
    reference = event.reference || null
    if (event.event !== 'charge.success' || event.status !== 'success') {
      await record({ event: eventName, reference, ok: true })
      return { ok: true, ignored: true }
    }
    if (!event.reference) throw badRequest('Missing payment reference.', 'INVALID_WEBHOOK')
    const result = await completePaystackPayment(ctx, {
      reference: event.reference, amountMinor: event.amountMinor, currency: event.currency, customerCode: event.customerCode, paidAt: event.paidAt,
    })
    await record({ event: eventName, reference, ok: true })
    return { ok: true, duplicate: result.duplicate }
  } catch (error) {
    await record({ event: eventName, reference, ok: false, error: error instanceof Error ? error.message.slice(0, 500) : 'Webhook failed.' })
    throw error
  }
}

export const billingHelpers = { assertWritable, assertZoneAccess, Prisma }
