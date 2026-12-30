import { Router } from 'express'
import type { RequestHandler } from 'express'
import { z } from 'zod'
import type { Prisma, PrismaClient } from '@prisma/client'
import type { Prisma as PrismaTypes } from '@prisma/client'
import type { AppContext } from '../lib/access.js'
import { requirePrisma } from '../lib/access.js'
import { addDays, billingInfo, CURRENCY } from '../lib/billing.js'
import { badRequest, conflict, notFound } from '../lib/errors.js'
import { queueManualReminders, runJobs } from '../lib/jobs.js'
import type { AuthAdmin } from '../middleware/admin.js'
import { randomToken } from './helpers.js'

const uuid = z.string().uuid()

async function adminAudit(prisma: PrismaClient | PrismaTypes.TransactionClient, admin: AuthAdmin, input: { action: string; hotelId?: string; target: string; details?: string; before?: string; after?: string }): Promise<void> {
  await prisma.adminAuditLog.create({
    data: { adminId: admin.id, adminEmail: admin.email, action: input.action, hotelId: input.hotelId, target: input.target, details: input.details, before: input.before, after: input.after },
  })
}

const propertySelect = {
  id: true, name: true, city: true, address: true, contactEmail: true, phone: true, createdAt: true,
  subscription: true,
  users: { where: { role: 'OWNER' as const }, select: { name: true, email: true, phone: true }, take: 1 },
  _count: { select: { spots: true, users: true, zones: true } },
} satisfies Prisma.HotelSelect

type PropertyRow = Prisma.HotelGetPayload<{ select: typeof propertySelect }>

function propertySummary(row: PropertyRow, extras: { reviews30d: number; lastPaymentAt: Date | null; lastPaymentAmountMinor: number | null }) {
  const sub = row.subscription
  const info = billingInfo(sub)
  const owner = row.users[0]
  return {
    id: row.id, name: row.name, city: row.city, address: row.address,
    contactEmail: row.contactEmail, phone: row.phone,
    owner: owner ? { name: owner.name, email: owner.email, phone: owner.phone } : null,
    plan: sub?.plan ?? null, cycle: sub?.cycle ?? null, status: sub?.status ?? null, stage: info.stage, readOnly: info.locked,
    suspendedAt: sub?.suspendedAt?.getTime() ?? null,
    trialEndsAt: sub?.trialEndsAt?.getTime() ?? null, paidUntil: sub?.paidUntil?.getTime() ?? null,
    spotCount: row._count.spots, memberCount: row._count.users, zoneCount: row._count.zones,
    reviews30d: extras.reviews30d, lastPaymentAt: extras.lastPaymentAt?.getTime() ?? null, lastPaymentAmountMinor: extras.lastPaymentAmountMinor,
    createdAt: row.createdAt.getTime(),
  }
}

async function extrasFor(prisma: PrismaClient, hotels: PropertyRow[]) {
  const ids = hotels.map(hotel => hotel.id)
  if (!ids.length) return { reviews: new Map<string, number>(), payments: new Map<string, { max: Date | null; sum: number }>() }
  const since = new Date(Date.now() - 30 * 86_400_000)
  const [reviewGroups, paymentGroups] = await Promise.all([
    prisma.review.groupBy({ by: ['hotelId'], where: { hotelId: { in: ids }, createdAt: { gte: since } }, _count: { _all: true } }),
    prisma.invoice.groupBy({ by: ['hotelId'], where: { hotelId: { in: ids }, status: 'paid' }, _max: { paidAt: true }, _sum: { amountMinor: true } }),
  ])
  return {
    reviews: new Map(reviewGroups.map(group => [group.hotelId, group._count._all])),
    payments: new Map(paymentGroups.map(group => [group.hotelId, { max: group._max.paidAt, sum: group._sum.amountMinor ?? 0 }])),
  }
}

function invoiceAdminOut(invoice: { id: string; number: string; amountMinor: number; currency: string; status: string; method: string; reference: string | null; paystackReference: string | null; notes: string | null; periodStart: Date | null; periodEnd: Date | null; paidAt: Date | null; createdAt: Date }) {
  return {
    id: invoice.id, number: invoice.number, amountMinor: invoice.amountMinor, currency: invoice.currency, status: invoice.status, method: invoice.method,
    reference: invoice.reference ?? invoice.paystackReference ?? undefined, notes: invoice.notes ?? undefined,
    periodStart: invoice.periodStart?.getTime() ?? null, periodEnd: invoice.periodEnd?.getTime() ?? null, paidAt: invoice.paidAt?.getTime() ?? null, createdAt: invoice.createdAt.getTime(),
  }
}

export function createAdminRouter(ctx: AppContext, deps: { requireAdmin: RequestHandler }): Router {
  const router = Router()
  router.use(deps.requireAdmin)

  router.get('/me', (req, res) => {
    res.json({ admin: req.admin })
  })

  router.get('/overview', async (req, res) => {
    const prisma = requirePrisma(ctx)
    const now = Date.now()
    const since = new Date(now - 30 * 86_400_000)
    const [properties, subscriptions, members, spots, reviews30d, reminders, plans] = await Promise.all([
      prisma.hotel.count(),
      prisma.subscription.findMany({ select: { status: true, plan: true, cycle: true, trialEndsAt: true, paidUntil: true, lockedAt: true, suspendedAt: true } }),
      prisma.user.count(),
      prisma.spot.count(),
      prisma.review.count({ where: { createdAt: { gte: since } } }),
      prisma.reminder.count(),
      prisma.subscription.groupBy({ by: ['plan'], _count: { _all: true } }),
    ])
    const stages: Record<string, number> = { Trial: 0, Active: 0, 'Past due': 0, 'Read-only': 0 }
    let suspended = 0
    for (const sub of subscriptions) {
      const info = billingInfo(sub, now)
      stages[info.stage] = (stages[info.stage] ?? 0) + 1
      if (info.suspended) suspended += 1
    }
    const planCounts: Record<string, number> = { STARTER: 0, GROWTH: 0, PRO: 0 }
    for (const row of plans) planCounts[row.plan] = row._count._all
    res.json({ properties, members, spots, reviews30d, reminders, suspended, stages, plans: planCounts })
  })

  router.get('/properties', async (req, res) => {
    const prisma = requirePrisma(ctx)
    const query = z.object({ q: z.string().trim().max(120).optional(), page: z.coerce.number().int().min(1).default(1), pageSize: z.coerce.number().int().min(1).max(100).default(25) }).parse(req.query)
    const where: Prisma.HotelWhereInput = query.q ? {
      OR: [
        { name: { contains: query.q, mode: 'insensitive' } },
        { contactEmail: { contains: query.q, mode: 'insensitive' } },
        { phone: { contains: query.q, mode: 'insensitive' } },
        { address: { contains: query.q, mode: 'insensitive' } },
        { city: { contains: query.q, mode: 'insensitive' } },
        { users: { some: { role: 'OWNER', name: { contains: query.q, mode: 'insensitive' } } } },
        { users: { some: { role: 'OWNER', email: { contains: query.q, mode: 'insensitive' } } } },
      ],
    } : {}
    const [total, rows] = await Promise.all([
      prisma.hotel.count({ where }),
      prisma.hotel.findMany({ where, select: propertySelect, orderBy: { createdAt: 'desc' }, skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
    ])
    const extras = await extrasFor(prisma, rows)
    res.json({
      items: rows.map(row => propertySummary(row, {
        reviews30d: extras.reviews.get(row.id) ?? 0,
        lastPaymentAt: extras.payments.get(row.id)?.max ?? null,
        lastPaymentAmountMinor: extras.payments.get(row.id)?.sum ?? null,
      })),
      page: query.page, pageSize: query.pageSize, total, hasMore: query.page * query.pageSize < total,
    })
  })

  router.get('/properties/:hotelId', async (req, res) => {
    const prisma = requirePrisma(ctx)
    const hotelId = uuid.parse(req.params.hotelId)
    const row = await prisma.hotel.findUnique({ where: { id: hotelId }, select: propertySelect })
    if (!row) throw notFound('Property not found.')
    const [extras, invoices, reminders] = await Promise.all([
      extrasFor(prisma, [row]),
      prisma.invoice.findMany({ where: { hotelId }, orderBy: { createdAt: 'desc' }, take: 100 }),
      prisma.reminder.findMany({ where: { hotelId }, orderBy: { createdAt: 'desc' }, take: 20 }),
    ])
    // Deliberately never select reviews, answers, notes or guest contact data.
    res.json({
      property: propertySummary(row, { reviews30d: extras.reviews.get(hotelId) ?? 0, lastPaymentAt: extras.payments.get(hotelId)?.max ?? null, lastPaymentAmountMinor: extras.payments.get(hotelId)?.sum ?? null }),
      invoices: invoices.map(invoiceAdminOut),
      reminders: reminders.map(reminder => ({ id: reminder.id, channel: reminder.channel, kind: reminder.kind, daysBefore: reminder.daysBefore, status: reminder.status, recipient: reminder.recipient, dedupeKey: reminder.dedupeKey, sentAt: reminder.sentAt?.getTime() ?? null, createdAt: reminder.createdAt.getTime() })),
    })
  })

  router.post('/properties/:hotelId/payments', async (req, res) => {
    const prisma = requirePrisma(ctx)
    const admin = req.admin as AuthAdmin
    const hotelId = uuid.parse(req.params.hotelId)
    const body = z.object({
      amountMinor: z.coerce.number().int().min(1, 'Enter an amount greater than zero.').max(100_000_000),
      method: z.enum(['MANUAL', 'BANK', 'CASH', 'MOMO']),
      reference: z.string().trim().min(1, 'Enter the payment reference.').max(80),
      periodDays: z.coerce.number().int().min(1, 'Enter the period in days.').max(3660),
      note: z.string().trim().max(500).optional(),
    }).parse(req.body)
    const [hotel, subscription, duplicate] = await Promise.all([
      prisma.hotel.findUnique({ where: { id: hotelId }, select: { id: true, name: true } }),
      prisma.subscription.findUnique({ where: { hotelId } }),
      prisma.invoice.findFirst({ where: { OR: [{ reference: body.reference }, { paystackReference: body.reference }] } }),
    ])
    if (!hotel) throw notFound('Property not found.')
    if (!subscription) throw notFound('Subscription not found.')
    if (duplicate) throw conflict('That payment reference was already recorded.', 'DUPLICATE_REFERENCE')
    const now = new Date()
    const base = new Date(Math.max(now.getTime(), (subscription.paidUntil ?? subscription.trialEndsAt ?? now).getTime()))
    const end = addDays(base, body.periodDays)
    const count = await prisma.invoice.count({ where: { hotelId } })
    const result = await prisma.$transaction(async tx => {
      const invoice = await tx.invoice.create({
        data: {
          hotelId, subscriptionId: subscription.id, number: `MAN-${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, '0')}-${String(count + 1).padStart(4, '0')}-${randomToken(3)}`,
          amountMinor: body.amountMinor, currency: CURRENCY, status: 'paid', method: body.method, reference: body.reference, notes: body.note ?? null,
          recordedBy: admin.id, periodStart: now, periodEnd: end, paidAt: now,
        },
      })
      const nextStatus = subscription.paidUntil && subscription.paidUntil.getTime() > now.getTime() && !subscription.trialEndsAt ? subscription.status : subscription.suspendedAt ? 'READ_ONLY' : 'ACTIVE'
      const updated = await tx.subscription.update({ where: { hotelId }, data: { paidUntil: end, status: nextStatus, lockedAt: subscription.suspendedAt ? subscription.lockedAt : null } })
      await adminAudit(tx, admin, { action: 'Manual payment recorded', hotelId, target: hotel.name, details: `${body.method} · ${body.reference} · ${CURRENCY} ${(body.amountMinor / 100).toFixed(2)} · ${body.periodDays} days.`, before: subscription.paidUntil?.toISOString() ?? 'No paid period', after: end.toISOString() })
      await tx.auditLog.create({ data: { hotelId, action: 'Manual payment recorded', target: invoice.number, details: `${body.method} payment of ${CURRENCY} ${(body.amountMinor / 100).toFixed(2)} recorded by Revanta admin.`, before: subscription.status, after: updated.status } })
      return { invoice, subscription: updated }
    })
    res.status(201).json({ invoice: invoiceAdminOut(result.invoice), paidUntil: result.subscription.paidUntil?.getTime(), status: result.subscription.status })
  })

  router.post('/properties/:hotelId/extend', async (req, res) => {
    const prisma = requirePrisma(ctx)
    const admin = req.admin as AuthAdmin
    const hotelId = uuid.parse(req.params.hotelId)
    const body = z.object({ days: z.coerce.number().int().min(1).max(3660), note: z.string().trim().max(500).optional() }).parse(req.body)
    const [hotel, subscription] = await Promise.all([
      prisma.hotel.findUnique({ where: { id: hotelId }, select: { id: true, name: true } }),
      prisma.subscription.findUnique({ where: { hotelId } }),
    ])
    if (!hotel || !subscription) throw notFound('Property not found.')
    const now = new Date()
    const onTrial = subscription.status === 'TRIAL' && Boolean(subscription.trialEndsAt && subscription.trialEndsAt.getTime() > now.getTime()) && !subscription.paidUntil
    const updated = await prisma.$transaction(async tx => {
      const next = await tx.subscription.update({
        where: { hotelId },
        data: onTrial
          ? { trialEndsAt: addDays(subscription.trialEndsAt!, body.days) }
          : { paidUntil: addDays(new Date(Math.max(now.getTime(), (subscription.paidUntil ?? now).getTime())), body.days), status: subscription.suspendedAt ? 'READ_ONLY' : 'ACTIVE', lockedAt: subscription.suspendedAt ? subscription.lockedAt : null },
      })
      await adminAudit(tx, admin, { action: 'Access extended', hotelId, target: hotel.name, details: `${body.days} days${body.note ? ` · ${body.note}` : ''}.`, before: onTrial ? subscription.trialEndsAt?.toISOString() : subscription.paidUntil?.toISOString(), after: onTrial ? next.trialEndsAt?.toISOString() : next.paidUntil?.toISOString() })
      await tx.auditLog.create({ data: { hotelId, action: 'Access extended', target: hotel.name, details: `Revanta admin extended access by ${body.days} days.` } })
      return next
    })
    res.json({ trialEndsAt: updated.trialEndsAt?.getTime() ?? null, paidUntil: updated.paidUntil?.getTime() ?? null, status: updated.status })
  })

  router.post('/properties/:hotelId/suspend', async (req, res) => {
    const prisma = requirePrisma(ctx)
    const admin = req.admin as AuthAdmin
    const hotelId = uuid.parse(req.params.hotelId)
    const body = z.object({ reason: z.string().trim().max(500).optional() }).parse(req.body ?? {})
    const [hotel, subscription] = await Promise.all([
      prisma.hotel.findUnique({ where: { id: hotelId }, select: { id: true, name: true } }),
      prisma.subscription.findUnique({ where: { hotelId } }),
    ])
    if (!hotel || !subscription) throw notFound('Property not found.')
    const now = new Date()
    const updated = await prisma.$transaction(async tx => {
      const next = await tx.subscription.update({ where: { hotelId }, data: { suspendedAt: now, lockedAt: now, status: 'READ_ONLY' } })
      await adminAudit(tx, admin, { action: 'Property suspended', hotelId, target: hotel.name, details: body.reason || 'Suspended by Revanta admin.', before: subscription.status, after: 'READ_ONLY' })
      await tx.auditLog.create({ data: { hotelId, action: 'Workspace suspended', target: hotel.name, details: body.reason || 'Suspended by Revanta admin. Guests can still submit reviews.' } })
      return next
    })
    res.json({ suspendedAt: updated.suspendedAt?.getTime() ?? null, readOnly: true })
  })

  router.post('/properties/:hotelId/reactivate', async (req, res) => {
    const prisma = requirePrisma(ctx)
    const admin = req.admin as AuthAdmin
    const hotelId = uuid.parse(req.params.hotelId)
    const [hotel, subscription] = await Promise.all([
      prisma.hotel.findUnique({ where: { id: hotelId }, select: { id: true, name: true } }),
      prisma.subscription.findUnique({ where: { hotelId } }),
    ])
    if (!hotel || !subscription) throw notFound('Property not found.')
    const now = new Date()
    const info = billingInfo({ ...subscription, suspendedAt: null, lockedAt: null }, now.getTime())
    const status = info.stage === 'Trial' ? 'TRIAL' : info.stage === 'Read-only' ? 'READ_ONLY' : info.stage === 'Past due' ? 'PAST_DUE' : 'ACTIVE'
    const updated = await prisma.$transaction(async tx => {
      const next = await tx.subscription.update({ where: { hotelId }, data: { suspendedAt: null, lockedAt: null, status } })
      await adminAudit(tx, admin, { action: 'Property reactivated', hotelId, target: hotel.name, details: `Billing stage is ${info.stage}.`, before: subscription.status, after: status })
      await tx.auditLog.create({ data: { hotelId, action: 'Workspace reactivated', target: hotel.name, details: `Revanta admin reactivated the workspace. Billing stage: ${info.stage}.` } })
      return next
    })
    res.json({ suspendedAt: null, status: updated.status, stage: info.stage, readOnly: info.locked })
  })

  router.get('/reminders', async (req, res) => {
    const prisma = requirePrisma(ctx)
    const query = z.object({ hotelId: uuid.optional(), channel: z.enum(['EMAIL', 'SMS']).optional(), kind: z.string().max(40).optional(), page: z.coerce.number().int().min(1).default(1), pageSize: z.coerce.number().int().min(1).max(100).default(25) }).parse(req.query)
    const where: Prisma.ReminderWhereInput = { ...(query.hotelId ? { hotelId: query.hotelId } : {}), ...(query.channel ? { channel: query.channel } : {}), ...(query.kind ? { kind: query.kind as never } : {}) }
    const [total, rows, hotels] = await Promise.all([
      prisma.reminder.count({ where }),
      prisma.reminder.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
      prisma.hotel.findMany({ select: { id: true, name: true } }),
    ])
    const names = new Map(hotels.map(hotel => [hotel.id, hotel.name]))
    res.json({
      items: rows.map(row => ({ id: row.id, hotelId: row.hotelId, hotelName: names.get(row.hotelId) ?? 'Property', channel: row.channel, kind: row.kind, daysBefore: row.daysBefore, recipient: row.recipient, subject: row.subject, body: row.body, status: row.status, error: row.error, dedupeKey: row.dedupeKey, sentAt: row.sentAt?.getTime() ?? null, createdAt: row.createdAt.getTime() })),
      total, page: query.page, pageSize: query.pageSize, hasMore: query.page * query.pageSize < total,
    })
  })

  router.post('/reminders', async (req, res) => {
    const prisma = requirePrisma(ctx)
    const admin = req.admin as AuthAdmin
    const body = z.object({
      hotelIds: z.array(uuid).min(1, 'Select at least one property.').max(200),
      channels: z.array(z.enum(['EMAIL', 'SMS'])).min(1).max(2).default(['EMAIL', 'SMS']),
      subject: z.string().trim().max(120).optional(),
      message: z.string().trim().max(1000).optional(),
    }).parse(req.body)
    const known = await prisma.hotel.count({ where: { id: { in: body.hotelIds } } })
    if (known !== new Set(body.hotelIds).size) throw badRequest('One of the selected properties was not found.', 'PROPERTY_NOT_FOUND')
    const requestId = randomToken(12)
    const result = await queueManualReminders({ ...ctx, prisma }, { hotelIds: body.hotelIds, channels: body.channels, subject: body.subject, message: body.message, requestId })
    await adminAudit(prisma, admin, { action: 'Manual reminders queued', target: `${body.hotelIds.length} ${body.hotelIds.length === 1 ? 'property' : 'properties'}`, details: `${body.channels.join(' + ')} · ${result.reminders.length} messages queued · ${result.skipped} skipped (no contact or duplicate).` })
    res.status(201).json({ queued: result.reminders.length, skipped: result.skipped, requestId })
  })

  router.post('/jobs/run', async (req, res) => {
    const prisma = requirePrisma(ctx)
    const admin = req.admin as AuthAdmin
    const body = z.object({ limit: z.coerce.number().int().min(1).max(100).default(25) }).parse(req.body ?? {})
    const result = await runJobs({ ...ctx, prisma }, { limit: body.limit })
    await adminAudit(prisma, admin, { action: 'Jobs runner executed', target: 'Background jobs', details: `${result.processed} processed · ${result.done} done · ${result.retried} retried · ${result.failed} failed.` })
    res.json(result)
  })

  router.get('/system-feedback', async (req, res) => {
    const prisma = requirePrisma(ctx)
    const query = z.object({ page: z.coerce.number().int().min(1).default(1), pageSize: z.coerce.number().int().min(1).max(100).default(25) }).parse(req.query)
    const [total, rows, agg] = await Promise.all([
      prisma.systemFeedback.count(),
      prisma.systemFeedback.findMany({ orderBy: { createdAt: 'desc' }, skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
      prisma.systemFeedback.aggregate({ _avg: { rating: true } }),
    ])
    res.json({
      total, average: agg._avg.rating ?? 0,
      items: rows.map(row => ({ id: row.id, hotelId: row.hotelId, spotId: row.spotId, rating: row.rating, comment: row.comment, createdAt: row.createdAt.getTime() })),
      page: query.page, pageSize: query.pageSize, hasMore: query.page * query.pageSize < total,
    })
  })

  router.get('/audit', async (req, res) => {
    const prisma = requirePrisma(ctx)
    const query = z.object({ page: z.coerce.number().int().min(1).default(1), pageSize: z.coerce.number().int().min(1).max(100).default(25) }).parse(req.query)
    const [total, rows] = await Promise.all([
      prisma.adminAuditLog.count(),
      prisma.adminAuditLog.findMany({ orderBy: { createdAt: 'desc' }, skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
    ])
    res.json({ items: rows.map(row => ({ id: row.id, time: row.createdAt.getTime(), adminEmail: row.adminEmail, action: row.action, hotelId: row.hotelId, target: row.target, details: row.details, before: row.before, after: row.after })), page: query.page, pageSize: query.pageSize, total, hasMore: query.page * query.pageSize < total })
  })

  return router
}
