import { Router } from 'express'
import type { AppContext } from '../lib/access.js'
import { requirePrisma } from '../lib/access.js'
import { billingInfo, lockedSince } from '../lib/billing.js'
import { can } from '../middleware/permissions.js'
import { builtinTemplates } from '../lib/templates.js'
import { auditOut, memberOut, parseQuestions, randomToken, reviewOut, zoneOut } from './helpers.js'
import type { AuthMember } from '../middleware/auth.js'
import type { Forms, Template } from '../shared-frontend.js'

export function createWorkspaceRouter(ctx: AppContext): Router {
  const router = Router()

  router.get('/', async (req, res) => {
    const prisma = requirePrisma(ctx)
    const member = req.member as AuthMember
    const now = Date.now()
    const isOwner = member.role === 'OWNER'
    const canTeam = can(member.role, 'team')
    const canQuestions = can(member.role, 'questions')
    const canBilling = can(member.role, 'billing')
    const canAudit = can(member.role, 'audit')
    // Keep the scoped filters inline so every read runs in one parallel round trip.
    const zoneScope = isOwner ? {} : { id: { in: member.zoneIds } }
    const zoneIdScope = isOwner ? {} : { zoneId: { in: member.zoneIds } }
    const subscription = await prisma.subscription.findUnique({ where: { hotelId: member.hotelId } })
    const cutoff = lockedSince(subscription, now)
    const reviewVisibility = cutoff ? { flagged: false, AND: [{ createdAt: { lt: cutoff } }] } : { flagged: false }

    const [hotel, user, zones, spots, formsRows, customTemplates, membersRows, notifications, reviews, audits, scanRows, invoices, lockedRows] = await Promise.all([
      prisma.hotel.findUniqueOrThrow({ where: { id: member.hotelId } }),
      prisma.user.findUniqueOrThrow({ where: { id: member.id }, include: { zones: { select: { zoneId: true } } } }),
      prisma.zone.findMany({ where: { hotelId: member.hotelId, ...zoneScope }, orderBy: [{ position: 'asc' }, { createdAt: 'asc' }] }),
      prisma.spot.findMany({ where: { hotelId: member.hotelId, ...zoneIdScope }, orderBy: [{ createdAt: 'asc' }, { name: 'asc' }] }),
      canQuestions
        ? prisma.form.findMany({
            where: { hotelId: member.hotelId },
            include: { versions: { orderBy: { version: 'desc' }, take: 1 } },
            orderBy: { createdAt: 'asc' },
          })
        : Promise.resolve([]),
      prisma.template.findMany({ where: { hotelId: member.hotelId }, orderBy: { createdAt: 'asc' } }),
      prisma.user.findMany({ where: { hotelId: member.hotelId }, include: { zones: { select: { zoneId: true } } }, orderBy: { createdAt: 'asc' } }),
      prisma.notification.findMany({
        where: {
          hotelId: member.hotelId, userId: member.id,
          ...(cutoff ? { AND: [{ OR: [{ reviewId: null }, { review: { createdAt: { lt: cutoff } } }] }] } : {}),
        },
        orderBy: { createdAt: 'desc' }, take: 50,
      }),
      prisma.review.findMany({
        where: { hotelId: member.hotelId, ...zoneIdScope, ...reviewVisibility },
        include: { answers: true, notes: { include: { author: { select: { name: true } } } } },
        orderBy: { createdAt: 'desc' }, take: 500,
      }),
      canAudit
        ? prisma.auditLog.findMany({
          where: {
            hotelId: member.hotelId,
            ...(cutoff ? { NOT: { action: 'Review received', createdAt: { gte: cutoff } } } : {}),
          },
          include: { actor: { select: { name: true } } }, orderBy: { createdAt: 'desc' }, take: 200,
        })
        : Promise.resolve([]),
      prisma.spotScan.findMany({
        where: { hotelId: member.hotelId, createdAt: { gte: new Date(now - 60 * 86_400_000) }, ...(isOwner ? {} : { spot: { zoneId: { in: member.zoneIds } } }) },
        select: { spotId: true, createdAt: true }, orderBy: { createdAt: 'desc' }, take: 5000,
      }),
      canBilling ? prisma.invoice.findMany({ where: { hotelId: member.hotelId }, orderBy: { createdAt: 'desc' }, take: 50 }) : Promise.resolve([]),
      cutoff
        ? prisma.review.findMany({ where: { hotelId: member.hotelId, ...zoneIdScope, flagged: false, createdAt: { gte: cutoff } }, select: { zoneId: true, createdAt: true }, take: 20_000 })
        : Promise.resolve([]),
    ])

    // Replace legacy id-style tokens once, without blocking the response.
    await Promise.all(spots.filter(spot => /^[0-9a-f]{8,}-/i.test(spot.publicToken)).map(async spot => {
      let token = randomToken(18)
      while (await prisma.spot.findUnique({ where: { publicToken: token }, select: { id: true } })) token = randomToken(18)
      await prisma.spot.update({ where: { id: spot.id }, data: { publicToken: token } })
      spot.publicToken = token
    }))

    const spotIds = spots.map(spot => spot.id)
    const names = new Map(membersRows.map(item => [item.id, item.name]))
    const scansBySpot = new Map<string, number[]>()
    for (const scan of scanRows) {
      if (!spotIds.includes(scan.spotId)) continue
      const list = scansBySpot.get(scan.spotId) ?? []
      list.push(scan.createdAt.getTime())
      scansBySpot.set(scan.spotId, list)
    }

    const forms: Record<string, unknown> = {}
    if (canQuestions) {
      const accessibleForms = formsRows.filter(row =>
        isOwner || row.scope === 'HOTEL' || (row.zoneId ? zones.some(zone => zone.id === row.zoneId) : row.spotId ? spotIds.includes(row.spotId) : false),
      )
      for (const row of accessibleForms) {
        const latest = row.versions[0]
        forms[row.scopeKey] = {
          draft: { questions: parseQuestions(row.draftQuestions) },
          published: latest ? { version: latest.version, questions: parseQuestions(latest.questions), publishedAt: latest.publishedAt.getTime(), publishedBy: latest.publishedBy ? names.get(latest.publishedBy) ?? 'Team' : undefined } : undefined,
        }
      }
    }

    const templates: Template[] = [
      ...builtinTemplates(),
      ...customTemplates.map(row => ({ id: row.id, name: row.name, questions: parseQuestions(row.questions), builtin: false })),
    ]

    const members = canTeam ? membersRows.map(memberOut) : membersRows.filter(item => item.status === 'ACTIVE').map(item => ({
      id: item.id, name: item.name, email: '', role: memberOut(item).role, zones: item.zones.map(zone => zone.zoneId), status: memberOut(item).status, assignee: item.name.split(/\s+/)[0] ?? item.name, firstLogin: item.firstLogin, activity: [],
    }))

    const billing = canBilling && subscription ? {
      plan: subscription.plan === 'STARTER' ? 'Starter' : subscription.plan === 'PRO' ? 'Pro' : 'Growth',
      method: 'Paystack' as const,
      cycle: subscription.cycle === 'YEARLY' ? 'Yearly' as const : 'Monthly' as const,
      trialEnds: subscription.trialEndsAt?.getTime(), paidUntil: subscription.paidUntil?.getTime(),
      manualLock: Boolean(subscription.lockedAt || subscription.suspendedAt), custom: false,
    } : null

    const billingState = subscription ? billingInfo(subscription, now) : null
    const spotCount = spots.length

    function buildLockedSummary(rows: { zoneId: string; createdAt: Date }[], zoneList: { id: string; name: string }[], since: number) {
      const zoneCount = new Map<string, number>()
      const dateCount = new Map<string, number>()
      for (const row of rows) {
        zoneCount.set(row.zoneId, (zoneCount.get(row.zoneId) ?? 0) + 1)
        const day = row.createdAt.toISOString().slice(0, 10)
        dateCount.set(day, (dateCount.get(day) ?? 0) + 1)
      }
      const zoneNames = new Map(zoneList.map(zone => [zone.id, zone.name]))
      return {
        locked: true, total: rows.length, since,
        byZone: [...zoneCount.entries()].map(([zoneId, count]) => ({ zoneId, zoneName: zoneNames.get(zoneId) ?? 'Zone', count })).sort((a, b) => b.count - a.count),
        byDate: [...dateCount.entries()].map(([date, count]) => ({ date, count })).sort((a, b) => (a.date < b.date ? 1 : -1)),
      }
    }

    res.json({
      member: memberOut(user),
      preferences: {
        hotel: hotel.name, address: hotel.address ?? '', contactEmail: hotel.contactEmail ?? '', phone: hotel.phone ?? '',
        logo: hotel.logoUrl ?? '', lowAlerts: hotel.lowAlerts, summary: hotel.summary, name: user.name, email: user.email,
        city: hotel.city ?? '', type: undefined as string | undefined,
      },
      zones: zones.map(zoneOut),
      spots: spots.map(spot => ({ id: spot.id, zone: spot.zoneId, name: spot.name, scans: spot.scans, active: spot.active, publicToken: spot.publicToken, scanTimes: scansBySpot.get(spot.id) ?? [] })),
      forms: forms as Forms,
      templates,
      members,
      notifications: notifications.map(item => ({
        id: item.id, at: item.createdAt.getTime(), kind: item.kind === 'ANNOUNCEMENT' ? 'announcement' as const : 'low-rating' as const, title: item.title, body: item.body,
        email: Boolean(item.emailSentAt), read: Boolean(item.readAt), userId: item.userId, reviewId: item.reviewId ?? undefined,
      })),
      reviews: reviews.map(review => reviewOut(review, now)),
      lockedSummary: cutoff ? buildLockedSummary(lockedRows, zones, cutoff.getTime()) : { locked: false, total: 0, since: null, byZone: [], byDate: [] },
      billing,
      billingView: billingState ? { stage: billingState.stage, locked: billingState.locked, readOnly: billingState.locked } : null,
      invoices: canBilling ? invoices.map(invoice => ({
        id: invoice.id, number: invoice.number, amountMinor: invoice.amountMinor, amount: invoice.amountMinor / 100, currency: invoice.currency,
        status: invoice.status, method: invoice.method, reference: invoice.reference ?? invoice.paystackReference ?? undefined,
        date: invoice.paidAt ? invoice.paidAt.getTime() : invoice.createdAt.getTime(), periodStart: invoice.periodStart?.getTime(), periodEnd: invoice.periodEnd?.getTime(),
      })) : [],
      audit: audits.map(row => auditOut(row)),
      setup: [] as string[],
      limits: { spotLimit: subscription ? (billingState?.activeTrial ? 50 : subscription.plan === 'PRO' ? 150 : subscription.plan === 'STARTER' ? 15 : 50) : 50, spotCount },
      serverNow: now,
    })
  })

  return router
}
