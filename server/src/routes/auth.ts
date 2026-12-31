import { Router } from 'express'
import type { RequestHandler } from 'express'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { AppContext } from '../lib/access.js'
import { requirePrisma, writeAudit } from '../lib/access.js'
import { addDays, planLimits, priceMinor, CURRENCY } from '../lib/billing.js'
import { badRequest, conflict, forbidden, unauthorized } from '../lib/errors.js'
import { enqueueJob } from '../lib/jobs.js'
import { defaultHotelQuestions, zoneSpotNames } from '../lib/templates.js'
import { passwordResetEmail } from '../lib/email-templates.js'
import { memberOut, parseQuestions, randomToken } from './helpers.js'
import type { AuthMember } from '../middleware/auth.js'
import { verifyPassword } from '../adapters/auth-fake.js'

const passwordSchema = z.string().min(12, 'Use at least 12 characters.').max(200)
const emailSchema = z.string().trim().toLowerCase().email('Enter a valid work email.').max(254)

const signInSchema = z.object({ email: emailSchema, password: z.string().min(1).max(200) })
const trialSchema = z.object({
  hotel: z.string().trim().min(1).max(120),
  ownerName: z.string().trim().min(2).max(120),
  email: emailSchema,
  password: passwordSchema.optional(),
  phone: z.string().trim().max(40).optional(),
  type: z.string().trim().max(60).optional(),
  city: z.string().trim().max(80).optional(),
  rooms: z.coerce.number().int().min(0).max(500).default(1),
  areas: z.array(z.enum(['Lobby', 'Restaurant', 'Poolside', 'Spa', 'General'])).max(10).default([]),
  plan: z.enum(['Starter', 'Growth', 'Pro']).default('Growth'),
  cycle: z.enum(['Monthly', 'Yearly']).default('Monthly'),
  policyVersion: z.string().trim().max(40).default('v1'),
})

export function createAuthRouter(ctx: AppContext, deps: { requireAuth: RequestHandler; authLimiter: RequestHandler }): Router {
  const router = Router()
  const prismaOrThrow = () => requirePrisma(ctx)

  router.get('/config', (_req, res) => {
    res.json({
      localAuth: ctx.adapters.auth.mode === 'local',
      paymentMode: ctx.adapters.payment.mode,
      emailMode: ctx.adapters.email.mode,
      smsMode: ctx.adapters.sms.mode,
      aiMode: ctx.adapters.ai.mode,
    })
  })

  router.post('/sign-in', deps.authLimiter, async (req, res) => {
    const prisma = prismaOrThrow()
    const body = signInSchema.parse(req.body)
    // Look up the hotel membership before relying on the auth adapter, so one-time passwords copied into the database still work.
    const candidate = await prisma.user.findFirst({
      where: { email: body.email, status: { in: ['ACTIVE', 'INVITED'] } },
      include: { zones: { select: { zoneId: true } } },
      orderBy: { createdAt: 'asc' },
    })
    let result = null as Awaited<ReturnType<typeof ctx.adapters.auth.signIn>>
    if (candidate?.otpExpiresAt) {
      if (candidate.otpExpiresAt.getTime() < Date.now()) throw unauthorized('This one-time password has expired. Ask Revanta support for a new one.', 'OTP_EXPIRED')
      if (!candidate.otpHash || !verifyPassword(body.password, candidate.otpHash)) throw unauthorized('Email or password is incorrect.', 'INVALID_CREDENTIALS')
      // Make sure the sign-in backend accepts the one-time password, then sign in.
      if (candidate.authUserId) await ctx.adapters.auth.setPassword(candidate.authUserId, body.password).catch(() => undefined)
      result = await ctx.adapters.auth.signIn({ email: body.email, password: body.password })
    } else {
      result = await ctx.adapters.auth.signIn({ email: body.email, password: body.password })
    }
    if (!result) throw unauthorized('Email or password is incorrect.', 'INVALID_CREDENTIALS')
    const [admin, user] = await Promise.all([
      prisma.platformAdmin.findUnique({ where: { authUserId: result.authUserId } }),
      prisma.user.findFirst({
        where: { authUserId: result.authUserId },
        include: { zones: { select: { zoneId: true } } },
        orderBy: { createdAt: 'asc' },
      }),
    ])
    if (admin && admin.active) {
      res.json({ token: result.token, kind: 'admin', admin: { id: admin.id, email: admin.email, name: admin.name, role: admin.role, permissions: admin.permissions }, mfa: result.mfa })
      return
    }
    if (!user) throw forbidden('No workspace was found for this account. Start a free trial.', 'NO_MEMBERSHIP')
    if (user.status === 'DEACTIVATED' || user.status === 'ARCHIVED') throw forbidden('This account is inactive. Contact your workspace owner.', 'ACCOUNT_INACTIVE')
    if (user.status === 'INVITED' && !user.firstLogin) throw forbidden('This invitation is not active.', 'ACCOUNT_INACTIVE')
    // One-time passwords expire and must be changed at login.
    if (user.otpExpiresAt) {
      if (user.otpExpiresAt.getTime() < Date.now()) throw unauthorized('This one-time password has expired. Ask Revanta support for a new one.', 'OTP_EXPIRED')
      if (!user.otpHash || !verifyPassword(body.password, user.otpHash)) throw unauthorized('Email or password is incorrect.', 'INVALID_CREDENTIALS')
    }
    // Do not block the response on the audit write.
    void prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } }).catch(() => undefined)
    void prisma.auditLog.create({ data: { hotelId: user.hotelId, actorId: user.id, action: 'Sign-in', target: 'Revanta workspace', details: 'Member signed in.' } })
      .catch(error => ctx.logger.warn('Sign-in audit write failed.', { message: error instanceof Error ? error.message : 'unknown' }))
    res.json({ token: result.token, kind: 'member', member: memberOut(user), requiresPasswordChange: user.firstLogin })
  })

  router.post('/trial', deps.authLimiter, async (req, res) => {
    const prisma = prismaOrThrow()
    const body = trialSchema.parse(req.body)
    // Validate the workspace shape before any auth account is created, so a bad request never leaves an orphan sign-in identity.
    const planDb = body.plan.toUpperCase() as 'STARTER' | 'GROWTH' | 'PRO'
    const cycleDb = body.cycle.toUpperCase() as 'MONTHLY' | 'YEARLY'
    const chosenAreas = [...new Set(body.areas.filter(area => area !== 'General'))]
    const zoneNames = ['Room', ...chosenAreas, 'General']
    const spotsToCreate: { zoneName: string; name: string }[] = []
    for (let i = 0; i < body.rooms; i++) spotsToCreate.push({ zoneName: 'Room', name: `Room ${String(i + 1).padStart(3, '0')}` })
    for (const area of chosenAreas) spotsToCreate.push({ zoneName: area, name: zoneSpotNames[area] ?? area })
    if (spotsToCreate.length < 1) throw badRequest('Add at least one room or area spot.', 'SPOTS_REQUIRED')
    const limit = planLimits[planDb]
    if (spotsToCreate.length > limit) throw badRequest(`The ${body.plan} plan allows ${limit} spots. Choose a larger plan or fewer spots.`, 'PLAN_LIMIT')
    let authUserId = ''
    let token = ''
    const bearer = /^Bearer (.+)$/i.exec(req.header('authorization')?.trim() ?? '')
    if (bearer) {
      const verified = await ctx.adapters.auth.verifyToken(bearer[1].trim())
      if (!verified) throw unauthorized('The access token is not valid.')
      const existing = await prisma.user.findFirst({ where: { authUserId: verified.id }, select: { id: true } })
      if (existing) throw conflict('This account already has a workspace. Sign in to open it.', 'ALREADY_MEMBER')
      authUserId = verified.id
      token = bearer[1].trim()
    } else {
      if (!body.password) throw badRequest('A password of at least 12 characters is required.', 'PASSWORD_REQUIRED')
      const created = await ctx.adapters.auth.signUp({ email: body.email, name: body.ownerName, password: body.password })
      authUserId = created.authUserId
      token = created.token
    }
    const now = new Date()
    const platformDefault = await prisma.platformTemplate.findFirst({ where: { isDefault: true }, orderBy: [{ position: 'asc' }, { createdAt: 'asc' }] })
    const hotelQuestions = platformDefault ? parseQuestions(platformDefault.questions) : defaultHotelQuestions()
    if (!hotelQuestions.length) hotelQuestions.push(...defaultHotelQuestions())
    const created = await prisma.$transaction(async tx => {
      const hotel = await tx.hotel.create({
        data: { name: body.hotel, city: body.city, address: body.city, contactEmail: body.email, phone: body.phone, timezone: 'Africa/Accra' },
      })
      const owner = await tx.user.create({
        data: {
          hotelId: hotel.id, authUserId, name: body.ownerName, email: body.email, phone: body.phone, role: 'OWNER', status: 'ACTIVE', firstLogin: false,
          agreementVersion: body.policyVersion, agreementAcceptedAt: now,
        },
      })
      const subscription = await tx.subscription.create({
        data: { hotelId: hotel.id, plan: planDb, cycle: cycleDb, status: 'TRIAL', trialEndsAt: addDays(now, 30) },
      })
      const zoneRows = zoneNames.map((name, index) => ({ id: randomUUID(), hotelId: hotel.id, name, position: index }))
      await tx.zone.createMany({ data: zoneRows })
      const zones = new Map(zoneRows.map(zone => [zone.name, zone.id]))
      await tx.spot.createMany({
        data: spotsToCreate.map(item => ({ id: randomUUID(), hotelId: hotel.id, zoneId: zones.get(item.zoneName)!, name: item.name, publicToken: randomToken(18), active: true })),
      })
      const form = await tx.form.create({
        data: { hotelId: hotel.id, scope: 'HOTEL', scopeKey: 'hotel', draftQuestions: hotelQuestions as unknown as object, updatedBy: owner.id },
      })
      await tx.formVersion.create({
        data: { hotelId: hotel.id, formId: form.id, version: 1, questions: hotelQuestions as unknown as object, publishedBy: owner.id },
      })
      await tx.auditLog.createMany({
        data: [
          { hotelId: hotel.id, actorId: owner.id, action: 'Trial started', target: body.hotel, details: `${spotsToCreate.length} spots and QR codes created. ${body.plan} features active for 30 days.` },
          { hotelId: hotel.id, actorId: owner.id, action: 'Sign-in', target: 'Revanta workspace', details: 'Workspace owner signed in.' },
        ],
      })
      return { hotel, owner, subscription, zones }
    })
    res.status(201).json({
      token, kind: 'member', requiresPasswordChange: false,
      member: memberOut({ ...created.owner, zones: [] }),
      workspace: { hotelId: created.hotel.id, name: created.hotel.name, plan: created.subscription.plan, trialEndsAt: created.subscription.trialEndsAt, pricePreview: priceMinor(planDb, cycleDb), currency: CURRENCY },
    })
  })

  router.post('/change-password', deps.requireAuth, deps.authLimiter, async (req, res) => {
    const prisma = prismaOrThrow()
    const member = req.member as AuthMember
    const body = z.object({ currentPassword: z.string().min(1).max(200).optional(), newPassword: passwordSchema }).parse(req.body)
    if (!member.authUserId) throw badRequest('This account has no sign-in identity.', 'NO_AUTH_IDENTITY')
    if (!member.firstLogin) {
      if (!body.currentPassword) throw badRequest('Enter your current password.', 'CURRENT_PASSWORD_REQUIRED')
      const check = await ctx.adapters.auth.signIn({ email: member.email, password: body.currentPassword })
      if (!check || check.authUserId !== member.authUserId) throw unauthorized('Current password is incorrect.', 'INVALID_PASSWORD')
    }
    await ctx.adapters.auth.setPassword(member.authUserId, body.newPassword)
    const updated = await prisma.$transaction(async tx => {
      const user = await tx.user.update({
        where: { id: member.id },
        data: { firstLogin: false, status: member.status === 'INVITED' ? 'ACTIVE' : member.status, otpHash: null, otpExpiresAt: null },
        include: { zones: { select: { zoneId: true } } },
      })
      await tx.auditLog.create({ data: { hotelId: member.hotelId, actorId: member.id, action: 'Account security', target: user.name, details: member.firstLogin ? 'Temporary password replaced. Account is now Active.' : 'Password updated from account settings.' } })
      return user
    })
    res.json({ member: memberOut(updated) })
  })

  router.post('/forgot-password', deps.authLimiter, async (req, res) => {
    const prisma = prismaOrThrow()
    const body = z.object({ email: emailSchema }).parse(req.body)
    const user = await prisma.user.findFirst({ where: { email: body.email, status: { in: ['ACTIVE', 'INVITED'] } }, include: { hotel: { select: { name: true } } }, orderBy: { createdAt: 'asc' } })
    if (user && user.authUserId) {
      const reset = await ctx.adapters.auth.requestPasswordReset(body.email)
      if (reset) {
        const email = passwordResetEmail({ name: user.name, resetLink: reset.link ?? undefined, temporaryPassword: reset.temporaryPassword ?? undefined, appUrl: ctx.env.appUrl })
        if (reset.temporaryPassword && !reset.link) await prisma.user.update({ where: { id: user.id }, data: { firstLogin: true } })
        await enqueueJob(prisma, 'SEND_EMAIL', { to: body.email, subject: email.subject, body: email.text, html: email.html, kind: 'password-reset', hotelId: user.hotelId })
        await writeAudit(prisma, { hotelId: user.hotelId, actorId: user.id, action: 'Account security', target: user.name, details: 'Password reset requested.' })
      }
    }
    // Always answer the same way so the endpoint cannot be used to list accounts.
    res.json({ ok: true })
  })

  router.post('/reset-password', deps.authLimiter, async (req, res) => {
    const prisma = prismaOrThrow()
    const body = z.object({ accessToken: z.string().min(10).max(4096), newPassword: passwordSchema }).parse(req.body)
    const verified = await ctx.adapters.auth.verifyToken(body.accessToken)
    if (!verified) throw unauthorized('This reset link is invalid or has expired. Request a new one.', 'RESET_LINK_INVALID')
    const user = await prisma.user.findFirst({ where: { authUserId: verified.id }, orderBy: { createdAt: 'asc' } })
    if (!user) throw forbidden('No workspace was found for this account.', 'NO_MEMBERSHIP')
    if (user.status === 'DEACTIVATED' || user.status === 'ARCHIVED') throw forbidden('This account is inactive. Contact your workspace owner.', 'ACCOUNT_INACTIVE')
    await ctx.adapters.auth.setPassword(verified.id, body.newPassword)
    await prisma.$transaction(async tx => {
      const updated = await tx.user.update({ where: { id: user.id }, data: { firstLogin: false, status: user.status === 'INVITED' ? 'ACTIVE' : user.status, otpHash: null, otpExpiresAt: null } })
      await tx.auditLog.create({ data: { hotelId: user.hotelId, actorId: user.id, action: 'Account security', target: updated.name, details: 'Password reset from recovery link.' } })
    })
    res.json({ ok: true })
  })

  router.post('/sign-out', deps.requireAuth, async (req, res) => {
    const member = req.member as AuthMember
    if (ctx.prisma) await writeAudit(ctx.prisma, { hotelId: member.hotelId, actorId: member.id, action: 'Sign-out', target: 'Revanta workspace', details: 'Member signed out.' })
    res.json({ ok: true })
  })

  return router
}
