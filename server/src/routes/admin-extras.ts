import { Router } from 'express'
import { z } from 'zod'
import type { Prisma, PlatformRole } from '@prisma/client'
import type { AppContext } from '../lib/access.js'
import { requirePrisma } from '../lib/access.js'
import { billingInfo } from '../lib/billing.js'
import { badRequest, conflict, notFound } from '../lib/errors.js'
import { enqueueJob } from '../lib/jobs.js'
import { passwordResetEmail, tempPasswordResetEmail } from '../lib/email-templates.js'
import { hashPassword } from '../adapters/auth-fake.js'
import { allAdminPermissions, adminRoleLabel, effectivePermissions, requireAdminPermission } from '../middleware/admin.js'
import type { AuthAdmin } from '../middleware/admin.js'
import { builtinTemplates } from '../lib/templates.js'
import { parseQuestions, questionsSchema, randomToken } from './helpers.js'

const uuid = z.string().uuid()

async function extraAudit(prisma: ReturnType<typeof requirePrisma> | Prisma.TransactionClient, admin: AuthAdmin, input: { action: string; hotelId?: string; target: string; details?: string; before?: string; after?: string }) {
  await prisma.adminAuditLog.create({ data: { adminId: admin.id, adminEmail: admin.email, action: input.action, hotelId: input.hotelId, target: input.target, details: input.details, before: input.before, after: input.after } })
}

function roleDb(input: string): PlatformRole {
  const clean = input.toUpperCase()
  if (clean === 'SUPPORT') return 'SUPPORT'
  if (clean === 'FINANCE') return 'FINANCE'
  return 'ADMIN'
}

const roleSchema = z.enum(['Owner', 'Support', 'Finance', 'ADMIN', 'SUPPORT', 'FINANCE'])

export function createAdminExtrasRouter(ctx: AppContext): Router {
  const router = Router()

  // ---------- Admin team ----------
  router.get('/admins', requireAdminPermission('team.manage'), async (_req, res) => {
    const prisma = requirePrisma(ctx)
    const [admins, counts] = await Promise.all([
      prisma.platformAdmin.findMany({ orderBy: { createdAt: 'asc' } }),
      prisma.adminAuditLog.groupBy({ by: ['adminId'], _count: { _all: true } }),
    ])
    const countMap = new Map(counts.map(row => [row.adminId, row._count._all]))
    res.json({
      items: admins.map(admin => ({
        id: admin.id, email: admin.email, name: admin.name, role: admin.role, roleLabel: adminRoleLabel[admin.role] ?? 'Owner',
        permissions: admin.permissions, effectivePermissions: admin.permissions.includes('*') ? ['*'] : effectivePermissions(admin.role, admin.permissions),
        active: admin.active, createdAt: admin.createdAt.getTime(), actions: countMap.get(admin.id) ?? 0,
      })),
      roles: [
        { id: 'Owner', label: 'Owner', description: 'Full access to every platform feature.' },
        { id: 'Support', label: 'Support', description: 'Hotels, access help, support tickets, abuse, view as hotel.' },
        { id: 'Finance', label: 'Finance', description: 'Billing, payments, receipts, audit log.' },
      ],
      availablePermissions: allAdminPermissions,
    })
  })

  router.post('/admins', requireAdminPermission('team.manage'), async (req, res) => {
    const prisma = requirePrisma(ctx)
    const admin = req.admin as AuthAdmin
    const body = z.object({
      name: z.string().trim().min(2, 'Enter a name.').max(120),
      email: z.string().trim().toLowerCase().email('Enter a valid email.').max(254),
      role: roleSchema.default('Support'),
      permissions: z.array(z.enum(allAdminPermissions as [string, ...string[]])).max(20).default([]),
      password: z.string().min(12, 'Use at least 12 characters.').max(200).optional(),
    }).parse(req.body)
    const existing = await prisma.platformAdmin.findUnique({ where: { email: body.email } })
    if (existing) throw conflict('An admin already uses this email.', 'EMAIL_IN_USE')
    const tempPassword = body.password ?? `${randomToken(12)}Aa1!`
    let authUserId: string
    try {
      authUserId = (await ctx.adapters.auth.createUser({ email: body.email, name: body.name, password: tempPassword })).authUserId
    } catch (error) {
      if (error instanceof Error && /already|exists|registered/i.test(error.message)) throw conflict('This email is already registered.', 'EMAIL_IN_USE')
      throw error
    }
    if (ctx.adapters.auth.mode === 'local') {
      await prisma.localAuthUser.updateMany({ where: { id: authUserId }, data: { isAdmin: true, mfa: true } }).catch(() => undefined)
    }
    const created = await prisma.$transaction(async tx => {
      const row = await tx.platformAdmin.create({
        data: { authUserId, email: body.email, name: body.name, role: roleDb(body.role), permissions: body.permissions, mfaEnrolled: ctx.env.adminMfaRequired },
      })
      await extraAudit(tx, admin, { action: 'Admin invited', target: row.email, details: `Role ${adminRoleLabel[row.role]}${body.permissions.length ? ` · extra permissions: ${body.permissions.join(', ')}` : ''}.` })
      return row
    })
    res.status(201).json({
      admin: { id: created.id, email: created.email, name: created.name, role: created.role, roleLabel: adminRoleLabel[created.role], active: created.active, permissions: created.permissions, createdAt: created.createdAt.getTime(), actions: 0 },
      temporaryPassword: tempPassword,
    })
  })

  router.patch('/admins/:id', requireAdminPermission('team.manage'), async (req, res) => {
    const prisma = requirePrisma(ctx)
    const admin = req.admin as AuthAdmin
    const id = uuid.parse(req.params.id)
    const body = z.object({
      name: z.string().trim().min(2).max(120).optional(),
      role: roleSchema.optional(),
      permissions: z.array(z.enum(allAdminPermissions as [string, ...string[]])).max(20).optional(),
      active: z.boolean().optional(),
    }).parse(req.body)
    const target = await prisma.platformAdmin.findUnique({ where: { id } })
    if (!target) throw notFound('Admin not found.')
    if (target.id === admin.id && body.active === false) throw badRequest('You cannot deactivate your own account.', 'SELF_DEACTIVATE')
    const nextRole = body.role ? roleDb(body.role) : target.role
    if (body.active === false || (body.role && target.role === 'ADMIN' && nextRole !== 'ADMIN')) {
      const otherOwners = await prisma.platformAdmin.count({ where: { id: { not: target.id }, active: true, role: 'ADMIN' } })
      if (target.role === 'ADMIN' && otherOwners === 0) throw conflict('Keep at least one active Owner.', 'LAST_OWNER')
    }
    const updated = await prisma.$transaction(async tx => {
      const row = await tx.platformAdmin.update({
        where: { id },
        data: {
          ...(body.name !== undefined ? { name: body.name } : {}),
          ...(body.role !== undefined ? { role: nextRole } : {}),
          ...(body.permissions !== undefined ? { permissions: body.permissions } : {}),
          ...(body.active !== undefined ? { active: body.active } : {}),
        },
      })
      await extraAudit(tx, admin, { action: 'Admin updated', target: row.email, details: `Role ${adminRoleLabel[row.role]} · ${row.active ? 'Active' : 'Deactivated'}${row.permissions.length ? ` · extra: ${row.permissions.join(', ')}` : ''}.`, before: `${adminRoleLabel[target.role]} · ${target.active ? 'Active' : 'Deactivated'}`, after: `${adminRoleLabel[row.role]} · ${row.active ? 'Active' : 'Deactivated'}` })
      return row
    })
    res.json({ admin: { id: updated.id, email: updated.email, name: updated.name, role: updated.role, roleLabel: adminRoleLabel[updated.role], permissions: updated.permissions, active: updated.active, createdAt: updated.createdAt.getTime() } })
  })

  router.post('/admins/:id/deactivate', requireAdminPermission('team.manage'), async (req, res) => {
    const prisma = requirePrisma(ctx)
    const admin = req.admin as AuthAdmin
    const id = uuid.parse(req.params.id)
    const target = await prisma.platformAdmin.findUnique({ where: { id } })
    if (!target) throw notFound('Admin not found.')
    if (target.id === admin.id) throw badRequest('You cannot deactivate your own account.', 'SELF_DEACTIVATE')
    if (target.role === 'ADMIN' && target.active) {
      const otherOwners = await prisma.platformAdmin.count({ where: { id: { not: target.id }, active: true, role: 'ADMIN' } })
      if (otherOwners === 0) throw conflict('Keep at least one active Owner.', 'LAST_OWNER')
    }
    await prisma.$transaction(async tx => {
      await tx.platformAdmin.update({ where: { id }, data: { active: false } })
      await extraAudit(tx, admin, { action: 'Admin deactivated', target: target.email, details: 'Admin access removed.', before: 'Active', after: 'Deactivated' })
    })
    res.json({ ok: true, active: false })
  })

  router.get('/admins/:id/actions', requireAdminPermission('team.manage'), async (req, res) => {
    const prisma = requirePrisma(ctx)
    const id = uuid.parse(req.params.id)
    const query = z.object({ page: z.coerce.number().int().min(1).default(1), pageSize: z.coerce.number().int().min(1).max(100).default(25) }).parse(req.query)
    const admin = await prisma.platformAdmin.findUnique({ where: { id }, select: { id: true, email: true, name: true, role: true } })
    if (!admin) throw notFound('Admin not found.')
    const [total, rows] = await Promise.all([
      prisma.adminAuditLog.count({ where: { adminId: id } }),
      prisma.adminAuditLog.findMany({ where: { adminId: id }, orderBy: { createdAt: 'desc' }, skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
    ])
    res.json({
      admin: { id: admin.id, email: admin.email, name: admin.name, roleLabel: adminRoleLabel[admin.role] ?? 'Owner' },
      items: rows.map(row => ({ id: row.id, time: row.createdAt.getTime(), action: row.action, hotelId: row.hotelId, target: row.target, details: row.details, before: row.before, after: row.after })),
      page: query.page, pageSize: query.pageSize, total, hasMore: query.page * query.pageSize < total,
    })
  })

  // ---------- Password and access help ----------
  router.get('/users', requireAdminPermission('access.help'), async (req, res) => {
    const prisma = requirePrisma(ctx)
    const query = z.object({
      q: z.string().trim().max(120).optional(), hotelId: uuid.optional(), status: z.enum(['INVITED', 'ACTIVE', 'DEACTIVATED', 'ARCHIVED']).optional(),
      page: z.coerce.number().int().min(1).default(1), pageSize: z.coerce.number().int().min(1).max(100).default(25),
    }).parse(req.query)
    const where: Prisma.UserWhereInput = {
      ...(query.hotelId ? { hotelId: query.hotelId } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(query.q ? { OR: [{ name: { contains: query.q, mode: 'insensitive' } }, { email: { contains: query.q, mode: 'insensitive' } }, { phone: { contains: query.q, mode: 'insensitive' } }, { hotel: { name: { contains: query.q, mode: 'insensitive' } } }] } : {}),
    }
    const [total, rows] = await Promise.all([
      prisma.user.count({ where }),
      prisma.user.findMany({
        where, select: { id: true, name: true, email: true, phone: true, role: true, status: true, firstLogin: true, lastLoginAt: true, createdAt: true, authUserId: true, otpExpiresAt: true, hotelId: true, hotel: { select: { name: true } } },
        orderBy: { createdAt: 'desc' }, skip: (query.page - 1) * query.pageSize, take: query.pageSize,
      }),
    ])
    res.json({
      items: rows.map(user => ({
        id: user.id, name: user.name, email: user.email, phone: user.phone, role: user.role, status: user.status,
        firstLogin: user.firstLogin, lastLoginAt: user.lastLoginAt?.getTime() ?? null, createdAt: user.createdAt.getTime(),
        hotelId: user.hotelId, hotelName: user.hotel.name, hasAuth: Boolean(user.authUserId),
        otpPending: Boolean(user.otpExpiresAt), otpExpiresAt: user.otpExpiresAt?.getTime() ?? null,
      })),
      page: query.page, pageSize: query.pageSize, total, hasMore: query.page * query.pageSize < total,
    })
  })

  async function findUser(id: string) {
    const prisma = requirePrisma(ctx)
    const user = await prisma.user.findUnique({ where: { id }, include: { hotel: { select: { name: true } } } })
    if (!user) throw notFound('User not found.')
    return { prisma, user }
  }

  router.post('/users/:id/reset-link', requireAdminPermission('access.help'), async (req, res) => {
    const admin = req.admin as AuthAdmin
    const id = uuid.parse(req.params.id)
    const { prisma, user } = await findUser(id)
    if (!user.authUserId) throw badRequest('This user has no sign-in account.', 'NO_AUTH_IDENTITY')
    const reset = await ctx.adapters.auth.requestPasswordReset(user.email)
    if (!reset) throw badRequest('Could not create a reset link for this user.', 'RESET_FAILED')
    if (reset.temporaryPassword) await prisma.user.update({ where: { id }, data: { firstLogin: true, otpHash: null, otpExpiresAt: null, sessionsRevokedAt: new Date() } })
    const email = passwordResetEmail({ name: user.name, resetLink: reset.link, temporaryPassword: reset.temporaryPassword, appUrl: ctx.env.appUrl })
    await enqueueJob(prisma, 'SEND_EMAIL', { to: user.email, subject: email.subject, body: email.text, html: email.html, kind: 'password-reset', hotelId: user.hotelId })
    await extraAudit(prisma, admin, { action: 'Password reset sent', hotelId: user.hotelId, target: user.email, details: reset.link ? 'Reset link sent.' : 'Temporary password sent.' })
    res.json({ ok: true, sent: true })
  })

  router.post('/users/:id/one-time-password', requireAdminPermission('access.help'), async (req, res) => {
    const admin = req.admin as AuthAdmin
    const id = uuid.parse(req.params.id)
    const body = z.object({ expiresInMinutes: z.coerce.number().int().min(5).max(1440).default(60) }).parse(req.body ?? {})
    const { prisma, user } = await findUser(id)
    if (!user.authUserId) throw badRequest('This user has no sign-in account.', 'NO_AUTH_IDENTITY')
    const otp = `${randomToken(10)}Aa1!`
    const expiresAt = new Date(Date.now() + body.expiresInMinutes * 60_000)
    await ctx.adapters.auth.setPassword(user.authUserId, otp)
    await prisma.user.update({ where: { id }, data: { otpHash: hashPassword(otp), otpExpiresAt: expiresAt, firstLogin: true, status: user.status === 'ARCHIVED' ? user.status : user.status === 'INVITED' ? 'INVITED' : 'ACTIVE', sessionsRevokedAt: new Date() } })
    const email = tempPasswordResetEmail({ name: user.name, hotelName: user.hotel.name, email: user.email, temporaryPassword: otp, appUrl: ctx.env.appUrl })
    await enqueueJob(prisma, 'SEND_EMAIL', { to: user.email, subject: email.subject, body: email.text, html: email.html, kind: 'one-time-password', hotelId: user.hotelId })
    await extraAudit(prisma, admin, { action: 'One-time password issued', hotelId: user.hotelId, target: user.email, details: `Expires ${expiresAt.toISOString()}. Must be changed at login.` })
    res.status(201).json({ temporaryPassword: otp, expiresAt: expiresAt.getTime() })
  })

  router.post('/users/:id/resend-verification', requireAdminPermission('access.help'), async (req, res) => {
    const admin = req.admin as AuthAdmin
    const id = uuid.parse(req.params.id)
    const { prisma, user } = await findUser(id)
    const result = await ctx.adapters.auth.resendVerification(user.email)
    await extraAudit(prisma, admin, { action: 'Verification resent', hotelId: user.hotelId, target: user.email, details: 'Verification message queued.' })
    res.json({ ok: true, sent: result.sent })
  })

  router.post('/users/:id/unlock', requireAdminPermission('access.help'), async (req, res) => {
    const admin = req.admin as AuthAdmin
    const id = uuid.parse(req.params.id)
    const { prisma, user } = await findUser(id)
    if (user.authUserId) await ctx.adapters.auth.unban(user.authUserId)
    const status = user.status === 'DEACTIVATED' ? 'ACTIVE' : user.status
    await prisma.user.update({ where: { id }, data: { status, otpHash: null, otpExpiresAt: null } })
    await extraAudit(prisma, admin, { action: 'Account unlocked', hotelId: user.hotelId, target: user.email, details: 'Sign-in unblocked and one-time password cleared.', before: user.status, after: status })
    res.json({ ok: true, status })
  })

  router.post('/users/:id/revoke-sessions', requireAdminPermission('access.help'), async (req, res) => {
    const admin = req.admin as AuthAdmin
    const id = uuid.parse(req.params.id)
    const { prisma, user } = await findUser(id)
    const now = new Date()
    await prisma.user.update({ where: { id }, data: { sessionsRevokedAt: now } })
    await extraAudit(prisma, admin, { action: 'Sessions revoked', hotelId: user.hotelId, target: user.email, details: 'All existing sessions were signed out.' })
    res.json({ ok: true, revokedAt: now.getTime() })
  })

  // ---------- Support tickets ----------
  router.get('/tickets', requireAdminPermission('support'), async (req, res) => {
    const prisma = requirePrisma(ctx)
    const query = z.object({
      status: z.enum(['OPEN', 'PENDING', 'RESOLVED', 'CLOSED']).optional(), assignee: z.string().max(80).optional(),
      q: z.string().trim().max(120).optional(), page: z.coerce.number().int().min(1).default(1), pageSize: z.coerce.number().int().min(1).max(100).default(25),
    }).parse(req.query)
    const where: Prisma.SupportTicketWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.assignee === 'me' ? { assigneeId: (req.admin as AuthAdmin).id } : query.assignee ? { assigneeId: uuid.safeParse(query.assignee).success ? query.assignee : '00000000-0000-0000-0000-000000000000' } : {}),
      ...(query.q ? { OR: [{ subject: { contains: query.q, mode: 'insensitive' } }, { body: { contains: query.q, mode: 'insensitive' } }, { hotelName: { contains: query.q, mode: 'insensitive' } }] } : {}),
    }
    const [total, rows, admins] = await Promise.all([
      prisma.supportTicket.count({ where }),
      prisma.supportTicket.findMany({ where, orderBy: [{ status: 'asc' }, { createdAt: 'desc' }], skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
      prisma.platformAdmin.findMany({ where: { active: true }, select: { id: true, name: true, email: true } }),
    ])
    res.json({
      items: rows.map(ticket => ({ ...ticket, createdAt: ticket.createdAt.getTime(), updatedAt: ticket.updatedAt.getTime() })),
      assignees: admins,
      page: query.page, pageSize: query.pageSize, total, hasMore: query.page * query.pageSize < total,
    })
  })

  router.post('/tickets', requireAdminPermission('support'), async (req, res) => {
    const prisma = requirePrisma(ctx)
    const admin = req.admin as AuthAdmin
    const body = z.object({
      hotelId: uuid.optional(), hotelName: z.string().trim().max(120).optional(),
      subject: z.string().trim().min(2, 'Enter a subject.').max(160), body: z.string().trim().min(2, 'Describe the request.').max(5000),
      priority: z.enum(['LOW', 'NORMAL', 'HIGH', 'URGENT']).default('NORMAL'), createdByEmail: z.string().trim().email().max(254).optional(),
    }).parse(req.body)
    let hotelName = body.hotelName ?? null
    if (body.hotelId) {
      const hotel = await prisma.hotel.findUnique({ where: { id: body.hotelId }, select: { name: true } })
      if (!hotel) throw notFound('Property not found.')
      hotelName = hotel.name
    }
    const ticket = await prisma.supportTicket.create({
      data: { hotelId: body.hotelId ?? null, hotelName, subject: body.subject, body: body.body, priority: body.priority, createdByEmail: body.createdByEmail ?? admin.email },
    })
    await prisma.supportTicketEvent.create({ data: { ticketId: ticket.id, authorId: admin.id, authorEmail: admin.email, kind: 'CREATED', body: body.body } })
    await extraAudit(prisma, admin, { action: 'Support ticket created', hotelId: body.hotelId, target: ticket.subject, details: `${body.priority} priority${hotelName ? ` · ${hotelName}` : ''}.` })
    res.status(201).json({ ticket: { ...ticket, createdAt: ticket.createdAt.getTime(), updatedAt: ticket.updatedAt.getTime() } })
  })

  router.get('/tickets/:id', requireAdminPermission('support'), async (req, res) => {
    const prisma = requirePrisma(ctx)
    const id = uuid.parse(req.params.id)
    const ticket = await prisma.supportTicket.findUnique({ where: { id } })
    if (!ticket) throw notFound('Ticket not found.')
    const events = await prisma.supportTicketEvent.findMany({ where: { ticketId: id }, orderBy: { createdAt: 'asc' } })
    res.json({
      ticket: { ...ticket, createdAt: ticket.createdAt.getTime(), updatedAt: ticket.updatedAt.getTime() },
      events: events.map(event => ({ id: event.id, kind: event.kind, authorEmail: event.authorEmail, body: event.body, createdAt: event.createdAt.getTime() })),
    })
  })

  router.patch('/tickets/:id', requireAdminPermission('support'), async (req, res) => {
    const prisma = requirePrisma(ctx)
    const admin = req.admin as AuthAdmin
    const id = uuid.parse(req.params.id)
    const body = z.object({
      status: z.enum(['OPEN', 'PENDING', 'RESOLVED', 'CLOSED']).optional(),
      priority: z.enum(['LOW', 'NORMAL', 'HIGH', 'URGENT']).optional(),
      assigneeId: uuid.nullable().optional(),
    }).parse(req.body)
    const ticket = await prisma.supportTicket.findUnique({ where: { id } })
    if (!ticket) throw notFound('Ticket not found.')
    let assigneeEmail: string | null | undefined
    if (body.assigneeId !== undefined) {
      if (body.assigneeId === null) assigneeEmail = null
      else {
        const assignee = await prisma.platformAdmin.findUnique({ where: { id: body.assigneeId } })
        if (!assignee || !assignee.active) throw notFound('Assignee not found.')
        assigneeEmail = assignee.email
      }
    }
    const changes: string[] = []
    if (body.status && body.status !== ticket.status) changes.push(`Status ${ticket.status} -> ${body.status}`)
    if (body.priority && body.priority !== ticket.priority) changes.push(`Priority ${ticket.priority} -> ${body.priority}`)
    if (assigneeEmail !== undefined && assigneeEmail !== ticket.assigneeEmail) changes.push(`Assignee ${ticket.assigneeEmail ?? 'Unassigned'} -> ${assigneeEmail ?? 'Unassigned'}`)
    const updated = await prisma.$transaction(async tx => {
      const next = await tx.supportTicket.update({
        where: { id },
        data: { ...(body.status ? { status: body.status } : {}), ...(body.priority ? { priority: body.priority } : {}), ...(assigneeEmail !== undefined ? { assigneeId: body.assigneeId ?? null, assigneeEmail: assigneeEmail ?? null } : {}) },
      })
      if (changes.length) await tx.supportTicketEvent.create({ data: { ticketId: id, authorId: admin.id, authorEmail: admin.email, kind: 'STATUS', body: changes.join(' · ') } })
      await extraAudit(tx, admin, { action: 'Support ticket updated', hotelId: ticket.hotelId ?? undefined, target: ticket.subject, details: changes.join(' · ') || 'No change.', before: `${ticket.status} · ${ticket.priority}`, after: `${next.status} · ${next.priority}` })
      return next
    })
    res.json({ ticket: { ...updated, createdAt: updated.createdAt.getTime(), updatedAt: updated.updatedAt.getTime() } })
  })

  router.post('/tickets/:id/notes', requireAdminPermission('support'), async (req, res) => {
    const prisma = requirePrisma(ctx)
    const admin = req.admin as AuthAdmin
    const id = uuid.parse(req.params.id)
    const body = z.object({ body: z.string().trim().min(1, 'Write a note.').max(3000) }).parse(req.body)
    const ticket = await prisma.supportTicket.findUnique({ where: { id } })
    if (!ticket) throw notFound('Ticket not found.')
    const event = await prisma.$transaction(async tx => {
      const created = await tx.supportTicketEvent.create({ data: { ticketId: id, authorId: admin.id, authorEmail: admin.email, kind: 'NOTE', body: body.body } })
      await tx.supportTicket.update({ where: { id }, data: { updatedAt: new Date() } })
      await extraAudit(tx, admin, { action: 'Support ticket note added', hotelId: ticket.hotelId ?? undefined, target: ticket.subject, details: body.body.slice(0, 200) })
      return created
    })
    res.status(201).json({ event: { id: event.id, kind: event.kind, authorEmail: event.authorEmail, body: event.body, createdAt: event.createdAt.getTime() } })
  })

  // ---------- Announcements ----------
  router.get('/announcements', requireAdminPermission('announcements'), async (req, res) => {
    const prisma = requirePrisma(ctx)
    const query = z.object({ page: z.coerce.number().int().min(1).default(1), pageSize: z.coerce.number().int().min(1).max(100).default(25) }).parse(req.query)
    const [total, rows] = await Promise.all([
      prisma.announcement.count(),
      prisma.announcement.findMany({ orderBy: { createdAt: 'desc' }, skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
    ])
    res.json({
      items: rows.map(row => ({ id: row.id, title: row.title, body: row.body, audience: row.audience, inApp: row.inApp, email: row.email, filter: row.filterJson ? JSON.parse(row.filterJson) : null, recipientsCount: row.recipientsCount, createdByEmail: row.createdByEmail, createdAt: row.createdAt.getTime() })),
      page: query.page, pageSize: query.pageSize, total, hasMore: query.page * query.pageSize < total,
    })
  })

  router.post('/announcements', requireAdminPermission('announcements'), async (req, res) => {
    const prisma = requirePrisma(ctx)
    const admin = req.admin as AuthAdmin
    const body = z.object({
      title: z.string().trim().min(2, 'Enter a title.').max(160), body: z.string().trim().min(2, 'Write the announcement.').max(5000),
      audience: z.enum(['ALL', 'FILTERED']).default('ALL'),
      filter: z.object({
        plan: z.enum(['STARTER', 'GROWTH', 'PRO']).optional(),
        stage: z.enum(['Trial', 'Active', 'Past due', 'Read-only']).optional(),
        suspended: z.boolean().optional(),
      }).optional(),
      inApp: z.boolean().default(true), email: z.boolean().default(false),
    }).parse(req.body)
    if (!body.inApp && !body.email) throw badRequest('Choose in-app, email, or both.', 'CHANNEL_REQUIRED')
    if (body.audience === 'FILTERED' && !body.filter) throw badRequest('Choose at least one filter.', 'FILTER_REQUIRED')
    const hotels = await prisma.hotel.findMany({
      where: {
        archivedAt: null,
        ...(body.audience === 'FILTERED' && body.filter?.plan ? { subscription: { plan: body.filter.plan } } : {}),
      },
      select: {
        id: true, name: true, contactEmail: true,
        subscription: true,
        users: { where: { status: 'ACTIVE' }, select: { id: true, email: true, role: true, name: true } },
      },
    })
    const targets = hotels.filter(hotel => {
      if (body.audience !== 'FILTERED' || !body.filter) return true
      const info = billingInfo(hotel.subscription)
      if (body.filter.stage && info.stage !== body.filter.stage) return false
      if (body.filter.suspended !== undefined && Boolean(hotel.subscription?.suspendedAt) !== body.filter.suspended) return false
      return true
    })
    let notificationCount = 0
    let emailCount = 0
    const created = await prisma.$transaction(async tx => {
      const announcement = await tx.announcement.create({
        data: {
          title: body.title, body: body.body, audience: body.audience, inApp: body.inApp, email: body.email,
          filterJson: body.audience === 'FILTERED' && body.filter ? JSON.stringify(body.filter) : null,
          recipientsCount: targets.length, createdByEmail: admin.email,
        },
      })
      for (const hotel of targets) {
        if (body.inApp) {
          for (const user of hotel.users) {
            await tx.notification.create({ data: { hotelId: hotel.id, userId: user.id, kind: 'ANNOUNCEMENT', title: body.title, body: body.body } })
            notificationCount += 1
          }
        }
        if (body.email) {
          const owner = hotel.users.find(user => user.role === 'OWNER') ?? hotel.users[0]
          const to = owner?.email || hotel.contactEmail
          if (to) {
            await enqueueJob(tx, 'SEND_EMAIL', { to, subject: body.title, body: body.body, kind: 'announcement', hotelId: hotel.id })
            emailCount += 1
          }
        }
      }
      await extraAudit(tx, admin, { action: 'Announcement sent', target: body.title, details: `${targets.length} hotels · ${body.inApp ? 'in-app' : ''}${body.inApp && body.email ? ' + ' : ''}${body.email ? 'email' : ''}${body.audience === 'FILTERED' ? ` · filter ${JSON.stringify(body.filter)}` : ''}.` })
      return announcement
    })
    res.status(201).json({
      announcement: { id: created.id, title: created.title, body: created.body, audience: created.audience, inApp: created.inApp, email: created.email, recipientsCount: created.recipientsCount, createdByEmail: created.createdByEmail, createdAt: created.createdAt.getTime() },
      recipients: targets.length, notifications: notificationCount, emailsQueued: emailCount,
    })
  })

  // ---------- Default question templates ----------
  router.get('/templates', requireAdminPermission('templates'), async (_req, res) => {
    const prisma = requirePrisma(ctx)
    const rows = await prisma.platformTemplate.findMany({ orderBy: [{ position: 'asc' }, { createdAt: 'asc' }] })
    const overridden = new Set(rows.map(row => row.name.toLowerCase()))
    const builtins = builtinTemplates().filter(template => !overridden.has(template.name.toLowerCase())).map(template => ({
      id: `builtin:${template.id}`, name: template.name, questions: template.questions, builtin: true, isDefault: false, position: 0,
    }))
    res.json({
      items: [
        ...rows.map(row => ({ id: row.id, name: row.name, questions: parseQuestions(row.questions), builtin: false, isDefault: row.isDefault, position: row.position, updatedAt: row.updatedAt.getTime(), updatedByEmail: row.updatedByEmail })),
        ...builtins,
      ],
    })
  })

  async function saveTemplate(reqAdmin: AuthAdmin, name: string, questions: unknown, isDefault: boolean, position: number) {
    const prisma = requirePrisma(ctx)
    return prisma.$transaction(async tx => {
      if (isDefault) await tx.platformTemplate.updateMany({ where: { isDefault: true }, data: { isDefault: false } })
      const row = await tx.platformTemplate.upsert({
        where: { name },
        create: { name, questions: questions as object, isDefault, position, updatedByEmail: reqAdmin.email },
        update: { questions: questions as object, isDefault, position, updatedByEmail: reqAdmin.email },
      })
      return row
    })
  }

  router.post('/templates', requireAdminPermission('templates'), async (req, res) => {
    const prisma = requirePrisma(ctx)
    const admin = req.admin as AuthAdmin
    const body = z.object({ name: z.string().trim().min(1).max(80), questions: questionsSchema, isDefault: z.boolean().default(false), position: z.coerce.number().int().min(0).max(1000).default(0) }).parse(req.body)
    if (body.questions.length > 30) throw badRequest('A template can have at most 30 questions.', 'TOO_MANY_QUESTIONS')
    const row = await saveTemplate(admin, body.name, body.questions, body.isDefault, body.position)
    await extraAudit(prisma, admin, { action: 'Default template saved', target: row.name, details: `${body.questions.length} questions${body.isDefault ? ' · default for new hotels' : ''}.` })
    res.status(201).json({ template: { id: row.id, name: row.name, questions: parseQuestions(row.questions), builtin: false, isDefault: row.isDefault, position: row.position, updatedAt: row.updatedAt.getTime() } })
  })

  router.patch('/templates/:id', requireAdminPermission('templates'), async (req, res) => {
    const prisma = requirePrisma(ctx)
    const admin = req.admin as AuthAdmin
    const id = uuid.parse(req.params.id)
    const body = z.object({ name: z.string().trim().min(1).max(80).optional(), questions: questionsSchema.optional(), isDefault: z.boolean().optional(), position: z.coerce.number().int().min(0).max(1000).optional() }).parse(req.body)
    const existing = await prisma.platformTemplate.findUnique({ where: { id } })
    if (!existing) throw notFound('Template not found.')
    const row = await prisma.$transaction(async tx => {
      if (body.isDefault) await tx.platformTemplate.updateMany({ where: { isDefault: true, id: { not: id } }, data: { isDefault: false } })
      const next = await tx.platformTemplate.update({
        where: { id },
        data: {
          ...(body.name !== undefined ? { name: body.name } : {}), ...(body.questions !== undefined ? { questions: body.questions as object } : {}),
          ...(body.isDefault !== undefined ? { isDefault: body.isDefault } : {}), ...(body.position !== undefined ? { position: body.position } : {}),
          updatedByEmail: admin.email,
        },
      })
      await extraAudit(tx, admin, { action: 'Default template updated', target: next.name, details: `${parseQuestions(next.questions).length} questions${next.isDefault ? ' · default for new hotels' : ''}.`, before: existing.name, after: next.name })
      return next
    })
    res.json({ template: { id: row.id, name: row.name, questions: parseQuestions(row.questions), builtin: false, isDefault: row.isDefault, position: row.position, updatedAt: row.updatedAt.getTime() } })
  })

  router.delete('/templates/:id', requireAdminPermission('templates'), async (req, res) => {
    const prisma = requirePrisma(ctx)
    const admin = req.admin as AuthAdmin
    const id = uuid.parse(req.params.id)
    const existing = await prisma.platformTemplate.findUnique({ where: { id } })
    if (!existing) throw notFound('Template not found.')
    await prisma.platformTemplate.delete({ where: { id } })
    await extraAudit(prisma, admin, { action: 'Default template deleted', target: existing.name, details: 'Removed from platform defaults. Existing hotel forms are unchanged.' })
    res.json({ ok: true })
  })

  // ---------- Abuse control ----------
  router.get('/abuse/reviews', requireAdminPermission('abuse'), async (req, res) => {
    const prisma = requirePrisma(ctx)
    const query = z.object({
      flagged: z.enum(['true', 'false', 'all']).default('all'), hotelId: uuid.optional(), q: z.string().trim().max(120).optional(),
      page: z.coerce.number().int().min(1).default(1), pageSize: z.coerce.number().int().min(1).max(100).default(25),
    }).parse(req.query)
    const where: Prisma.ReviewWhereInput = {
      ...(query.flagged === 'true' ? { flagged: true } : query.flagged === 'false' ? { flagged: false } : {}),
      ...(query.hotelId ? { hotelId: query.hotelId } : {}),
      ...(query.q ? { OR: [{ reference: { contains: query.q, mode: 'insensitive' } }, { hotel: { name: { contains: query.q, mode: 'insensitive' } } }] } : {}),
    }
    const [total, rows] = await Promise.all([
      prisma.review.count({ where }),
      prisma.review.findMany({
        where, orderBy: { createdAt: 'desc' }, skip: (query.page - 1) * query.pageSize, take: query.pageSize,
        select: { id: true, reference: true, hotelId: true, spotId: true, zoneId: true, rating: true, flagged: true, flagReason: true, flaggedAt: true, deviceHash: true, ipHash: true, createdAt: true, hotel: { select: { name: true } }, spot: { select: { name: true } } },
      }),
    ])
    res.json({
      items: rows.map(row => ({
        id: row.id, reference: row.reference, hotelId: row.hotelId, hotelName: row.hotel.name, spotId: row.spotId, spotName: row.spot.name, zoneId: row.zoneId,
        rating: row.rating, flagged: row.flagged, flagReason: row.flagReason, flaggedAt: row.flaggedAt?.getTime() ?? null,
        deviceSignal: row.deviceHash ? row.deviceHash.slice(0, 10) : null, ipSignal: row.ipHash ? row.ipHash.slice(0, 10) : null, createdAt: row.createdAt.getTime(),
      })),
      page: query.page, pageSize: query.pageSize, total, hasMore: query.page * query.pageSize < total,
    })
  })

  router.post('/abuse/reviews/:id/flag', requireAdminPermission('abuse'), async (req, res) => {
    const prisma = requirePrisma(ctx)
    const admin = req.admin as AuthAdmin
    const id = uuid.parse(req.params.id)
    const body = z.object({ reason: z.string().trim().max(300).optional() }).parse(req.body ?? {})
    const review = await prisma.review.findUnique({ where: { id }, select: { id: true, hotelId: true, reference: true, flagged: true } })
    if (!review) throw notFound('Review not found.')
    await prisma.$transaction(async tx => {
      await tx.review.update({ where: { id }, data: { flagged: true, flagReason: body.reason || 'Spam', flaggedAt: new Date(), flaggedBy: admin.id } })
      await extraAudit(tx, admin, { action: 'Review flagged as spam', hotelId: review.hotelId, target: review.reference, details: body.reason || 'Spam submission.', before: 'Visible', after: 'Flagged and hidden' })
    })
    res.json({ ok: true, flagged: true })
  })

  router.post('/abuse/reviews/:id/unflag', requireAdminPermission('abuse'), async (req, res) => {
    const prisma = requirePrisma(ctx)
    const admin = req.admin as AuthAdmin
    const id = uuid.parse(req.params.id)
    const review = await prisma.review.findUnique({ where: { id }, select: { id: true, hotelId: true, reference: true } })
    if (!review) throw notFound('Review not found.')
    await prisma.$transaction(async tx => {
      await tx.review.update({ where: { id }, data: { flagged: false, flagReason: null, flaggedAt: null, flaggedBy: null } })
      await extraAudit(tx, admin, { action: 'Review unflagged', hotelId: review.hotelId, target: review.reference, details: 'Spam flag cleared.', before: 'Flagged', after: 'Visible' })
    })
    res.json({ ok: true, flagged: false })
  })

  router.get('/abuse/spots', requireAdminPermission('abuse'), async (req, res) => {
    const prisma = requirePrisma(ctx)
    const query = z.object({ q: z.string().trim().max(120).optional(), page: z.coerce.number().int().min(1).default(1), pageSize: z.coerce.number().int().min(1).max(100).default(25) }).parse(req.query)
    const where: Prisma.SpotWhereInput = query.q ? { OR: [{ name: { contains: query.q, mode: 'insensitive' } }, { publicToken: { contains: query.q, mode: 'insensitive' } }, { hotel: { name: { contains: query.q, mode: 'insensitive' } } }] } : {}
    const [total, rows] = await Promise.all([
      prisma.spot.count({ where }),
      prisma.spot.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (query.page - 1) * query.pageSize, take: query.pageSize, include: { hotel: { select: { name: true } }, zone: { select: { name: true } } } }),
    ])
    res.json({
      items: rows.map(spot => ({
        id: spot.id, hotelId: spot.hotelId, hotelName: spot.hotel.name, zoneId: spot.zoneId, zoneName: spot.zone.name, name: spot.name,
        publicToken: spot.publicToken, active: spot.active, scans: spot.scans, hourlyLimit: spot.hourlyLimit, createdAt: spot.createdAt.getTime(),
      })),
      page: query.page, pageSize: query.pageSize, total, hasMore: query.page * query.pageSize < total,
    })
  })

  router.patch('/abuse/spots/:id', requireAdminPermission('abuse'), async (req, res) => {
    const prisma = requirePrisma(ctx)
    const admin = req.admin as AuthAdmin
    const id = uuid.parse(req.params.id)
    const body = z.object({ active: z.boolean().optional(), hourlyLimit: z.coerce.number().int().min(1).max(500).optional() }).parse(req.body)
    const spot = await prisma.spot.findUnique({ where: { id }, include: { hotel: { select: { name: true } } } })
    if (!spot) throw notFound('Spot not found.')
    const updated = await prisma.$transaction(async tx => {
      const next = await tx.spot.update({ where: { id }, data: { ...(body.active !== undefined ? { active: body.active } : {}), ...(body.hourlyLimit !== undefined ? { hourlyLimit: body.hourlyLimit } : {}) } })
      await extraAudit(tx, admin, {
        action: body.active === false ? 'QR code disabled' : body.active === true ? 'QR code enabled' : 'QR rate limit updated',
        hotelId: spot.hotelId, target: `${spot.hotel.name} · ${spot.name}`,
        details: `Active ${next.active ? 'yes' : 'no'} · ${next.hourlyLimit} per hour.`,
        before: `${spot.active ? 'Active' : 'Disabled'} · ${spot.hourlyLimit}/hour`, after: `${next.active ? 'Active' : 'Disabled'} · ${next.hourlyLimit}/hour`,
      })
      return next
    })
    res.json({ spot: { id: updated.id, name: updated.name, active: updated.active, hourlyLimit: updated.hourlyLimit, publicToken: updated.publicToken } })
  })

  router.post('/abuse/spots/:id/regenerate-token', requireAdminPermission('abuse'), async (req, res) => {
    const prisma = requirePrisma(ctx)
    const admin = req.admin as AuthAdmin
    const id = uuid.parse(req.params.id)
    const spot = await prisma.spot.findUnique({ where: { id }, include: { hotel: { select: { name: true } } } })
    if (!spot) throw notFound('Spot not found.')
    let token = randomToken(18)
    while (await prisma.spot.findUnique({ where: { publicToken: token }, select: { id: true } })) token = randomToken(18)
    const updated = await prisma.$transaction(async tx => {
      const next = await tx.spot.update({ where: { id }, data: { publicToken: token } })
      await extraAudit(tx, admin, { action: 'QR code regenerated', hotelId: spot.hotelId, target: `${spot.hotel.name} · ${spot.name}`, details: 'Old guest link is now inactive.', before: spot.publicToken, after: token })
      return next
    })
    res.json({ spot: { id: updated.id, name: updated.name, publicToken: updated.publicToken, active: updated.active, hourlyLimit: updated.hourlyLimit } })
  })

  // ---------- System health ----------
  router.get('/health', requireAdminPermission('health'), async (_req, res) => {
    const prisma = requirePrisma(ctx)
    const [failedJobs, failedReminders, failedWebhooks, webhookTotal, apiErrors, apiErrorTotal, pendingJobs, recentJobs, lastReminderScan, dbCheck] = await Promise.all([
      prisma.job.findMany({ where: { status: 'FAILED' }, orderBy: { updatedAt: 'desc' }, take: 20, select: { id: true, kind: true, lastError: true, attempts: true, updatedAt: true } }),
      prisma.reminder.findMany({ where: { status: 'FAILED' }, orderBy: { createdAt: 'desc' }, take: 20, select: { id: true, hotelId: true, channel: true, recipient: true, error: true, createdAt: true } }),
      prisma.webhookEvent.findMany({ where: { ok: false }, orderBy: { createdAt: 'desc' }, take: 20 }),
      prisma.webhookEvent.count(),
      prisma.apiErrorLog.findMany({ orderBy: { createdAt: 'desc' }, take: 20 }),
      prisma.apiErrorLog.count(),
      prisma.job.count({ where: { status: { in: ['PENDING', 'RUNNING'] } } }),
      prisma.job.findMany({ orderBy: { updatedAt: 'desc' }, take: 10, select: { id: true, kind: true, status: true, updatedAt: true, lastError: true } }),
      prisma.job.findFirst({ where: { kind: 'REMINDERS_SCAN' }, orderBy: { updatedAt: 'desc' }, select: { status: true, updatedAt: true, lastError: true } }),
      prisma.$queryRaw`SELECT 1 AS ok`.then(() => true).catch(() => false),
    ])
    const failedEmails = [
      ...failedJobs.filter(job => job.kind === 'SEND_EMAIL' || job.kind === 'DELIVER_REMINDER').map(job => ({ id: job.id, kind: job.kind, to: null as string | null, error: job.lastError, at: job.updatedAt.getTime(), source: 'job' })),
      ...failedReminders.map(reminder => ({ id: reminder.id, kind: `REMINDER:${reminder.channel}`, to: reminder.recipient, error: reminder.error, at: reminder.createdAt.getTime(), source: 'reminder' })),
    ].sort((a, b) => b.at - a.at).slice(0, 25)
    res.json({
      database: dbCheck,
      modes: {
        auth: ctx.adapters.auth.mode, email: ctx.adapters.email.mode, sms: ctx.adapters.sms.mode,
        payment: ctx.adapters.payment.mode, ai: ctx.adapters.ai.mode,
      },
      jobs: { pending: pendingJobs, failed: failedJobs.length, recent: recentJobs.map(job => ({ id: job.id, kind: job.kind, status: job.status, at: job.updatedAt.getTime(), error: job.lastError })) },
      lastJobRun: recentJobs[0] ? { kind: recentJobs[0].kind, status: recentJobs[0].status, at: recentJobs[0].updatedAt.getTime() } : null,
      lastReminderScan: lastReminderScan ? { status: lastReminderScan.status, at: lastReminderScan.updatedAt.getTime(), error: lastReminderScan.lastError } : null,
      failedEmails: { count: failedEmails.length, items: failedEmails },
      failedWebhooks: { total: webhookTotal, count: failedWebhooks.length, items: failedWebhooks.map(row => ({ id: row.id, event: row.event, reference: row.reference, error: row.error, signatureValid: row.signatureValid, at: row.createdAt.getTime() })) },
      apiErrors: { total: apiErrorTotal, count: apiErrors.length, items: apiErrors.map(row => ({ id: row.id, method: row.method, path: row.path, status: row.status, code: row.code, message: row.message, at: row.createdAt.getTime() })) },
    })
  })

  return router
}
