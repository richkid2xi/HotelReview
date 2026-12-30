import { Router } from 'express'
import type { RequestHandler } from 'express'
import { z } from 'zod'
import type { Prisma, PrismaClient } from '@prisma/client'
import type { Prisma as PrismaTypes } from '@prisma/client'
import type { AppContext } from '../lib/access.js'
import { requirePrisma } from '../lib/access.js'
import { addDays, addPeriod, billingInfo, CURRENCY, lockedSince } from '../lib/billing.js'
import { badRequest, conflict, forbidden, notFound } from '../lib/errors.js'
import { enqueueJob, queueManualReminders, runJobs } from '../lib/jobs.js'
import { defaultHotelQuestions } from '../lib/templates.js'
import { teamInviteEmail } from '../lib/email-templates.js'
import { requireAdminPermission } from '../middleware/admin.js'
import type { AuthAdmin } from '../middleware/admin.js'
import { parseQuestions, randomToken, toCsv } from './helpers.js'
import { createAdminExtrasRouter } from './admin-extras.js'

const uuid = z.string().uuid()

export async function adminAudit(prisma: PrismaClient | PrismaTypes.TransactionClient, admin: AuthAdmin, input: { action: string; hotelId?: string; target: string; details?: string; before?: string; after?: string }): Promise<void> {
  await prisma.adminAuditLog.create({
    data: { adminId: admin.id, adminEmail: admin.email, action: input.action, hotelId: input.hotelId, target: input.target, details: input.details, before: input.before, after: input.after },
  })
}

const propertySelect = {
  id: true, name: true, city: true, address: true, contactEmail: true, phone: true, createdAt: true, archivedAt: true,
  subscription: true,
  users: { where: { role: 'OWNER' as const }, select: { name: true, email: true, phone: true, lastLoginAt: true }, take: 1 },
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
    owner: owner ? { name: owner.name, email: owner.email, phone: owner.phone, lastLoginAt: owner.lastLoginAt?.getTime() ?? null } : null,
    plan: sub?.plan ?? null, cycle: sub?.cycle ?? null, status: sub?.status ?? null, stage: info.stage, readOnly: info.locked,
    suspendedAt: sub?.suspendedAt?.getTime() ?? null,
    trialEndsAt: sub?.trialEndsAt?.getTime() ?? null, paidUntil: sub?.paidUntil?.getTime() ?? null,
    spotCount: row._count.spots, memberCount: row._count.users, zoneCount: row._count.zones,
    reviews30d: extras.reviews30d, lastPaymentAt: extras.lastPaymentAt?.getTime() ?? null, lastPaymentAmountMinor: extras.lastPaymentAmountMinor,
    archivedAt: row.archivedAt?.getTime() ?? null,
    createdAt: row.createdAt.getTime(),
  }
}

async function extrasFor(prisma: PrismaClient, hotels: PropertyRow[]) {
  const ids = hotels.map(hotel => hotel.id)
  if (!ids.length) return { reviews: new Map<string, number>(), payments: new Map<string, { max: Date | null; sum: number }>() }
  const since = new Date(Date.now() - 30 * 86_400_000)
  const [reviewGroups, paymentGroups] = await Promise.all([
    prisma.review.groupBy({ by: ['hotelId'], where: { hotelId: { in: ids }, createdAt: { gte: since }, flagged: false }, _count: { _all: true } }),
    prisma.invoice.groupBy({ by: ['hotelId'], where: { hotelId: { in: ids }, status: 'paid' }, _max: { paidAt: true }, _sum: { amountMinor: true } }),
  ])
  return {
    reviews: new Map(reviewGroups.map(group => [group.hotelId, group._count._all])),
    payments: new Map(paymentGroups.map(group => [group.hotelId, { max: group._max.paidAt, sum: group._sum.amountMinor ?? 0 }])),
  }
}

export function invoiceAdminOut(invoice: { id: string; number: string; amountMinor: number; currency: string; status: string; method: string; reference: string | null; paystackReference: string | null; notes: string | null; periodStart: Date | null; periodEnd: Date | null; paidAt: Date | null; createdAt: Date }) {
  return {
    id: invoice.id, number: invoice.number, amountMinor: invoice.amountMinor, currency: invoice.currency, status: invoice.status, method: invoice.method,
    reference: invoice.reference ?? invoice.paystackReference ?? undefined, notes: invoice.notes ?? undefined,
    periodStart: invoice.periodStart?.getTime() ?? null, periodEnd: invoice.periodEnd?.getTime() ?? null, paidAt: invoice.paidAt?.getTime() ?? null, createdAt: invoice.createdAt.getTime(),
  }
}

function stageFilterMatch(stage: string, sub: PropertyRow['subscription'], archivedAt: Date | null): boolean {
  if (stage === 'Archived') return Boolean(archivedAt)
  if (archivedAt) return false
  const info = billingInfo(sub)
  if (stage === 'Suspended') return Boolean(sub?.suspendedAt)
  if (stage === 'Expiring') {
    if (info.locked || info.suspended) return false
    const end = sub?.paidUntil ?? sub?.trialEndsAt
    if (!end) return false
    const days = (end.getTime() - Date.now()) / 86_400_000
    return days >= 0 && days <= 7
  }
  if (stage === 'Active') return info.stage === 'Active' && !sub?.suspendedAt
  if (stage === 'Trial') return info.stage === 'Trial' && !sub?.suspendedAt
  if (stage === 'Past due') return info.stage === 'Past due' && !sub?.suspendedAt
  if (stage === 'Read-only') return info.stage === 'Read-only' && !sub?.suspendedAt
  return true
}

function onboardingFor(hotel: { id: string; name: string; createdAt: Date; archivedAt: Date | null; _count: { zones: number; spots: number; users: number } }, owner: { status: string; lastLoginAt: Date | null } | undefined, hasReview: boolean, now: number) {
  const invited = Boolean(owner)
  const loggedIn = Boolean(owner?.lastLoginAt) || owner?.status === 'ACTIVE'
  const zonesAdded = hotel._count.zones > 0
  const qrReady = hotel._count.spots > 0
  const firstReview = hasReview
  const daysSinceCreated = Math.floor((now - hotel.createdAt.getTime()) / 86_400_000)
  let stuckReason: string | null = null
  if (!hotel.archivedAt && !firstReview) {
    if (!loggedIn && daysSinceCreated >= 2) stuckReason = 'Invite not accepted'
    else if (loggedIn && !zonesAdded && daysSinceCreated >= 2) stuckReason = 'No zones added'
    else if (loggedIn && !qrReady && daysSinceCreated >= 2) stuckReason = 'No QR code ready'
    else if (loggedIn && qrReady && daysSinceCreated >= 5) stuckReason = 'No first review yet'
  }
  return {
    hotelId: hotel.id, hotelName: hotel.name,
    invited, loggedIn, zonesAdded, qrReady, firstReview, complete: invited && loggedIn && zonesAdded && qrReady && firstReview,
    stuck: Boolean(stuckReason), stuckReason, daysSinceCreated, archived: Boolean(hotel.archivedAt),
  }
}

export function createAdminRouter(ctx: AppContext, deps: { requireAdmin: RequestHandler }): Router {
  const router = Router()
  router.use(deps.requireAdmin)

  router.get('/me', (req, res) => {
    res.json({ admin: req.admin })
  })

  router.get('/overview', requireAdminPermission('overview'), async (_req, res) => {
    const prisma = requirePrisma(ctx)
    const now = Date.now()
    const since = new Date(now - 30 * 86_400_000)
    const monthStart = new Date(Date.UTC(new Date(now).getUTCFullYear(), new Date(now).getUTCMonth(), 1))
    const [hotels, subscriptions, members, spots, reviews30d, reminders, plans, monthRevenue, failedJobs] = await Promise.all([
      prisma.hotel.findMany({ select: { id: true, name: true, archivedAt: true } }),
      prisma.subscription.findMany(),
      prisma.user.count(),
      prisma.spot.count(),
      prisma.review.count({ where: { createdAt: { gte: since }, flagged: false } }),
      prisma.reminder.count(),
      prisma.subscription.groupBy({ by: ['plan'], _count: { _all: true } }),
      prisma.invoice.aggregate({ where: { status: 'paid', paidAt: { gte: monthStart } }, _sum: { amountMinor: true }, _count: { _all: true } }),
      prisma.job.count({ where: { status: 'FAILED' } }),
    ])
    const hotelById = new Map(hotels.map(hotel => [hotel.id, hotel]))
    const counts = { active: 0, trial: 0, expiring7: 0, expired: 0, suspended: 0, archived: 0 }
    const stages: Record<string, number> = { Trial: 0, Active: 0, 'Past due': 0, 'Read-only': 0 }
    const needsAction: { hotelId: string; hotelName: string; reason: string; stage: string; at: number | null }[] = []
    let lockedReviewsWaiting = 0
    for (const sub of subscriptions) {
      const hotel = hotelById.get(sub.hotelId)
      if (!hotel) continue
      if (hotel.archivedAt) { counts.archived += 1; continue }
      const info = billingInfo(sub, now)
      stages[info.stage] = (stages[info.stage] ?? 0) + 1
      if (sub.suspendedAt) {
        counts.suspended += 1
        needsAction.push({ hotelId: hotel.id, hotelName: hotel.name, reason: 'Suspended', stage: 'Read-only', at: sub.suspendedAt.getTime() })
      } else if (info.stage === 'Trial') counts.trial += 1
      else if (info.stage === 'Active') counts.active += 1
      else if (info.stage === 'Past due') {
        counts.expired += 1
        needsAction.push({ hotelId: hotel.id, hotelName: hotel.name, reason: 'Payment past due', stage: info.stage, at: (sub.paidUntil ?? sub.trialEndsAt)?.getTime() ?? null })
      } else if (info.stage === 'Read-only') {
        counts.expired += 1
        needsAction.push({ hotelId: hotel.id, hotelName: hotel.name, reason: 'Read-only (expired)', stage: info.stage, at: (sub.paidUntil ?? sub.trialEndsAt)?.getTime() ?? null })
      }
      const end = sub.paidUntil ?? sub.trialEndsAt
      if (!sub.suspendedAt && end && end.getTime() >= now && end.getTime() - now <= 7 * 86_400_000 && !info.locked) {
        counts.expiring7 += 1
        needsAction.push({ hotelId: hotel.id, hotelName: hotel.name, reason: `Expires in ${Math.max(0, Math.ceil((end.getTime() - now) / 86_400_000))} days`, stage: info.stage, at: end.getTime() })
      }
      const cutoff = lockedSince(sub, now)
      if (cutoff) lockedReviewsWaiting += await prisma.review.count({ where: { hotelId: hotel.id, flagged: false, createdAt: { gte: cutoff } } })
    }
    const planCounts: Record<string, number> = { STARTER: 0, GROWTH: 0, PRO: 0 }
    for (const row of plans) planCounts[row.plan] = row._count._all
    needsAction.sort((a, b) => (a.at ?? 0) - (b.at ?? 0))
    res.json({
      properties: hotels.filter(hotel => !hotel.archivedAt).length, archived: counts.archived, members, spots,
      reviews30d, reminders, failedJobs, suspended: counts.suspended,
      active: counts.active, trial: counts.trial, expiring7: counts.expiring7, expired: counts.expired,
      monthlyRevenueMinor: monthRevenue._sum.amountMinor ?? 0, monthlyPayments: monthRevenue._count._all,
      lockedReviewsWaiting, stages, plans: planCounts, needsAction: needsAction.slice(0, 12),
    })
  })

  router.get('/properties', requireAdminPermission('hotels.read'), async (req, res) => {
    const prisma = requirePrisma(ctx)
    const query = z.object({
      q: z.string().trim().max(120).optional(),
      stage: z.string().trim().max(30).optional(),
      plan: z.enum(['STARTER', 'GROWTH', 'PRO']).optional(),
      archived: z.enum(['true', 'false', 'all']).default('false'),
      page: z.coerce.number().int().min(1).default(1),
      pageSize: z.coerce.number().int().min(1).max(100).default(25),
    }).parse(req.query)
    const where: Prisma.HotelWhereInput = {
      ...(query.archived === 'true' ? { archivedAt: { not: null } } : query.archived === 'all' ? {} : { archivedAt: null }),
      ...(query.plan ? { subscription: { plan: query.plan } } : {}),
      ...(query.q ? {
        OR: [
          { name: { contains: query.q, mode: 'insensitive' } },
          { contactEmail: { contains: query.q, mode: 'insensitive' } },
          { phone: { contains: query.q, mode: 'insensitive' } },
          { address: { contains: query.q, mode: 'insensitive' } },
          { city: { contains: query.q, mode: 'insensitive' } },
          { users: { some: { role: 'OWNER', name: { contains: query.q, mode: 'insensitive' } } } },
          { users: { some: { role: 'OWNER', email: { contains: query.q, mode: 'insensitive' } } } },
        ],
      } : {}),
    }
    const rows = await prisma.hotel.findMany({ where, select: propertySelect, orderBy: { createdAt: 'desc' }, take: 1000 })
    const filtered = query.stage ? rows.filter(row => stageFilterMatch(query.stage!, row.subscription, row.archivedAt)) : rows
    const total = filtered.length
    const pageRows = filtered.slice((query.page - 1) * query.pageSize, query.page * query.pageSize)
    const extras = await extrasFor(prisma, pageRows)
    res.json({
      items: pageRows.map(row => propertySummary(row, {
        reviews30d: extras.reviews.get(row.id) ?? 0,
        lastPaymentAt: extras.payments.get(row.id)?.max ?? null,
        lastPaymentAmountMinor: extras.payments.get(row.id)?.sum ?? null,
      })),
      page: query.page, pageSize: query.pageSize, total, hasMore: query.page * query.pageSize < total,
    })
  })

  router.get('/properties/:hotelId', requireAdminPermission('hotels.read'), async (req, res) => {
    const prisma = requirePrisma(ctx)
    const hotelId = uuid.parse(req.params.hotelId)
    const row = await prisma.hotel.findUnique({ where: { id: hotelId }, select: propertySelect })
    if (!row) throw notFound('Property not found.')
    const now = Date.now()
    const since = new Date(now - 30 * 86_400_000)
    const [extras, invoices, reminders, team, zones, spots, notes, reviewsTotal, scans30d, activity] = await Promise.all([
      extrasFor(prisma, [row]),
      prisma.invoice.findMany({ where: { hotelId }, orderBy: { createdAt: 'desc' }, take: 100 }),
      prisma.reminder.findMany({ where: { hotelId }, orderBy: { createdAt: 'desc' }, take: 20 }),
      prisma.user.findMany({ where: { hotelId }, select: { id: true, name: true, email: true, phone: true, role: true, status: true, firstLogin: true, lastLoginAt: true, createdAt: true, _count: { select: { zones: true } } }, orderBy: { createdAt: 'asc' } }),
      prisma.zone.findMany({ where: { hotelId }, select: { id: true, name: true, _count: { select: { spots: true, reviews: true } } }, orderBy: { position: 'asc' } }),
      prisma.spot.findMany({ where: { hotelId }, select: { id: true, name: true, zoneId: true, publicToken: true, active: true, scans: true, hourlyLimit: true }, orderBy: { createdAt: 'asc' } }),
      prisma.adminNote.findMany({ where: { hotelId }, orderBy: { createdAt: 'desc' }, take: 50 }),
      prisma.review.count({ where: { hotelId, flagged: false } }),
      prisma.spotScan.count({ where: { hotelId, createdAt: { gte: since } } }),
      prisma.adminAuditLog.findMany({ where: { hotelId }, orderBy: { createdAt: 'desc' }, take: 20, select: { id: true, createdAt: true, adminEmail: true, action: true, details: true } }),
    ])
    const lastLogin = team.reduce<number | null>((max, user) => {
      const at = user.lastLoginAt?.getTime() ?? null
      return at && (!max || at > max) ? at : max
    }, null)
    const zoneNames = new Map(zones.map(zone => [zone.id, zone.name]))
    // Deliberately never select reviews, answers, notes or guest contact data.
    res.json({
      property: propertySummary(row, { reviews30d: extras.reviews.get(hotelId) ?? 0, lastPaymentAt: extras.payments.get(hotelId)?.max ?? null, lastPaymentAmountMinor: extras.payments.get(hotelId)?.sum ?? null }),
      invoices: invoices.map(invoiceAdminOut),
      reminders: reminders.map(reminder => ({ id: reminder.id, channel: reminder.channel, kind: reminder.kind, daysBefore: reminder.daysBefore, status: reminder.status, recipient: reminder.recipient, dedupeKey: reminder.dedupeKey, sentAt: reminder.sentAt?.getTime() ?? null, createdAt: reminder.createdAt.getTime() })),
      team: team.map(user => ({ id: user.id, name: user.name, email: user.email, phone: user.phone, role: user.role, status: user.status, firstLogin: user.firstLogin, lastLoginAt: user.lastLoginAt?.getTime() ?? null, zoneCount: user._count.zones, createdAt: user.createdAt.getTime() })),
      zones: zones.map(zone => ({ id: zone.id, name: zone.name, spots: zone._count.spots, reviews: zone._count.reviews })),
      spots: spots.map(spot => ({ id: spot.id, name: spot.name, zoneId: spot.zoneId, zoneName: zoneNames.get(spot.zoneId) ?? 'Zone', publicToken: spot.publicToken, active: spot.active, scans: spot.scans, hourlyLimit: spot.hourlyLimit })),
      usage: { spots: row._count.spots, zones: row._count.zones, members: row._count.users, reviewsTotal, reviews30d: extras.reviews.get(hotelId) ?? 0, scans30d },
      lastLoginAt: lastLogin,
      notes: notes.map(note => ({ id: note.id, adminEmail: note.adminEmail, body: note.body, createdAt: note.createdAt.getTime() })),
      activity: activity.map(item => ({ id: item.id, time: item.createdAt.getTime(), adminEmail: item.adminEmail, action: item.action, details: item.details, source: 'admin' })),
    })
  })

  // Add a hotel directly with owner, plan or trial, starter zones and QR codes.
  router.post('/properties', requireAdminPermission('hotels.write'), async (req, res) => {
    const prisma = requirePrisma(ctx)
    const admin = req.admin as AuthAdmin
    const body = z.object({
      name: z.string().trim().min(2, 'Enter a hotel name.').max(120),
      city: z.string().trim().max(80).optional(),
      address: z.string().trim().max(200).optional(),
      contactEmail: z.string().trim().toLowerCase().email('Enter a valid hotel email.').max(254).optional(),
      phone: z.string().trim().max(40).optional(),
      ownerName: z.string().trim().min(2, 'Enter the owner name.').max(120),
      ownerEmail: z.string().trim().toLowerCase().email('Enter a valid owner email.').max(254),
      ownerPhone: z.string().trim().max(40).optional(),
      plan: z.enum(['STARTER', 'GROWTH', 'PRO']).default('GROWTH'),
      cycle: z.enum(['MONTHLY', 'YEARLY']).default('MONTHLY'),
      trial: z.boolean().default(true),
      trialDays: z.coerce.number().int().min(1).max(365).default(30),
      zones: z.array(z.object({
        name: z.string().trim().min(1).max(40),
        spots: z.array(z.string().trim().min(1).max(80)).max(150).default([]),
      })).max(40).optional(),
    }).parse(req.body)
    const existing = await prisma.user.findFirst({ where: { email: body.ownerEmail }, select: { id: true } })
    if (existing) throw conflict('A user with this email already exists. Use access help to find the user.', 'EMAIL_IN_USE')
    const zonesInput = body.zones?.length ? body.zones : [{ name: 'General', spots: ['Guest Welcome'] }]
    const zoneNames = [...new Set(zonesInput.map(zone => zone.name))]
    const totalSpots = zonesInput.reduce((sum, zone) => sum + Math.max(1, zone.spots.length), 0)
    const limits = { STARTER: 15, GROWTH: 50, PRO: 150 }
    if (totalSpots > limits[body.plan]) throw badRequest(`The ${body.plan} plan allows ${limits[body.plan]} spots.`, 'PLAN_LIMIT')
    const tempPassword = `${randomToken(12)}Aa1!`
    const authUser = await ctx.adapters.auth.createUser({ email: body.ownerEmail, name: body.ownerName, password: tempPassword })
    const now = new Date()
    const trialEnds = body.trial ? addDays(now, body.trialDays) : null
    const paidUntil = body.trial ? null : addPeriod(addDays(now, 0), body.cycle)
    const questions = await defaultQuestionsForPlatform(prisma)
    const created = await prisma.$transaction(async tx => {
      const hotel = await tx.hotel.create({
        data: { name: body.name, city: body.city || null, address: body.address || null, contactEmail: body.contactEmail || body.ownerEmail, phone: body.phone || body.ownerPhone || null },
      })
      const owner = await tx.user.create({
        data: { hotelId: hotel.id, authUserId: authUser.authUserId, name: body.ownerName, email: body.ownerEmail, phone: body.ownerPhone || null, role: 'OWNER', status: 'INVITED', firstLogin: true },
      })
      const subscription = await tx.subscription.create({
        data: { hotelId: hotel.id, plan: body.plan, cycle: body.cycle, status: body.trial ? 'TRIAL' : 'ACTIVE', trialEndsAt: trialEnds, paidUntil },
      })
      const zoneRows = zoneNames.map((name, index) => ({ id: crypto.randomUUID(), hotelId: hotel.id, name, position: index }))
      await tx.zone.createMany({ data: zoneRows })
      const zoneId = new Map(zoneRows.map(zone => [zone.name, zone.id]))
      const spotRows: { id: string; hotelId: string; zoneId: string; name: string; publicToken: string }[] = []
      const usedTokens = new Set<string>()
      for (const zone of zonesInput) {
        const names = zone.spots.length ? zone.spots : ['Guest Welcome']
        for (const spotName of names) {
          let token = randomToken(18)
          while (usedTokens.has(token)) token = randomToken(18)
          usedTokens.add(token)
          spotRows.push({ id: crypto.randomUUID(), hotelId: hotel.id, zoneId: zoneId.get(zone.name)!, name: spotName, publicToken: token })
        }
      }
      await tx.spot.createMany({ data: spotRows })
      const form = await tx.form.create({ data: { hotelId: hotel.id, scope: 'HOTEL', scopeKey: 'hotel', draftQuestions: questions as unknown as object, updatedBy: owner.id } })
      await tx.formVersion.create({ data: { hotelId: hotel.id, formId: form.id, version: 1, questions: questions as unknown as object, publishedBy: owner.id } })
      await tx.auditLog.create({ data: { hotelId: hotel.id, action: 'Workspace created', target: hotel.name, details: `Workspace added by Revanta admin. ${spotRows.length} spots and QR codes created.` } })
      await adminAudit(tx, admin, { action: 'Hotel created', hotelId: hotel.id, target: hotel.name, details: `Plan ${body.plan} · ${body.trial ? `Trial ${body.trialDays} days` : `${body.cycle} paid`} · ${zoneRows.length} zones · ${spotRows.length} spots. Owner ${body.ownerEmail}.`, after: body.plan })
      const invite = teamInviteEmail({ hotelName: hotel.name, name: owner.name, role: 'Owner', email: owner.email, temporaryPassword: tempPassword, appUrl: ctx.env.appUrl, inviterName: admin.name })
      await enqueueJob(tx, 'SEND_EMAIL', { to: owner.email, subject: invite.subject, body: invite.text, html: invite.html, kind: 'owner-invite', hotelId: hotel.id })
      return { hotel, owner, subscription, spots: spotRows, zones: zoneRows }
    })
    res.status(201).json({
      property: { id: created.hotel.id, name: created.hotel.name, plan: created.subscription.plan, stage: billingInfo(created.subscription).stage, status: created.subscription.status },
      owner: { id: created.owner.id, name: created.owner.name, email: created.owner.email, status: created.owner.status },
      zones: created.zones.map(zone => ({ id: zone.id, name: zone.name })),
      spots: created.spots.map(spot => ({ id: spot.id, name: spot.name, zoneId: spot.zoneId, publicToken: spot.publicToken })),
      temporaryPassword: tempPassword,
    })
  })

  router.patch('/properties/:hotelId', requireAdminPermission('hotels.write'), async (req, res) => {
    const prisma = requirePrisma(ctx)
    const admin = req.admin as AuthAdmin
    const hotelId = uuid.parse(req.params.hotelId)
    const body = z.object({
      name: z.string().trim().min(2).max(120).optional(),
      city: z.string().trim().max(80).nullable().optional(),
      address: z.string().trim().max(200).nullable().optional(),
      contactEmail: z.union([z.string().trim().email().max(254), z.literal(''), z.null()]).optional(),
      phone: z.string().trim().max(40).nullable().optional(),
    }).parse(req.body)
    const hotel = await prisma.hotel.findUnique({ where: { id: hotelId } })
    if (!hotel) throw notFound('Property not found.')
    const updated = await prisma.$transaction(async tx => {
      const next = await tx.hotel.update({
        where: { id: hotelId },
        data: {
          ...(body.name !== undefined ? { name: body.name } : {}),
          ...(body.city !== undefined ? { city: body.city || null } : {}),
          ...(body.address !== undefined ? { address: body.address || null } : {}),
          ...(body.contactEmail !== undefined ? { contactEmail: body.contactEmail || null } : {}),
          ...(body.phone !== undefined ? { phone: body.phone || null } : {}),
        },
      })
      await adminAudit(tx, admin, { action: 'Hotel details updated', hotelId, target: next.name, details: 'Property details edited.', before: `${hotel.name} · ${hotel.city ?? ''} · ${hotel.contactEmail ?? ''}`, after: `${next.name} · ${next.city ?? ''} · ${next.contactEmail ?? ''}` })
      await tx.auditLog.create({ data: { hotelId, action: 'Hotel details updated', target: next.name, details: 'Revanta admin updated hotel details.' } })
      return next
    })
    res.json({ property: { id: updated.id, name: updated.name, city: updated.city, address: updated.address, contactEmail: updated.contactEmail, phone: updated.phone } })
  })

  router.post('/properties/:hotelId/invite', requireAdminPermission('hotels.write'), async (req, res) => {
    const prisma = requirePrisma(ctx)
    const admin = req.admin as AuthAdmin
    const hotelId = uuid.parse(req.params.hotelId)
    const hotel = await prisma.hotel.findUnique({ where: { id: hotelId }, select: { id: true, name: true } })
    if (!hotel) throw notFound('Property not found.')
    const owner = await prisma.user.findFirst({ where: { hotelId, role: 'OWNER' }, orderBy: { createdAt: 'asc' } })
    if (!owner) throw badRequest('This hotel has no owner record.', 'OWNER_MISSING')
    const tempPassword = `${randomToken(12)}Aa1!`
    const authUserId = owner.authUserId ?? (await ctx.adapters.auth.createUser({ email: owner.email, name: owner.name, password: tempPassword })).authUserId
    if (owner.authUserId) await ctx.adapters.auth.setPassword(owner.authUserId, tempPassword)
    await prisma.$transaction(async tx => {
      await tx.user.update({ where: { id: owner.id }, data: { authUserId, firstLogin: true, status: 'INVITED', otpHash: null, otpExpiresAt: null, sessionsRevokedAt: new Date() } })
      const invite = teamInviteEmail({ hotelName: hotel.name, name: owner.name, role: 'Owner', email: owner.email, temporaryPassword: tempPassword, appUrl: ctx.env.appUrl, inviterName: admin.name })
      await enqueueJob(tx, 'SEND_EMAIL', { to: owner.email, subject: invite.subject, body: invite.text, html: invite.html, kind: 'owner-invite', hotelId })
      await adminAudit(tx, admin, { action: 'Owner invite sent', hotelId, target: hotel.name, details: `Invitation sent to ${owner.email}.` })
      await tx.auditLog.create({ data: { hotelId, action: 'Owner invite sent', target: owner.name, details: 'Revanta admin sent a new owner invite.' } })
    })
    res.json({ ok: true, temporaryPassword: tempPassword })
  })

  router.patch('/properties/:hotelId/plan', requireAdminPermission('billing.write'), async (req, res) => {
    const prisma = requirePrisma(ctx)
    const admin = req.admin as AuthAdmin
    const hotelId = uuid.parse(req.params.hotelId)
    const body = z.object({ plan: z.enum(['STARTER', 'GROWTH', 'PRO']), cycle: z.enum(['MONTHLY', 'YEARLY']).optional() }).parse(req.body)
    const [hotel, subscription] = await Promise.all([
      prisma.hotel.findUnique({ where: { id: hotelId }, select: { id: true, name: true } }),
      prisma.subscription.findUnique({ where: { hotelId } }),
    ])
    if (!hotel || !subscription) throw notFound('Property not found.')
    const updated = await prisma.$transaction(async tx => {
      const next = await tx.subscription.update({ where: { hotelId }, data: { plan: body.plan, ...(body.cycle ? { cycle: body.cycle } : {}) } })
      await adminAudit(tx, admin, { action: 'Plan changed', hotelId, target: hotel.name, details: `${body.plan}${body.cycle ? ` · ${body.cycle}` : ''}.`, before: `${subscription.plan} · ${subscription.cycle}`, after: `${next.plan} · ${next.cycle}` })
      await tx.auditLog.create({ data: { hotelId, action: 'Plan changed', target: hotel.name, details: `Revanta admin changed the plan to ${body.plan}.`, before: subscription.plan, after: next.plan } })
      return next
    })
    res.json({ plan: updated.plan, cycle: updated.cycle, status: updated.status })
  })

  router.post('/properties/:hotelId/archive', requireAdminPermission('hotels.write'), async (req, res) => {
    const prisma = requirePrisma(ctx)
    const admin = req.admin as AuthAdmin
    const hotelId = uuid.parse(req.params.hotelId)
    const hotel = await prisma.hotel.findUnique({ where: { id: hotelId }, select: { id: true, name: true, archivedAt: true } })
    if (!hotel) throw notFound('Property not found.')
    if (hotel.archivedAt) throw conflict('This property is already archived.', 'ALREADY_ARCHIVED')
    const now = new Date()
    await prisma.$transaction(async tx => {
      await tx.hotel.update({ where: { id: hotelId }, data: { archivedAt: now } })
      await adminAudit(tx, admin, { action: 'Hotel archived', hotelId, target: hotel.name, details: 'Archived instead of deleted. Data is kept.', before: 'Active', after: 'Archived' })
      await tx.auditLog.create({ data: { hotelId, action: 'Workspace archived', target: hotel.name, details: 'Revanta admin archived this workspace.' } })
    })
    res.json({ archivedAt: now.getTime() })
  })

  router.post('/properties/:hotelId/restore', requireAdminPermission('hotels.write'), async (req, res) => {
    const prisma = requirePrisma(ctx)
    const admin = req.admin as AuthAdmin
    const hotelId = uuid.parse(req.params.hotelId)
    const hotel = await prisma.hotel.findUnique({ where: { id: hotelId }, select: { id: true, name: true, archivedAt: true } })
    if (!hotel) throw notFound('Property not found.')
    if (!hotel.archivedAt) throw conflict('This property is not archived.', 'NOT_ARCHIVED')
    await prisma.$transaction(async tx => {
      await tx.hotel.update({ where: { id: hotelId }, data: { archivedAt: null } })
      await adminAudit(tx, admin, { action: 'Hotel restored', hotelId, target: hotel.name, details: 'Restored from archive.', before: 'Archived', after: 'Active' })
    })
    res.json({ archivedAt: null })
  })

  router.post('/properties/:hotelId/payments', requireAdminPermission('billing.write'), async (req, res) => {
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
      const nextStatus = subscription.suspendedAt ? 'READ_ONLY' : 'ACTIVE'
      const updated = await tx.subscription.update({ where: { hotelId }, data: { paidUntil: end, status: nextStatus, lockedAt: subscription.suspendedAt ? subscription.lockedAt : null } })
      await adminAudit(tx, admin, { action: 'Manual payment recorded', hotelId, target: hotel.name, details: `${body.method} · ${body.reference} · ${CURRENCY} ${(body.amountMinor / 100).toFixed(2)} · ${body.periodDays} days.`, before: subscription.paidUntil?.toISOString() ?? 'No paid period', after: end.toISOString() })
      await tx.auditLog.create({ data: { hotelId, action: 'Manual payment recorded', target: invoice.number, details: `${body.method} payment of ${CURRENCY} ${(body.amountMinor / 100).toFixed(2)} recorded by Revanta admin.`, before: subscription.status, after: updated.status } })
      return { invoice, subscription: updated }
    })
    res.status(201).json({ invoice: invoiceAdminOut(result.invoice), paidUntil: result.subscription.paidUntil?.getTime(), status: result.subscription.status })
  })

  router.post('/properties/:hotelId/extend', requireAdminPermission('hotels.write'), async (req, res) => {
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

  router.post('/properties/:hotelId/suspend', requireAdminPermission('hotels.write'), async (req, res) => {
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
      await tx.auditLog.create({ data: { hotelId, action: 'Workspace suspended', target: hotel.name, details: body.reason || 'Suspended by Revanta admin. Guest submissions are stopped.' } })
      return next
    })
    res.json({ suspendedAt: updated.suspendedAt?.getTime() ?? null, readOnly: true })
  })

  router.post('/properties/:hotelId/reactivate', requireAdminPermission('hotels.write'), async (req, res) => {
    const prisma = requirePrisma(ctx)
    const admin = req.admin as AuthAdmin
    const hotelId = uuid.parse(req.params.hotelId)
    const [hotel, subscription] = await Promise.all([
      prisma.hotel.findUnique({ where: { id: hotelId }, select: { id: true, name: true } }),
      prisma.subscription.findUnique({ where: { hotelId } }),
    ])
    if (!hotel || !subscription) throw notFound('Property not found.')
    const now = new Date()
    // Clearing a suspension must not inherit the stored READ_ONLY status, otherwise a valid trial or paid period stays locked.
    const normalizedStatus = subscription.paidUntil
      ? 'ACTIVE'
      : (subscription.trialEndsAt && subscription.trialEndsAt.getTime() > now.getTime() ? 'TRIAL' : 'ACTIVE')
    const info = billingInfo({ ...subscription, suspendedAt: null, lockedAt: null, status: normalizedStatus }, now.getTime())
    const status = info.stage === 'Trial' ? 'TRIAL' : info.stage === 'Read-only' ? 'READ_ONLY' : info.stage === 'Past due' ? 'PAST_DUE' : 'ACTIVE'
    const updated = await prisma.$transaction(async tx => {
      const next = await tx.subscription.update({ where: { hotelId }, data: { suspendedAt: null, lockedAt: null, status } })
      await adminAudit(tx, admin, { action: 'Property reactivated', hotelId, target: hotel.name, details: `Billing stage is ${info.stage}.`, before: subscription.status, after: status })
      await tx.auditLog.create({ data: { hotelId, action: 'Workspace reactivated', target: hotel.name, details: `Revanta admin reactivated the workspace. Billing stage: ${info.stage}.` } })
      return next
    })
    res.json({ suspendedAt: null, status: updated.status, stage: info.stage, readOnly: info.locked })
  })

  // Private admin notes.
  router.get('/properties/:hotelId/notes', requireAdminPermission('hotels.read'), async (req, res) => {
    const prisma = requirePrisma(ctx)
    const hotelId = uuid.parse(req.params.hotelId)
    const notes = await prisma.adminNote.findMany({ where: { hotelId }, orderBy: { createdAt: 'desc' }, take: 100 })
    res.json({ items: notes.map(note => ({ id: note.id, adminEmail: note.adminEmail, body: note.body, createdAt: note.createdAt.getTime() })) })
  })

  router.post('/properties/:hotelId/notes', requireAdminPermission('hotels.write'), async (req, res) => {
    const prisma = requirePrisma(ctx)
    const admin = req.admin as AuthAdmin
    const hotelId = uuid.parse(req.params.hotelId)
    const body = z.object({ body: z.string().trim().min(1, 'Write a note.').max(2000) }).parse(req.body)
    const hotel = await prisma.hotel.findUnique({ where: { id: hotelId }, select: { id: true, name: true } })
    if (!hotel) throw notFound('Property not found.')
    const note = await prisma.adminNote.create({ data: { hotelId, adminId: admin.id, adminEmail: admin.email, body: body.body } })
    await adminAudit(prisma, admin, { action: 'Admin note added', hotelId, target: hotel.name, details: body.body.slice(0, 200) })
    res.status(201).json({ note: { id: note.id, adminEmail: note.adminEmail, body: note.body, createdAt: note.createdAt.getTime() } })
  })

  router.delete('/properties/:hotelId/notes/:noteId', requireAdminPermission('hotels.write'), async (req, res) => {
    const prisma = requirePrisma(ctx)
    const admin = req.admin as AuthAdmin
    const hotelId = uuid.parse(req.params.hotelId)
    const noteId = uuid.parse(req.params.noteId)
    const note = await prisma.adminNote.findFirst({ where: { id: noteId, hotelId } })
    if (!note) throw notFound('Note not found.')
    await prisma.adminNote.delete({ where: { id: noteId } })
    await adminAudit(prisma, admin, { action: 'Admin note deleted', hotelId, target: note.adminEmail, details: note.body.slice(0, 200) })
    res.json({ ok: true })
  })

  // Full hotel activity history (hotel audit + admin actions).
  router.get('/properties/:hotelId/activity', requireAdminPermission('hotels.read'), async (req, res) => {
    const prisma = requirePrisma(ctx)
    const hotelId = uuid.parse(req.params.hotelId)
    const query = z.object({ page: z.coerce.number().int().min(1).default(1), pageSize: z.coerce.number().int().min(1).max(100).default(25) }).parse(req.query)
    const hotel = await prisma.hotel.findUnique({ where: { id: hotelId }, select: { id: true } })
    if (!hotel) throw notFound('Property not found.')
    const take = query.page * query.pageSize
    const [hotelLogs, adminLogs, hotelTotal, adminTotal] = await Promise.all([
      prisma.auditLog.findMany({ where: { hotelId }, include: { actor: { select: { name: true } } }, orderBy: { createdAt: 'desc' }, take }),
      prisma.adminAuditLog.findMany({ where: { hotelId }, orderBy: { createdAt: 'desc' }, take }),
      prisma.auditLog.count({ where: { hotelId } }),
      prisma.adminAuditLog.count({ where: { hotelId } }),
    ])
    const merged = [
      ...hotelLogs.map(row => ({ id: row.id, source: 'hotel' as const, time: row.createdAt.getTime(), actor: row.actor?.name ?? 'System', action: row.action, target: row.target, details: row.details, before: row.before, after: row.after })),
      ...adminLogs.map(row => ({ id: row.id, source: 'admin' as const, time: row.createdAt.getTime(), actor: row.adminEmail, action: row.action, target: row.target, details: row.details, before: row.before, after: row.after })),
    ].sort((a, b) => b.time - a.time)
    const total = hotelTotal + adminTotal
    const items = merged.slice((query.page - 1) * query.pageSize, query.page * query.pageSize)
    res.json({ items, page: query.page, pageSize: query.pageSize, total, hasMore: query.page * query.pageSize < total })
  })

  // Onboarding tracker.
  router.get('/onboarding', requireAdminPermission('hotels.read'), async (_req, res) => {
    const prisma = requirePrisma(ctx)
    const now = Date.now()
    const [hotels, reviews] = await Promise.all([
      prisma.hotel.findMany({
        select: {
          id: true, name: true, createdAt: true, archivedAt: true,
          _count: { select: { zones: true, spots: true, users: true } },
          users: { where: { role: 'OWNER' }, select: { status: true, lastLoginAt: true }, take: 1 },
        },
        orderBy: { createdAt: 'desc' },
      }),
      prisma.review.groupBy({ by: ['hotelId'], where: { flagged: false }, _count: { _all: true } }),
    ])
    const withReviews = new Set(reviews.map(row => row.hotelId))
    const items = hotels.map(hotel => onboardingFor(hotel, hotel.users[0], withReviews.has(hotel.id), now))
    res.json({
      items,
      summary: {
        total: items.length, complete: items.filter(item => item.complete && !item.archived).length,
        stuck: items.filter(item => item.stuck && !item.archived).length,
        stages: {
          invited: items.filter(item => item.invited && !item.archived).length,
          loggedIn: items.filter(item => item.loggedIn && !item.archived).length,
          zonesAdded: items.filter(item => item.zonesAdded && !item.archived).length,
          qrReady: items.filter(item => item.qrReady && !item.archived).length,
          firstReview: items.filter(item => item.firstReview && !item.archived).length,
        },
      },
    })
  })

  // Billing payment history across hotels plus CSV export and receipts.
  router.get('/billing/invoices', requireAdminPermission('billing.read'), async (req, res) => {
    const prisma = requirePrisma(ctx)
    const query = z.object({
      q: z.string().trim().max(120).optional(), hotelId: uuid.optional(),
      method: z.enum(['PAYSTACK', 'MANUAL', 'BANK', 'CASH', 'MOMO']).optional(),
      status: z.string().trim().max(20).optional(),
      page: z.coerce.number().int().min(1).default(1), pageSize: z.coerce.number().int().min(1).max(100).default(25),
    }).parse(req.query)
    const where: Prisma.InvoiceWhereInput = {
      ...(query.hotelId ? { hotelId: query.hotelId } : {}),
      ...(query.method ? { method: query.method } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(query.q ? { OR: [{ number: { contains: query.q, mode: 'insensitive' } }, { reference: { contains: query.q, mode: 'insensitive' } }, { paystackReference: { contains: query.q, mode: 'insensitive' } }, { hotel: { name: { contains: query.q, mode: 'insensitive' } } }] } : {}),
    }
    const [total, rows, hotels, sum] = await Promise.all([
      prisma.invoice.count({ where }),
      prisma.invoice.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
      prisma.hotel.findMany({ select: { id: true, name: true } }),
      prisma.invoice.aggregate({ where: { ...where, status: 'paid' }, _sum: { amountMinor: true } }),
    ])
    const names = new Map(hotels.map(hotel => [hotel.id, hotel.name]))
    res.json({
      items: rows.map(invoice => ({ ...invoiceAdminOut(invoice), hotelId: invoice.hotelId, hotelName: names.get(invoice.hotelId) ?? 'Property' })),
      total, paidTotalMinor: sum._sum.amountMinor ?? 0, page: query.page, pageSize: query.pageSize, hasMore: query.page * query.pageSize < total,
    })
  })

  router.get('/billing/export', requireAdminPermission('billing.read'), async (req, res) => {
    const prisma = requirePrisma(ctx)
    const query = z.object({ q: z.string().trim().max(120).optional(), hotelId: uuid.optional(), status: z.string().trim().max(20).optional() }).parse(req.query)
    const rows = await prisma.invoice.findMany({
      where: {
        ...(query.hotelId ? { hotelId: query.hotelId } : {}),
        ...(query.status ? { status: query.status } : {}),
        ...(query.q ? { OR: [{ number: { contains: query.q, mode: 'insensitive' } }, { reference: { contains: query.q, mode: 'insensitive' } }, { hotel: { name: { contains: query.q, mode: 'insensitive' } } }] } : {}),
      },
      include: { hotel: { select: { name: true } } },
      orderBy: { createdAt: 'desc' }, take: 5000,
    })
    const csv = toCsv(['Invoice', 'Hotel', 'Status', 'Method', 'AmountMinor', 'Currency', 'Reference', 'PeriodStart', 'PeriodEnd', 'PaidAt', 'CreatedAt', 'Notes'],
      rows.map(row => [row.number, row.hotel.name, row.status, row.method, row.amountMinor, row.currency, row.reference ?? row.paystackReference ?? '', row.periodStart?.toISOString() ?? '', row.periodEnd?.toISOString() ?? '', row.paidAt?.toISOString() ?? '', row.createdAt.toISOString(), row.notes ?? '']))
    res.setHeader('Content-Type', 'text/csv; charset=utf-8')
    res.setHeader('Content-Disposition', 'attachment; filename="revanta-payments.csv"')
    res.send(csv)
  })

  router.get('/invoices/:invoiceId/receipt', requireAdminPermission('billing.read'), async (req, res) => {
    const prisma = requirePrisma(ctx)
    const invoiceId = uuid.parse(req.params.invoiceId)
    const invoice = await prisma.invoice.findUnique({ where: { id: invoiceId }, include: { hotel: { select: { id: true, name: true, contactEmail: true, address: true } } } })
    if (!invoice) throw notFound('Invoice not found.')
    res.json({
      receipt: {
        invoiceNumber: invoice.number, hotelId: invoice.hotel.id, hotelName: invoice.hotel.name, hotelEmail: invoice.hotel.contactEmail, hotelAddress: invoice.hotel.address,
        amountMinor: invoice.amountMinor, amount: invoice.amountMinor / 100, currency: invoice.currency, status: invoice.status, method: invoice.method,
        reference: invoice.reference ?? invoice.paystackReference ?? null, notes: invoice.notes,
        periodStart: invoice.periodStart?.getTime() ?? null, periodEnd: invoice.periodEnd?.getTime() ?? null,
        paidAt: invoice.paidAt?.getTime() ?? null, createdAt: invoice.createdAt.getTime(), issuedBy: 'Revanta',
      },
    })
  })

  router.get('/reminders', requireAdminPermission('hotels.read'), async (req, res) => {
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

  router.post('/reminders', requireAdminPermission('hotels.write'), async (req, res) => {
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

  router.post('/jobs/run', requireAdminPermission('jobs'), async (req, res) => {
    const prisma = requirePrisma(ctx)
    const admin = req.admin as AuthAdmin
    const body = z.object({ limit: z.coerce.number().int().min(1).max(100).default(25) }).parse(req.body ?? {})
    const result = await runJobs({ ...ctx, prisma }, { limit: body.limit })
    await adminAudit(prisma, admin, { action: 'Jobs runner executed', target: 'Background jobs', details: `${result.processed} processed · ${result.done} done · ${result.retried} retried · ${result.failed} failed.` })
    res.json(result)
  })

  router.get('/system-feedback', requireAdminPermission('overview'), async (req, res) => {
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

  // Global search for the admin top bar.
  router.get('/search', requireAdminPermission('overview'), async (req, res) => {
    const prisma = requirePrisma(ctx)
    const query = z.object({ q: z.string().trim().min(1).max(120) }).parse(req.query)
    const q = query.q
    const [hotels, users, tickets] = await Promise.all([
      prisma.hotel.findMany({ where: { OR: [{ name: { contains: q, mode: 'insensitive' } }, { city: { contains: q, mode: 'insensitive' } }, { contactEmail: { contains: q, mode: 'insensitive' } }] }, select: { id: true, name: true, city: true, archivedAt: true }, take: 6 }),
      prisma.user.findMany({ where: { OR: [{ name: { contains: q, mode: 'insensitive' } }, { email: { contains: q, mode: 'insensitive' } }] }, select: { id: true, name: true, email: true, role: true, status: true, hotelId: true, hotel: { select: { name: true } } }, take: 6 }),
      prisma.supportTicket.findMany({ where: { OR: [{ subject: { contains: q, mode: 'insensitive' } }, { body: { contains: q, mode: 'insensitive' } }] }, select: { id: true, subject: true, status: true, hotelName: true }, take: 6 }),
    ])
    res.json({
      hotels: hotels.map(hotel => ({ id: hotel.id, name: hotel.name, city: hotel.city, archived: Boolean(hotel.archivedAt) })),
      users: users.map(user => ({ id: user.id, name: user.name, email: user.email, role: user.role, status: user.status, hotelId: user.hotelId, hotelName: user.hotel.name })),
      tickets: tickets.map(ticket => ({ id: ticket.id, subject: ticket.subject, status: ticket.status, hotelName: ticket.hotelName })),
    })
  })

  // View as hotel: read-only, time-limited, reason required, logged, guest contacts hidden.
  router.post('/properties/:hotelId/view-as', requireAdminPermission('view-as'), async (req, res) => {
    const prisma = requirePrisma(ctx)
    const admin = req.admin as AuthAdmin
    const hotelId = uuid.parse(req.params.hotelId)
    const body = z.object({ reason: z.string().trim().min(3, 'Enter a reason for viewing as this hotel.').max(300) }).parse(req.body)
    const hotel = await prisma.hotel.findUnique({ where: { id: hotelId }, select: { id: true, name: true } })
    if (!hotel) throw notFound('Property not found.')
    const expiresAt = new Date(Date.now() + 15 * 60_000)
    const session = await prisma.viewAsSession.create({ data: { adminId: admin.id, adminEmail: admin.email, hotelId, reason: body.reason, expiresAt } })
    await adminAudit(prisma, admin, { action: 'View as hotel started', hotelId, target: hotel.name, details: `Reason: ${body.reason}. Session ends ${expiresAt.toISOString()}.` })
    res.status(201).json({ session: { id: session.id, hotelId, hotelName: hotel.name, reason: session.reason, expiresAt: expiresAt.getTime() } })
  })

  router.get('/view-as/:sessionId', requireAdminPermission('view-as'), async (req, res) => {
    const prisma = requirePrisma(ctx)
    const admin = req.admin as AuthAdmin
    const sessionId = uuid.parse(req.params.sessionId)
    const session = await prisma.viewAsSession.findUnique({ where: { id: sessionId } })
    if (!session || session.adminId !== admin.id) throw notFound('View session not found.')
    if (session.endedAt) throw forbidden('This view session has ended.', 'VIEW_AS_ENDED')
    if (session.expiresAt.getTime() < Date.now()) throw forbidden('This view session has expired.', 'VIEW_AS_EXPIRED')
    const [hotel, subscription, zones, spots, team, reviews, notes] = await Promise.all([
      prisma.hotel.findUniqueOrThrow({ where: { id: session.hotelId }, select: { id: true, name: true, city: true, address: true, contactEmail: true, phone: true, logoUrl: true, lowAlerts: true, summary: true } }),
      prisma.subscription.findUnique({ where: { hotelId: session.hotelId } }),
      prisma.zone.findMany({ where: { hotelId: session.hotelId }, select: { id: true, name: true }, orderBy: { position: 'asc' } }),
      prisma.spot.findMany({ where: { hotelId: session.hotelId }, select: { id: true, zoneId: true, name: true, scans: true, active: true, publicToken: true }, orderBy: { createdAt: 'asc' } }),
      prisma.user.findMany({ where: { hotelId: session.hotelId }, select: { id: true, name: true, email: true, role: true, status: true }, orderBy: { createdAt: 'asc' } }),
      prisma.review.findMany({ where: { hotelId: session.hotelId, flagged: false }, orderBy: { createdAt: 'desc' }, take: 100, include: { answers: true } }),
      prisma.adminNote.findMany({ where: { hotelId: session.hotelId }, orderBy: { createdAt: 'desc' }, take: 20 }),
    ])
    const info = billingInfo(subscription)
    // Guest contact details are hidden in view-as mode.
    res.json({
      session: { id: session.id, reason: session.reason, expiresAt: session.expiresAt.getTime(), readOnly: true },
      hotel: { name: hotel.name, city: hotel.city, address: hotel.address, contactEmail: hotel.contactEmail, phone: hotel.phone, logo: hotel.logoUrl, lowAlerts: hotel.lowAlerts, summary: hotel.summary },
      billing: subscription ? { plan: subscription.plan, cycle: subscription.cycle, stage: info.stage, readOnly: info.locked, activeTrial: info.activeTrial, trialDays: info.trialDays, paymentDays: info.paymentDays, graceDays: info.graceDays } : null,
      zones: zones.map(zone => ({ id: zone.id, name: zone.name })),
      spots: spots.map(spot => ({ id: spot.id, zone: spot.zoneId, name: spot.name, scans: spot.scans, active: spot.active, publicToken: spot.publicToken })),
      team: team.map(user => ({ id: user.id, name: user.name, email: user.email, role: user.role, status: user.status })),
      reviews: reviews.map(review => ({
        id: review.id, ref: review.reference, guest: review.guestName ?? 'Anonymous', zone: review.zoneId, spotId: review.spotId,
        rating: review.rating, comment: review.comment ?? '', answers: review.answers.map(answer => ({ prompt: answer.prompt, value: answer.value })),
        status: review.status, createdAt: review.createdAt.getTime(),
      })),
      notes: notes.map(note => ({ id: note.id, body: note.body, adminEmail: note.adminEmail, createdAt: note.createdAt.getTime() })),
    })
  })

  router.delete('/view-as/:sessionId', requireAdminPermission('view-as'), async (req, res) => {
    const prisma = requirePrisma(ctx)
    const admin = req.admin as AuthAdmin
    const sessionId = uuid.parse(req.params.sessionId)
    const session = await prisma.viewAsSession.findUnique({ where: { id: sessionId } })
    if (!session || session.adminId !== admin.id) throw notFound('View session not found.')
    if (!session.endedAt) {
      await prisma.viewAsSession.update({ where: { id: sessionId }, data: { endedAt: new Date() } })
      await adminAudit(prisma, admin, { action: 'View as hotel ended', hotelId: session.hotelId, target: session.hotelId, details: `Reason: ${session.reason}.` })
    }
    res.json({ ok: true })
  })

  router.get('/audit', requireAdminPermission('audit.read'), async (req, res) => {
    const prisma = requirePrisma(ctx)
    const query = z.object({
      q: z.string().trim().max(120).optional(),
      action: z.string().trim().max(80).optional(),
      adminId: uuid.optional(),
      hotelId: uuid.optional(),
      page: z.coerce.number().int().min(1).default(1),
      pageSize: z.coerce.number().int().min(1).max(100).default(25),
    }).parse(req.query)
    const where: Prisma.AdminAuditLogWhereInput = {
      ...(query.adminId ? { adminId: query.adminId } : {}),
      ...(query.hotelId ? { hotelId: query.hotelId } : {}),
      ...(query.action ? { action: { contains: query.action, mode: 'insensitive' } } : {}),
      ...(query.q ? { OR: [{ adminEmail: { contains: query.q, mode: 'insensitive' } }, { action: { contains: query.q, mode: 'insensitive' } }, { target: { contains: query.q, mode: 'insensitive' } }, { details: { contains: query.q, mode: 'insensitive' } }] } : {}),
    }
    const [total, rows] = await Promise.all([
      prisma.adminAuditLog.count({ where }),
      prisma.adminAuditLog.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
    ])
    res.json({ items: rows.map(row => ({ id: row.id, time: row.createdAt.getTime(), adminEmail: row.adminEmail, action: row.action, hotelId: row.hotelId, target: row.target, details: row.details, before: row.before, after: row.after })), page: query.page, pageSize: query.pageSize, total, hasMore: query.page * query.pageSize < total })
  })

  router.get('/audit/export', requireAdminPermission('audit.read'), async (req, res) => {
    const prisma = requirePrisma(ctx)
    const query = z.object({ q: z.string().trim().max(120).optional(), action: z.string().trim().max(80).optional(), hotelId: uuid.optional() }).parse(req.query)
    const rows = await prisma.adminAuditLog.findMany({
      where: {
        ...(query.hotelId ? { hotelId: query.hotelId } : {}),
        ...(query.action ? { action: { contains: query.action, mode: 'insensitive' } } : {}),
        ...(query.q ? { OR: [{ adminEmail: { contains: query.q, mode: 'insensitive' } }, { action: { contains: query.q, mode: 'insensitive' } }, { target: { contains: query.q, mode: 'insensitive' } }] } : {}),
      },
      orderBy: { createdAt: 'desc' }, take: 5000,
    })
    const csv = toCsv(['Time', 'Admin', 'Action', 'HotelId', 'Target', 'Details', 'Before', 'After'], rows.map(row => [row.createdAt.toISOString(), row.adminEmail, row.action, row.hotelId ?? '', row.target, row.details ?? '', row.before ?? '', row.after ?? '']))
    res.setHeader('Content-Type', 'text/csv; charset=utf-8')
    res.setHeader('Content-Disposition', 'attachment; filename="revanta-admin-audit.csv"')
    res.send(csv)
  })

  router.use('/', createAdminExtrasRouter(ctx))

  return router
}

async function defaultQuestionsForPlatform(prisma: PrismaClient) {
  const row = await prisma.platformTemplate.findFirst({ where: { isDefault: true }, orderBy: [{ position: 'asc' }, { createdAt: 'asc' }] })
  const parsed = row ? parseQuestions(row.questions) : []
  return parsed.length ? parsed : defaultHotelQuestions()
}
