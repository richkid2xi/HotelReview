import { Router } from 'express'
import type { RequestHandler } from 'express'
import { z } from 'zod'
import type { AppContext } from '../lib/access.js'
import { assertWritable, assertZoneAccess, requirePrisma } from '../lib/access.js'
import { conflict, forbidden, notFound } from '../lib/errors.js'
import { can } from '../middleware/permissions.js'
import { spotLimitFor } from '../lib/billing.js'
import { randomToken } from './helpers.js'
import type { AuthMember } from '../middleware/auth.js'

const zoneName = z.string().trim().min(1, 'Enter a zone name.').max(40, 'Zone names can have at most 40 characters.')
const spotName = z.string().trim().min(1, 'Enter a spot name.').max(80, 'Spot names can have at most 80 characters.')
const uuid = z.string().uuid()

export function createSpotsRouter(ctx: AppContext, deps: { requirePermission: (permission: 'spots' | 'questions') => RequestHandler }): Router {
  const router = Router()

  // ---------- Zones ----------
  router.get('/zones', async (req, res) => {
    const prisma = requirePrisma(ctx)
    const member = req.member as AuthMember
    const zones = await prisma.zone.findMany({
      where: { hotelId: member.hotelId, ...(member.role === 'OWNER' ? {} : { id: { in: member.zoneIds } }) },
      orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
    })
    res.json({ items: zones.map(zone => ({ id: zone.id, name: zone.name })) })
  })

  router.post('/zones', deps.requirePermission('questions'), async (req, res) => {
    const prisma = requirePrisma(ctx)
    const member = req.member as AuthMember
    const body = z.object({ name: zoneName }).parse(req.body)
    await assertWritable(prisma, member.hotelId)
    const existing = await prisma.zone.findFirst({ where: { hotelId: member.hotelId, name: { equals: body.name, mode: 'insensitive' } } })
    if (existing) throw conflict('A zone with this name already exists.', 'ZONE_EXISTS')
    const count = await prisma.zone.count({ where: { hotelId: member.hotelId } })
    const zone = await prisma.$transaction(async tx => {
      const created = await tx.zone.create({ data: { hotelId: member.hotelId, name: body.name, position: count } })
      if (member.role === 'MANAGER') await tx.userZone.create({ data: { hotelId: member.hotelId, userId: member.id, zoneId: created.id } })
      await tx.auditLog.create({ data: { hotelId: member.hotelId, actorId: member.id, action: 'Zone created', target: created.name, details: 'New zone added to the hotel.' } })
      return created
    })
    res.status(201).json({ zone: { id: zone.id, name: zone.name } })
  })

  router.patch('/zones/:id', deps.requirePermission('questions'), async (req, res) => {
    const prisma = requirePrisma(ctx)
    const member = req.member as AuthMember
    const id = uuid.parse(req.params.id)
    const body = z.object({ name: zoneName }).parse(req.body)
    const zone = await prisma.zone.findFirst({ where: { id, hotelId: member.hotelId } })
    if (!zone) throw notFound('Zone not found.')
    assertZoneAccess(member, zone.id)
    await assertWritable(prisma, member.hotelId)
    const duplicate = await prisma.zone.findFirst({ where: { hotelId: member.hotelId, id: { not: id }, name: { equals: body.name, mode: 'insensitive' } } })
    if (duplicate) throw conflict('A zone with this name already exists.', 'ZONE_EXISTS')
    const updated = await prisma.$transaction(async tx => {
      const next = await tx.zone.update({ where: { id }, data: { name: body.name } })
      await tx.auditLog.create({ data: { hotelId: member.hotelId, actorId: member.id, action: 'Zone updated', target: next.name, details: `Zone renamed from ${zone.name} to ${next.name}`, before: zone.name, after: next.name } })
      return next
    })
    res.json({ zone: { id: updated.id, name: updated.name } })
  })

  // ---------- Spots ----------
  router.get('/spots', async (req, res) => {
    const prisma = requirePrisma(ctx)
    const member = req.member as AuthMember
    const query = z.object({ zoneId: uuid.optional() }).parse(req.query)
    if (query.zoneId) assertZoneAccess(member, query.zoneId)
    const spots = await prisma.spot.findMany({
      where: { hotelId: member.hotelId, ...(query.zoneId ? { zoneId: query.zoneId } : member.role === 'OWNER' ? {} : { zoneId: { in: member.zoneIds } }) },
      orderBy: [{ createdAt: 'asc' }, { name: 'asc' }],
    })
    for (const spot of spots) {
      if (/^[0-9a-f]{8}-/i.test(spot.publicToken)) {
        let token = randomToken(18)
        while (await prisma.spot.findUnique({ where: { publicToken: token } })) token = randomToken(18)
        await prisma.spot.update({ where: { id: spot.id }, data: { publicToken: token } })
        spot.publicToken = token
      }
    }
    res.json({ items: spots.map(spot => ({ id: spot.id, zone: spot.zoneId, name: spot.name, scans: spot.scans, active: spot.active, publicToken: spot.publicToken, scanTimes: [] })) })
  })

  router.post('/spots', deps.requirePermission('spots'), async (req, res) => {
    const prisma = requirePrisma(ctx)
    const member = req.member as AuthMember
    const body = z.object({ spots: z.array(z.object({ zoneId: uuid, name: spotName })).min(1, 'Add at least one spot.').max(200) }).parse(req.body)
    await assertWritable(prisma, member.hotelId)
    const uniqueKeys = new Set<string>()
    for (const item of body.spots) {
      assertZoneAccess(member, item.zoneId)
      const key = `${item.zoneId}:${item.name.toLowerCase()}`
      if (uniqueKeys.has(key)) throw conflict(`"${item.name}" is listed twice for the same zone.`, 'SPOT_EXISTS')
      uniqueKeys.add(key)
    }
    const zoneIds = [...new Set(body.spots.map(item => item.zoneId))]
    const zones = await prisma.zone.findMany({ where: { hotelId: member.hotelId, id: { in: zoneIds } } })
    if (zones.length !== zoneIds.length) throw notFound('One of the selected zones was not found.')
    const [subscription, spotCount, existingSpots] = await Promise.all([
      prisma.subscription.findUnique({ where: { hotelId: member.hotelId } }),
      prisma.spot.count({ where: { hotelId: member.hotelId } }),
      prisma.spot.findMany({ where: { hotelId: member.hotelId, zoneId: { in: zoneIds } }, select: { id: true, zoneId: true, name: true } }),
    ])
    const limit = spotLimitFor(subscription)
    if (spotCount + body.spots.length > limit) {
      throw conflict(`Your plan allows ${limit} spots. You have ${spotCount} now. Upgrade your plan to add more spots.`, 'PLAN_LIMIT')
    }
    const existingNames = new Set(existingSpots.map(spot => `${spot.zoneId}:${spot.name.toLowerCase()}`))
    for (const item of body.spots) {
      if (existingNames.has(`${item.zoneId}:${item.name.toLowerCase()}`)) {
        const zone = zones.find(entry => entry.id === item.zoneId)
        throw conflict(`A spot named "${item.name}" already exists in ${zone?.name ?? 'this zone'}.`, 'SPOT_EXISTS')
      }
    }
    const zoneNameById = new Map(zones.map(zone => [zone.id, zone.name]))
    const created = await prisma.$transaction(async tx => {
      const list = []
      for (const item of body.spots) {
        let publicToken = randomToken(18)
        while (await tx.spot.findUnique({ where: { publicToken } })) publicToken = randomToken(5)
        const spot = await tx.spot.create({ data: { hotelId: member.hotelId, zoneId: item.zoneId, name: item.name, publicToken, active: true } })
        await tx.auditLog.create({ data: { hotelId: member.hotelId, actorId: member.id, action: 'Spot created', target: item.name, details: `Added to ${zoneNameById.get(item.zoneId)}.`, before: 'Not present', after: `Active in ${zoneNameById.get(item.zoneId)}` } })
        await tx.auditLog.create({ data: { hotelId: member.hotelId, actorId: member.id, action: 'QR created', target: item.name, details: 'Guest link created.' } })
        list.push(spot)
      }
      return list
    })
    res.status(201).json({ spots: created.map(spot => ({ id: spot.id, zone: spot.zoneId, name: spot.name, scans: spot.scans, active: spot.active, publicToken: spot.publicToken, scanTimes: [] })) })
  })

  router.patch('/spots/:id', deps.requirePermission('spots'), async (req, res) => {
    const prisma = requirePrisma(ctx)
    const member = req.member as AuthMember
    const id = uuid.parse(req.params.id)
    const body = z.object({ name: spotName.optional(), active: z.boolean().optional(), zoneId: uuid.optional() }).parse(req.body)
    const spot = await prisma.spot.findFirst({ where: { id, hotelId: member.hotelId } })
    if (!spot) throw notFound('Spot not found.')
    assertZoneAccess(member, spot.zoneId)
    const targetZoneId = body.zoneId ?? spot.zoneId
    if (body.zoneId && body.zoneId !== spot.zoneId) {
      assertZoneAccess(member, body.zoneId)
      const zone = await prisma.zone.findFirst({ where: { id: body.zoneId, hotelId: member.hotelId } })
      if (!zone) throw notFound('Zone not found.')
    }
    await assertWritable(prisma, member.hotelId)
    const targetName = body.name ?? spot.name
    const duplicate = await prisma.spot.findFirst({ where: { hotelId: member.hotelId, zoneId: targetZoneId, id: { not: id }, name: { equals: targetName, mode: 'insensitive' } } })
    if (duplicate) throw conflict(`A spot named "${targetName}" already exists in this zone.`, 'SPOT_EXISTS')
    const zoneNames = await prisma.zone.findMany({ where: { hotelId: member.hotelId, id: { in: [spot.zoneId, targetZoneId] } }, select: { id: true, name: true } })
    const nameOf = (zoneId: string) => zoneNames.find(zone => zone.id === zoneId)?.name ?? 'zone'
    const event = body.active !== undefined && body.active !== spot.active ? (body.active ? 'QR activated' : 'QR deactivated') : 'Spot updated'
    const updated = await prisma.$transaction(async tx => {
      const next = await tx.spot.update({ where: { id }, data: { name: targetName, active: body.active ?? spot.active, zoneId: targetZoneId } })
      const details = event === 'Spot updated' ? `Spot details saved in ${nameOf(targetZoneId)}.` : `${nameOf(spot.zoneId)} guest link ${body.active ? 'enabled' : 'disabled'}.`
      await tx.auditLog.create({
        data: {
          hotelId: member.hotelId, actorId: member.id, action: event, target: next.name, details,
          before: `${spot.name} · ${spot.active ? 'Active' : 'Inactive'} · ${nameOf(spot.zoneId)}`,
          after: `${next.name} · ${next.active ? 'Active' : 'Inactive'} · ${nameOf(targetZoneId)}`,
        },
      })
      return next
    })
    res.json({ spot: { id: updated.id, zone: updated.zoneId, name: updated.name, scans: updated.scans, active: updated.active, publicToken: updated.publicToken, scanTimes: [] } })
  })

  return router
}

export const spotHelpers = { can, forbidden }
