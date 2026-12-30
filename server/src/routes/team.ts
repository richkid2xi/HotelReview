import { Router } from 'express'
import type { RequestHandler } from 'express'
import { z } from 'zod'
import type { PrismaClient } from '@prisma/client'
import type { AppContext } from '../lib/access.js'
import { assertWritable, requirePrisma } from '../lib/access.js'
import { badRequest, conflict, forbidden, notFound } from '../lib/errors.js'
import { enqueueJob } from '../lib/jobs.js'
import { teamInviteEmail, tempPasswordResetEmail } from '../lib/email-templates.js'
import type { AuthMember } from '../middleware/auth.js'
import { memberOut, randomToken } from './helpers.js'
import { hashPassword as _unused } from '../adapters/auth-fake.js'

void _unused

const uuid = z.string().uuid()
const emailSchema = z.string().trim().toLowerCase().email('Enter a valid work email.').max(254)
const roleSchema = z.enum(['Owner', 'Manager', 'Staff'])
const statusSchema = z.enum(['Active', 'Invited', 'Deactivated', 'Archived'])
const passwordSchema = z.string().min(12, 'Use at least 12 characters.').max(200)

async function loadVisibleMembers(prisma: PrismaClient, member: AuthMember) {
  const all = await prisma.user.findMany({ where: { hotelId: member.hotelId }, include: { zones: { select: { zoneId: true } } }, orderBy: { createdAt: 'asc' } })
  if (member.role === 'OWNER') return all
  return all.filter(user => user.id === member.id || (user.role !== 'OWNER' && user.zones.every(zone => member.zoneIds.includes(zone.zoneId))))
}

async function attachActivity(prisma: PrismaClient, hotelId: string, users: { id: string; name: string; firstLogin: boolean; status: string }[]) {
  if (!users.length) return new Map<string, { at: string; label: string; actor: string }[]>()
  const names = users.map(user => user.name)
  const logs = await prisma.auditLog.findMany({
    where: { hotelId, target: { in: names } },
    include: { actor: { select: { name: true } } }, orderBy: { createdAt: 'desc' }, take: 200,
  })
  const map = new Map<string, { at: string; label: string; actor: string }[]>()
  for (const log of logs) {
    if (!names.includes(log.target)) continue
    const list = map.get(log.target) ?? []
    if (list.length < 12) list.push({ at: log.createdAt.toISOString(), label: `${log.action}${log.details ? ` · ${log.details}` : ''}`, actor: log.actor?.name ?? 'System' })
    map.set(log.target, list)
  }
  return map
}

function memberWithActivity(user: Parameters<typeof memberOut>[0], activity?: { at: string; label: string; actor: string }[]) {
  return { ...memberOut(user), activity: activity ?? [] }
}

export function createTeamRouter(ctx: AppContext, deps: { requireTeam: RequestHandler; authLimiter: RequestHandler }): Router {
  const router = Router()

  router.get('/', deps.requireTeam, async (req, res) => {
    const prisma = requirePrisma(ctx)
    const member = req.member as AuthMember
    const visible = await loadVisibleMembers(prisma, member)
    const activity = await attachActivity(prisma, member.hotelId, visible)
    res.json({ items: visible.map(user => memberWithActivity(user, activity.get(user.name))) })
  })

  router.post('/', deps.requireTeam, async (req, res) => {
    const prisma = requirePrisma(ctx)
    const actor = req.member as AuthMember
    const body = z.object({
      name: z.string().trim().min(2, 'Enter a member name.').max(120),
      email: emailSchema,
      phone: z.string().trim().max(40).optional(),
      role: roleSchema,
      zones: z.array(uuid).max(200).default([]),
      password: passwordSchema.optional(),
    }).parse(req.body)
    await assertWritable(prisma, actor.hotelId)
    const roleDb = body.role.toUpperCase() as 'OWNER' | 'MANAGER' | 'STAFF'
    if (actor.role === 'MANAGER') {
      if (roleDb !== 'STAFF') throw forbidden('Managers can only add Staff members.', 'ROLE_NOT_ALLOWED')
    }
    if (roleDb === 'OWNER' && actor.role !== 'OWNER') throw forbidden('Only an owner can add an owner.', 'ROLE_NOT_ALLOWED')
    const zoneIds = roleDb === 'OWNER' ? [] : [...new Set(body.zones)]
    if (roleDb !== 'OWNER' && !zoneIds.length) throw badRequest('Select at least one zone.', 'ZONES_REQUIRED')
    for (const zoneId of zoneIds) {
      if (actor.role !== 'OWNER' && !actor.zoneIds.includes(zoneId)) throw forbidden('You cannot grant a zone outside your access.', 'ZONE_NOT_ALLOWED')
    }
    if (zoneIds.length) {
      const found = await prisma.zone.count({ where: { hotelId: actor.hotelId, id: { in: zoneIds } } })
      if (found !== zoneIds.length) throw badRequest('One of the selected zones was not found.', 'ZONE_NOT_FOUND')
    }
    const duplicate = await prisma.user.findFirst({ where: { hotelId: actor.hotelId, email: body.email } })
    if (duplicate) throw conflict('A member already uses this email.', 'EMAIL_IN_USE')
    const temporaryPassword = body.password ?? `${randomToken(14)}Aa1!`
    const created = await ctx.adapters.auth.createUser({ email: body.email, name: body.name, password: temporaryPassword })
    const hotel = await prisma.hotel.findUniqueOrThrow({ where: { id: actor.hotelId }, select: { name: true } })
    try {
      const user = await prisma.$transaction(async tx => {
        const row = await tx.user.create({
          data: { hotelId: actor.hotelId, authUserId: created.authUserId, name: body.name, email: body.email, phone: body.phone, role: roleDb, status: 'INVITED', firstLogin: true },
          include: { zones: { select: { zoneId: true } } },
        })
        if (zoneIds.length) await tx.userZone.createMany({ data: zoneIds.map(zoneId => ({ hotelId: actor.hotelId, userId: row.id, zoneId })) })
        await tx.auditLog.create({ data: { hotelId: actor.hotelId, actorId: actor.id, action: 'Team', target: row.name, details: `${body.role} account created (Invited).` } })
        await tx.auditLog.create({ data: { hotelId: actor.hotelId, actorId: actor.id, action: 'Access', target: row.name, details: `${body.role} access granted for ${zoneIds.length} ${zoneIds.length === 1 ? 'zone' : 'zones'}.`, after: `${body.role} · ${zoneIds.length} zones` } })
        const inviteEmail = teamInviteEmail({ name: body.name, hotelName: hotel.name, role: body.role, email: body.email, temporaryPassword, appUrl: ctx.env.appUrl, inviterName: actor.name })
        await enqueueJob(tx, 'SEND_EMAIL', {
          to: body.email, subject: inviteEmail.subject, body: inviteEmail.text, html: inviteEmail.html,
          kind: 'invite', hotelId: actor.hotelId,
        })
        return tx.user.findUniqueOrThrow({ where: { id: row.id }, include: { zones: { select: { zoneId: true } } } })
      })
      res.status(201).json({ member: memberWithActivity(user), temporaryPassword })
    } catch (error) {
      if (created.authUserId) await ctx.adapters.auth.ban(created.authUserId).catch(() => undefined)
      throw error
    }
  })

  router.patch('/:id', deps.requireTeam, async (req, res) => {
    const prisma = requirePrisma(ctx)
    const actor = req.member as AuthMember
    const id = uuid.parse(req.params.id)
    const body = z.object({
      name: z.string().trim().min(2).max(120).optional(),
      phone: z.string().trim().max(40).optional(),
      role: roleSchema.optional(),
      zones: z.array(uuid).max(200).optional(),
      status: statusSchema.optional(),
      password: passwordSchema.optional(),
    }).parse(req.body)
    const target = await prisma.user.findFirst({ where: { id, hotelId: actor.hotelId }, include: { zones: { select: { zoneId: true } } } })
    if (!target) throw notFound('Member not found.')
    await assertWritable(prisma, actor.hotelId)
    if (actor.role !== 'OWNER' && target.zones.some(zone => !actor.zoneIds.includes(zone.zoneId))) throw forbidden('This member is outside your access.', 'MEMBER_OUTSIDE_ACCESS')
    const isSelf = target.id === actor.id
    const changingRoleOrZones = (body.role !== undefined && body.role.toUpperCase() !== target.role) || body.zones !== undefined || body.status !== undefined || body.password !== undefined
    if (isSelf && changingRoleOrZones) throw forbidden('You cannot change your own role, zones, status or password here.', 'SELF_EDIT')
    if (actor.role !== 'OWNER') {
      if (target.role === 'OWNER') throw forbidden('Managers cannot edit an owner.', 'OWNER_PROTECTED')
      if (body.role !== undefined && body.role.toUpperCase() !== 'STAFF') throw forbidden('Managers can only manage Staff members.', 'ROLE_NOT_ALLOWED')
      if (body.zones?.some(zoneId => !actor.zoneIds.includes(zoneId))) throw forbidden('You cannot grant a zone outside your access.', 'ZONE_NOT_ALLOWED')
    }
    const nextRole = body.role ? body.role.toUpperCase() as 'OWNER' | 'MANAGER' | 'STAFF' : target.role
    if (target.role === 'OWNER' && (nextRole !== 'OWNER' || body.status !== undefined || body.password !== undefined)) throw forbidden('The owner account cannot be demoted, deactivated, archived or reset here.', 'OWNER_PROTECTED')
    if (nextRole === 'OWNER' && actor.role !== 'OWNER') throw forbidden('Only an owner can grant owner access.', 'ROLE_NOT_ALLOWED')
    let nextZones = body.zones !== undefined ? [...new Set(body.zones)] : target.zones.map(zone => zone.zoneId)
    if (nextRole === 'OWNER') nextZones = []
    else if (body.zones !== undefined && !nextZones.length) throw badRequest('Select at least one zone.', 'ZONES_REQUIRED')
    if (nextZones.length) {
      const found = await prisma.zone.count({ where: { hotelId: actor.hotelId, id: { in: nextZones } } })
      if (found !== nextZones.length) throw badRequest('One of the selected zones was not found.', 'ZONE_NOT_FOUND')
    }
    if ((body.status as string) === 'INVITED') throw badRequest('Use a temporary password to invite a member.', 'INVALID_STATUS')
    if (target.status === 'INVITED' && (body.status as string) === 'ACTIVE' && !body.password) {
      // Allowing direct activation would skip the temporary-password change. Block it.
      throw badRequest('An invited member becomes Active after changing their temporary password.', 'PASSWORD_CHANGE_REQUIRED')
    }
    const hotel = await prisma.hotel.findUniqueOrThrow({ where: { id: actor.hotelId }, select: { name: true } })
    let temporaryPassword: string | undefined
    if (body.password) {
      temporaryPassword = body.password
      if (!target.authUserId) throw badRequest('This member has no sign-in identity.', 'NO_AUTH_IDENTITY')
      await ctx.adapters.auth.setPassword(target.authUserId, body.password)
      if (target.status === 'DEACTIVATED' || target.status === 'ARCHIVED') await ctx.adapters.auth.unban(target.authUserId)
    }
    const nextStatus = body.password ? 'INVITED' : body.status ? body.status.toUpperCase() as 'ACTIVE' | 'DEACTIVATED' | 'ARCHIVED' : target.status
    if (body.status && !body.password && target.authUserId) {
      if (nextStatus === 'DEACTIVATED' || nextStatus === 'ARCHIVED') await ctx.adapters.auth.ban(target.authUserId)
      if (nextStatus === 'ACTIVE') await ctx.adapters.auth.unban(target.authUserId)
    }
    const beforeText = `${target.role} · ${target.zones.map(zone => zone.zoneId).join(',') || 'No zones'} · ${target.status}`
    const updated = await prisma.$transaction(async tx => {
      const row = await tx.user.update({
        where: { id: target.id },
        data: {
          name: body.name ?? target.name, phone: body.phone !== undefined ? body.phone : target.phone, role: nextRole, status: nextStatus,
          firstLogin: body.password ? true : target.firstLogin,
          restoreStatus: nextStatus === 'ARCHIVED' ? (target.status === 'DEACTIVATED' ? 'DEACTIVATED' : 'ACTIVE') : target.restoreStatus,
        },
        include: { zones: { select: { zoneId: true } } },
      })
      if (body.zones !== undefined || nextRole === 'OWNER') {
        await tx.userZone.deleteMany({ where: { hotelId: actor.hotelId, userId: target.id } })
        if (nextZones.length) await tx.userZone.createMany({ data: nextZones.map(zoneId => ({ hotelId: actor.hotelId, userId: target.id, zoneId })) })
      }
      const newZones = nextRole === 'OWNER' ? (await tx.zone.findMany({ where: { hotelId: actor.hotelId }, select: { id: true } })).map(zone => zone.id) : nextZones
      const afterText = `${nextRole} · ${newZones.join(',') || 'No zones'} · ${nextStatus}`
      await tx.auditLog.create({ data: { hotelId: actor.hotelId, actorId: actor.id, action: 'Team', target: row.name, details: body.password ? 'Details updated; temporary password set' : 'Member updated.', before: beforeText, after: afterText } })
      if (target.role !== nextRole || target.zones.map(zone => zone.zoneId).sort().join() !== newZones.sort().join() || nextStatus !== target.status) {
        await tx.auditLog.create({ data: { hotelId: actor.hotelId, actorId: actor.id, action: 'Access', target: row.name, details: `${nextRole} access updated.`, before: beforeText, after: afterText } })
      }
      if (temporaryPassword) {
        const resetEmail = tempPasswordResetEmail({ name: row.name, hotelName: hotel.name, email: row.email, temporaryPassword, appUrl: ctx.env.appUrl })
        await enqueueJob(tx, 'SEND_EMAIL', {
          to: row.email, subject: resetEmail.subject, body: resetEmail.text, html: resetEmail.html,
          kind: 'invite', hotelId: actor.hotelId,
        })
      }
      return tx.user.findUniqueOrThrow({ where: { id: target.id }, include: { zones: { select: { zoneId: true } } } })
    })
    const activity = await attachActivity(prisma, actor.hotelId, [updated])
    res.json({ member: memberWithActivity(updated, activity.get(updated.name)), temporaryPassword })
  })

  return router
}
