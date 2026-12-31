import { Router } from 'express'
import { z } from 'zod'
import type { Prisma } from '@prisma/client'
import type { AppContext } from '../lib/access.js'
import { assertWritable, assertZoneAccess, requirePrisma, writeAudit } from '../lib/access.js'
import { badRequest, forbidden, notFound } from '../lib/errors.js'
import { isReviewLocked, lockedSince } from '../lib/billing.js'
import { can } from '../middleware/permissions.js'
import { reviewStatusFromLabel, reviewOut, toCsv, zoneIdsFor } from './helpers.js'
import type { AuthMember } from '../middleware/auth.js'

const listSchema = z.object({
  status: z.enum(['New', 'Read', 'Resolved']).optional(),
  zoneId: z.string().uuid().optional(),
  spotId: z.string().uuid().optional(),
  rating: z.coerce.number().int().min(1).max(5).optional(),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
  q: z.string().trim().max(120).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
})

const actionSchema = z.object({
  action: z.enum(['read', 'resolve', 'reopen', 'note']),
  note: z.string().max(1000).optional(),
})

function reviewWhere(member: AuthMember, zoneIds: string[], filters: z.infer<typeof listSchema>, cutoff: Date | null = null): Prisma.ReviewWhereInput {
  const where: Prisma.ReviewWhereInput = { hotelId: member.hotelId, flagged: false }
  if (member.role !== 'OWNER') where.zoneId = { in: member.zoneIds }
  if (filters.zoneId) where.zoneId = filters.zoneId
  if (filters.spotId) where.spotId = filters.spotId
  if (filters.status) where.status = reviewStatusFromLabel[filters.status]
  if (filters.rating) where.rating = filters.rating
  if (filters.from || filters.to) where.createdAt = { ...(filters.from ? { gte: new Date(filters.from) } : {}), ...(filters.to ? { lte: new Date(filters.to) } : {}) }
  if (filters.q) {
    const q = filters.q
    where.OR = [
      { reference: { contains: q, mode: 'insensitive' } },
      { comment: { contains: q, mode: 'insensitive' } },
      { spot: { name: { contains: q, mode: 'insensitive' } } },
    ]
  }
  if (cutoff) where.AND = [{ createdAt: { lt: cutoff } }]
  void zoneIds
  return where
}

async function cutoffFor(prisma: ReturnType<typeof requirePrisma>, hotelId: string): Promise<Date | null> {
  const sub = await prisma.subscription.findUnique({ where: { hotelId } })
  return lockedSince(sub)
}

const include = { answers: true, notes: { include: { author: { select: { name: true } } } } } as const

export function createReviewsRouter(ctx: AppContext, deps: { requireReviews: import('express').RequestHandler }): Router {
  const router = Router()

  router.get('/', deps.requireReviews, async (req, res) => {
    const prisma = requirePrisma(ctx)
    const member = req.member as AuthMember
    const filters = listSchema.parse(req.query)
    if (filters.zoneId) {
      assertZoneAccess(member, filters.zoneId)
      if (!(await prisma.zone.count({ where: { id: filters.zoneId, hotelId: member.hotelId } }))) throw forbidden('This zone is outside your access.')
    }
    const zoneIds = await zoneIdsFor(prisma, member)
    const cutoff = await cutoffFor(prisma, member.hotelId)
    const where = reviewWhere(member, zoneIds, filters, cutoff)
    const [total, rows] = await Promise.all([
      prisma.review.count({ where }),
      prisma.review.findMany({ where, include, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: (filters.page - 1) * filters.pageSize, take: filters.pageSize }),
    ])
    const now = Date.now()
    res.json({ items: rows.map(row => reviewOut(row, now)), page: filters.page, pageSize: filters.pageSize, total, hasMore: filters.page * filters.pageSize < total })
  })

  router.get('/export', deps.requireReviews, async (req, res) => {
    const prisma = requirePrisma(ctx)
    const member = req.member as AuthMember
    const filters = listSchema.parse({ ...req.query, page: 1, pageSize: 100 })
    if (filters.zoneId) {
      assertZoneAccess(member, filters.zoneId)
      if (!(await prisma.zone.count({ where: { id: filters.zoneId, hotelId: member.hotelId } }))) throw forbidden('This zone is outside your access.')
    }
    const zoneIds = await zoneIdsFor(prisma, member)
    const cutoff = await cutoffFor(prisma, member.hotelId)
    const rows = await prisma.review.findMany({
      where: reviewWhere(member, zoneIds, filters, cutoff), include: { spot: { select: { name: true } }, zone: { select: { name: true } }, answers: true },
      orderBy: { createdAt: 'desc' }, take: 5000,
    })
    const csv = toCsv(
      ['Reference', 'Guest', 'Zone', 'Spot', 'Rating', 'Comment', 'Status', 'Date', 'Answers'],
      rows.map(row => [row.reference, row.guestName ?? 'Anonymous', row.zone.name, row.spot.name, row.rating, row.comment ?? '', row.status, row.createdAt.toISOString(), row.answers.map(answer => `${answer.prompt}: ${answer.value}`).join(' | ')]),
    )
    res.setHeader('Content-Type', 'text/csv; charset=utf-8')
    res.setHeader('Content-Disposition', 'attachment; filename="revanta-reviews.csv"')
    res.send(csv)
  })

  // Locked reviews: counts per zone and date only. Never content.
  router.get('/locked', deps.requireReviews, async (req, res) => {
    const prisma = requirePrisma(ctx)
    const member = req.member as AuthMember
    const cutoff = await cutoffFor(prisma, member.hotelId)
    if (!cutoff) { res.json({ locked: false, total: 0, since: null, byZone: [], byDate: [] }); return }
    const zoneIds = await zoneIdsFor(prisma, member)
    const where: Prisma.ReviewWhereInput = {
      hotelId: member.hotelId, flagged: false, createdAt: { gte: cutoff }, zoneId: { in: zoneIds },
    }
    const [total, byZoneRows, rows, zones] = await Promise.all([
      prisma.review.count({ where }),
      prisma.review.groupBy({ by: ['zoneId'], where, _count: { _all: true } }),
      prisma.review.findMany({ where, select: { createdAt: true }, orderBy: { createdAt: 'desc' }, take: 20_000 }),
      prisma.zone.findMany({ where: { hotelId: member.hotelId, id: { in: zoneIds } }, select: { id: true, name: true } }),
    ])
    const names = new Map(zones.map(zone => [zone.id, zone.name]))
    const byDate = new Map<string, number>()
    for (const row of rows) {
      const day = row.createdAt.toISOString().slice(0, 10)
      byDate.set(day, (byDate.get(day) ?? 0) + 1)
    }
    res.json({
      locked: true, total, since: cutoff.getTime(),
      byZone: byZoneRows.map(row => ({ zoneId: row.zoneId, zoneName: names.get(row.zoneId) ?? 'Zone', count: row._count._all })).sort((a, b) => b.count - a.count),
      byDate: [...byDate.entries()].map(([date, count]) => ({ date, count })).sort((a, b) => (a.date < b.date ? 1 : -1)),
    })
  })

  router.patch('/:id', deps.requireReviews, async (req, res) => {
    const prisma = requirePrisma(ctx)
    const member = req.member as AuthMember
    const id = z.string().uuid().parse(req.params.id)
    const body = actionSchema.parse(req.body)
    const existing = await prisma.review.findFirst({ where: { id, hotelId: member.hotelId }, include })
    if (!existing || existing.flagged) throw notFound('Review not found.')
    const cutoff = await cutoffFor(prisma, member.hotelId)
    if (isReviewLocked(existing, cutoff)) throw forbidden('This review is locked until the workspace is renewed.', 'REVIEW_LOCKED')
    assertZoneAccess(member, existing.zoneId)
    await assertWritable(prisma, member.hotelId)
    const now = new Date()
    const snapshot = (row: typeof existing) => `${row.status}${row.resolutionNote ? ` · ${row.resolutionNote}` : ''}`
    const before = snapshot(existing)
    let action = ''
    let details = ''
    let updated = existing
    if (body.action === 'read') {
      if (existing.status === 'NEW') {
        updated = await prisma.review.update({ where: { id }, data: { status: 'READ', readAt: now, readById: member.id }, include })
        action = 'Review updated'; details = 'Review marked as read'
      }
    } else if (body.action === 'resolve') {
      const note = body.note?.trim() || null
      updated = await prisma.review.update({
        where: { id },
        data: { status: 'RESOLVED', resolvedAt: now, resolvedById: member.id, resolutionNote: note, readAt: existing.readAt ?? now, readById: existing.readById ?? member.id },
        include,
      })
      action = 'Review updated'; details = 'Review resolved'
    } else if (body.action === 'reopen') {
      updated = await prisma.review.update({
        where: { id },
        data: { status: existing.readAt ? 'READ' : 'NEW', resolvedAt: null, resolvedById: null, resolutionNote: null },
        include,
      })
      action = 'Review updated'; details = 'Review reopened'
    } else {
      const text = body.note?.trim()
      if (!text) throw badRequest('Write a note before saving.', 'NOTE_REQUIRED')
      await prisma.reviewNote.create({ data: { hotelId: member.hotelId, reviewId: id, authorId: member.id, body: text } })
      updated = await prisma.review.findUniqueOrThrow({ where: { id }, include })
      action = 'Review updated'; details = 'Internal note added'
    }
    if (action) {
      await writeAudit(prisma, { hotelId: member.hotelId, actorId: member.id, action, target: existing.reference, details, before, after: snapshot(updated) })
    }
    res.json({ review: reviewOut(updated) })
  })

  return router
}

export function createNotificationsRouter(ctx: AppContext): Router {
  const router = Router()

  router.get('/', async (req, res) => {
    const prisma = requirePrisma(ctx)
    const member = req.member as AuthMember
    const cutoff = await cutoffFor(prisma, member.hotelId)
    const base: Prisma.NotificationWhereInput = { hotelId: member.hotelId, userId: member.id }
    if (cutoff) base.AND = [{ OR: [{ reviewId: null }, { review: { createdAt: { lt: cutoff } } }] }]
    const [rows, unread] = await Promise.all([
      prisma.notification.findMany({ where: base, orderBy: { createdAt: 'desc' }, take: 50 }),
      prisma.notification.count({ where: { ...base, readAt: null } }),
    ])
    res.json({
      unread,
      items: rows.map(item => ({ id: item.id, at: item.createdAt.getTime(), kind: item.kind.toLowerCase().replace('_', '-'), title: item.title, body: item.body, email: Boolean(item.emailSentAt), read: Boolean(item.readAt), userId: item.userId, reviewId: item.reviewId ?? undefined })),
    })
  })

  router.patch('/:id/read', async (req, res) => {
    const prisma = requirePrisma(ctx)
    const member = req.member as AuthMember
    const id = z.string().uuid().parse(req.params.id)
    const result = await prisma.notification.updateMany({ where: { id, hotelId: member.hotelId, userId: member.id }, data: { readAt: new Date() } })
    if (!result.count) throw notFound('Notification not found.')
    res.json({ ok: true })
  })

  router.post('/read-all', async (req, res) => {
    const prisma = requirePrisma(ctx)
    const member = req.member as AuthMember
    await prisma.notification.updateMany({ where: { hotelId: member.hotelId, userId: member.id, readAt: null }, data: { readAt: new Date() } })
    res.json({ ok: true })
  })

  router.delete('/', async (req, res) => {
    const prisma = requirePrisma(ctx)
    const member = req.member as AuthMember
    const body = z.object({ ids: z.array(z.string().uuid()).max(100).optional(), all: z.boolean().optional() }).parse(req.body ?? {})
    if (body.all) {
      await prisma.notification.deleteMany({ where: { hotelId: member.hotelId, userId: member.id } })
    } else if (body.ids?.length) {
      await prisma.notification.deleteMany({ where: { hotelId: member.hotelId, userId: member.id, id: { in: body.ids } } })
    } else {
      await prisma.notification.deleteMany({ where: { hotelId: member.hotelId, userId: member.id, readAt: { not: null } } })
    }
    res.json({ ok: true })
  })

  return router
}

export const reviewPermissions = { can }
