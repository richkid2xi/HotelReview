import { Router } from 'express'
import { z } from 'zod'
import { Prisma } from '@prisma/client'
import type { AppContext } from '../lib/access.js'
import { assertZoneAccess, requirePrisma } from '../lib/access.js'
import { zoneIdsFor } from './helpers.js'
import { enqueueJob } from '../lib/jobs.js'
import { localSummary } from '../adapters/other.js'
import type { AiSummaryInput } from '../adapters/types.js'
import type { AuthMember } from '../middleware/auth.js'
import { forbidden } from '../lib/errors.js'
import { lockedSince } from '../lib/billing.js'

const querySchema = z.object({
  period: z.coerce.number().int().min(1).max(365).default(30),
  zoneId: z.string().uuid().optional(),
})

type Topic = { name: string; count: number }
function normalizeTopic(value: string): string {
  return value.trim().replace(/\s+/g, ' ').replace(/[.!?]+$/, '').slice(0, 60)
}
function rankTopics(values: string[], limit = 5): Topic[] {
  const map = new Map<string, { label: string; count: number }>()
  for (const raw of values) {
    const label = normalizeTopic(raw)
    if (label.length < 2) continue
    const key = label.toLowerCase()
    const entry = map.get(key) ?? { label, count: 0 }
    entry.count++
    map.set(key, entry)
  }
  return [...map.values()].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label)).slice(0, limit).map(entry => ({ name: entry.label, count: entry.count }))
}

export function createAnalyticsRouter(ctx: AppContext, deps: { requireAnalytics: import('express').RequestHandler }): Router {
  const router = Router()

  router.get('/', deps.requireAnalytics, async (req, res) => {
    const prisma = requirePrisma(ctx)
    const member = req.member as AuthMember
    const query = querySchema.parse(req.query)
    const zoneIds = query.zoneId ? [query.zoneId] : await zoneIdsFor(prisma, member)
    if (query.zoneId) {
      assertZoneAccess(member, query.zoneId)
      if (!(await prisma.zone.count({ where: { id: query.zoneId, hotelId: member.hotelId } }))) throw forbidden('This zone is outside your access.')
    }
    const now = Date.now()
    const subscription = await prisma.subscription.findUnique({ where: { hotelId: member.hotelId } })
    const cutoff = lockedSince(subscription, now)
    const cutoffDate = cutoff ?? new Date('9999-12-31T00:00:00.000Z')
    const zoneScope = [...zoneIds].sort().join(',') || 'none'
    const cacheKey = `analytics:${member.hotelId}:${zoneScope}:${query.period}:${cutoffDate.getTime()}`
    if (ctx.env.cacheTtlSeconds > 0) {
      const cached = await prisma.cacheEntry.findUnique({ where: { key: cacheKey } })
      if (cached && cached.expiresAt.getTime() > now) {
        res.json({ ...(cached.value as object), cached: true })
        return
      }
    }
    const from = new Date(now - query.period * 86_400_000)
    const prevFrom = new Date(now - 2 * query.period * 86_400_000)
    const baseWhere: Prisma.ReviewWhereInput = { hotelId: member.hotelId, zoneId: { in: zoneIds }, flagged: false, AND: [{ createdAt: { lt: cutoffDate } }] }
    const spots = await prisma.spot.findMany({ where: { hotelId: member.hotelId, zoneId: { in: zoneIds } }, select: { id: true, name: true, zoneId: true } })
    const spotIds = spots.map(spot => spot.id)
    const [hotel, current, previous, ratingRows, statusRows, zones, zoneRows, spotRows, scans, previousScans, resolvedAvg, prevResolvedAvg] = await Promise.all([
      prisma.hotel.findUniqueOrThrow({ where: { id: member.hotelId }, select: { name: true } }),
      prisma.review.aggregate({ where: { ...baseWhere, createdAt: { gte: from } }, _count: { _all: true }, _avg: { rating: true } }),
      prisma.review.aggregate({ where: { ...baseWhere, createdAt: { gte: prevFrom, lt: from } }, _count: { _all: true }, _avg: { rating: true } }),
      prisma.review.groupBy({ by: ['rating'], where: { ...baseWhere, createdAt: { gte: from } }, _count: { _all: true } }),
      prisma.review.groupBy({ by: ['status'], where: { ...baseWhere, createdAt: { gte: from } }, _count: { _all: true } }),
      prisma.zone.findMany({ where: { hotelId: member.hotelId, id: { in: zoneIds } }, select: { id: true, name: true } }),
      prisma.review.groupBy({ by: ['zoneId'], where: { ...baseWhere, createdAt: { gte: from } }, _count: { _all: true }, _avg: { rating: true } }),
      spotIds.length ? prisma.review.groupBy({ by: ['spotId'], where: { ...baseWhere, spotId: { in: spotIds }, createdAt: { gte: from } }, _count: { _all: true }, _avg: { rating: true } }) : Promise.resolve([]),
      spotIds.length ? prisma.spotScan.count({ where: { hotelId: member.hotelId, spotId: { in: spotIds }, createdAt: { gte: from } } }) : Promise.resolve(0),
      spotIds.length ? prisma.spotScan.count({ where: { hotelId: member.hotelId, spotId: { in: spotIds }, createdAt: { gte: prevFrom, lt: from } } }) : Promise.resolve(0),
      prisma.$queryRaw<{ hours: number | null }[]>`SELECT AVG(EXTRACT(EPOCH FROM ("resolvedAt" - "createdAt")) / 3600.0)::float AS hours FROM "Review" WHERE "hotelId" = ${member.hotelId}::uuid AND "zoneId" = ANY(${zoneIds}::uuid[]) AND "flagged" = false AND "createdAt" >= ${from} AND "createdAt" < ${cutoffDate}`,
      prisma.$queryRaw<{ hours: number | null }[]>`SELECT AVG(EXTRACT(EPOCH FROM ("resolvedAt" - "createdAt")) / 3600.0)::float AS hours FROM "Review" WHERE "hotelId" = ${member.hotelId}::uuid AND "zoneId" = ANY(${zoneIds}::uuid[]) AND "flagged" = false AND "createdAt" >= ${prevFrom} AND "createdAt" < ${from} AND "createdAt" < ${cutoffDate}`,
    ])
    const lowRatings = await prisma.review.count({ where: { ...baseWhere, createdAt: { gte: from }, rating: { lte: 3 } } })
    const openLowRatings = await prisma.review.count({ where: { ...baseWhere, createdAt: { gte: from }, rating: { lte: 3 }, status: { not: 'RESOLVED' } } })
    const lowByZone = await prisma.review.groupBy({ by: ['zoneId'], where: { ...baseWhere, createdAt: { gte: from }, rating: { lte: 3 } }, _count: { _all: true } })
    const [lowReviews, highReviews, trendRows] = await Promise.all([
      prisma.review.findMany({ where: { ...baseWhere, createdAt: { gte: from }, rating: { lte: 3 } }, select: { comment: true, answers: { select: { prompt: true, value: true } } }, take: 500 }),
      prisma.review.findMany({ where: { ...baseWhere, createdAt: { gte: from }, rating: { gte: 4 } }, select: { comment: true, answers: { select: { prompt: true, value: true } } }, take: 500 }),
      prisma.$queryRaw<{ day: Date; count: bigint; average: number | null }[]>`SELECT date_trunc('day', "createdAt") AS day, COUNT(*)::int AS count, AVG(rating)::float AS average FROM "Review" WHERE "hotelId" = ${member.hotelId}::uuid AND "zoneId" = ANY(${zoneIds}::uuid[]) AND "flagged" = false AND "createdAt" >= ${from} AND "createdAt" < ${cutoffDate} GROUP BY 1 ORDER BY 1`,
    ])
    const complaintValues = lowReviews.flatMap(review => {
      const topicAnswers = review.answers.filter(answer => /wrong|improve|went wrong/i.test(answer.prompt) && answer.value.trim() && answer.value.length < 120).map(answer => answer.value)
      return topicAnswers.length ? topicAnswers : review.comment ? [review.comment] : []
    })
    const praiseValues = highReviews.flatMap(review => {
      const topicAnswers = review.answers.filter(answer => /went well|what did you like|praise/i.test(answer.prompt) && answer.value.trim() && answer.value.length < 120).map(answer => answer.value)
      return topicAnswers.length ? topicAnswers : review.comment ? [review.comment] : []
    })
    const complaints = rankTopics(complaintValues)
    const praise = rankTopics(praiseValues)
    const zoneName = new Map(zones.map(zone => [zone.id, zone.name]))
    const lowMap = new Map(lowByZone.map(row => [row.zoneId, row._count._all]))
    const zoneTable = zoneRows.map(row => ({
      id: row.zoneId, name: zoneName.get(row.zoneId) ?? 'Zone', reviews: row._count._all, average: row._avg.rating, low: lowMap.get(row.zoneId) ?? 0,
    })).sort((a, b) => b.reviews - a.reviews)
    const spotNameMap = new Map(spots.map(spot => [spot.id, spot.name]))
    const spotTable = spotRows.map(row => ({
      id: row.spotId, name: spotNameMap.get(row.spotId) ?? 'Spot', zone: spots.find(spot => spot.id === row.spotId)?.zoneId ?? '', reviews: row._count._all, average: row._avg.rating,
    }))
    const count = current._count._all
    const average = current._avg.rating
    const previousCount = previous._count._all
    const previousAverage = previous._avg.rating
    const statusCounts: Record<string, number> = { NEW: 0, READ: 0, RESOLVED: 0 }
    for (const row of statusRows) statusCounts[row.status] = row._count._all
    const ratingCounts: Record<string, number> = { '1': 0, '2': 0, '3': 0, '4': 0, '5': 0 }
    for (const row of ratingRows) ratingCounts[String(row.rating)] = row._count._all
    const aiInput: AiSummaryInput = {
      hotelName: hotel.name, periodDays: query.period, totalReviews: count, averageRating: average, lowRatings, openLowRatings,
      complaints, praise, zones: zoneTable.map(zone => ({ name: zone.name, reviews: zone.reviews, average: zone.average, low: zone.low })),
    }
    const aiCacheKey = `ai-summary:${member.hotelId}:${zoneScope}:${query.period}:${cutoffDate.getTime()}:${new Date(now).toISOString().slice(0, 10)}`
    const aiCached = await prisma.cacheEntry.findUnique({ where: { key: aiCacheKey } })
    const aiValue = aiCached && aiCached.expiresAt.getTime() > now ? aiCached.value as { text: string; source: 'ai' | 'local'; generatedAt: string } : null
    const fallbackText = localSummary(aiInput)
    const pendingJobs = await prisma.job.findMany({ where: { kind: 'AI_SUMMARY', status: { in: ['PENDING', 'RUNNING'] } }, select: { payload: true } })
    let pending = pendingJobs.some(job => (job.payload as { key?: string } | null)?.key === aiCacheKey)
    if (!pending && !aiValue) {
      await enqueueJob(prisma, 'AI_SUMMARY', { key: aiCacheKey, input: aiInput })
      pending = true
    }
    const result = {
      periodDays: query.period,
      totalReviews: count, previousTotalReviews: previousCount, averageRating: average, previousAverageRating: previousAverage,
      changePercent: previousCount > 0 ? Math.round(((count - previousCount) / previousCount) * 100) : null,
      ratingCounts, statusCounts, lowRatings, openLowRatings,
      scans, previousScans, scanToReviewRate: scans > 0 ? Math.round((count / scans) * 1000) / 10 : null,
      averageResolutionHours: resolvedAvg[0]?.hours ?? null, previousAverageResolutionHours: prevResolvedAvg[0]?.hours ?? null,
      zones: zoneTable, spots: spotTable,
      complaints, praise,
      trend: trendRows.map(row => ({ day: row.day.toISOString().slice(0, 10), count: Number(row.count), average: row.average })),
      aiSummary: aiValue ?? { text: fallbackText, source: 'local' as const, generatedAt: new Date(now).toISOString() },
      aiSummaryPending: Boolean(pending),
      cached: false,
      generatedAt: new Date(now).toISOString(),
    }
    if (ctx.env.cacheTtlSeconds > 0) {
      const expiresAt = new Date(now + ctx.env.cacheTtlSeconds * 1000)
      await prisma.cacheEntry.upsert({ where: { key: cacheKey }, create: { key: cacheKey, value: result as unknown as Prisma.InputJsonValue, expiresAt }, update: { value: result as unknown as Prisma.InputJsonValue, expiresAt } })
    }
    res.json(result)
  })

  return router
}
