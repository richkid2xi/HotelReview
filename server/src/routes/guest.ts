import { Router } from 'express'
import type { RequestHandler } from 'express'
import { z } from 'zod'
import type { AppContext } from '../lib/access.js'
import { requirePrisma, writeAudit } from '../lib/access.js'
import { AppError, badRequest, notFound } from '../lib/errors.js'
import { enqueueJob } from '../lib/jobs.js'
import { lowRatingAlertEmail } from '../lib/email-templates.js'
import { defaultHotelQuestions } from '../lib/templates.js'
import { isReadOnly } from '../lib/billing.js'
import { generateReference, hashDevice, normalizeReference, parseQuestions, reviewStatusLabel } from './helpers.js'
import type { Question } from '../shared-types.js'

function visibleQuestions(questions: Question[], rating: number): Question[] {
  return questions.filter(question => question.show === 'Always' || (rating <= 3 && question.show === 'Low') || (rating >= 4 && question.show === 'High'))
}

async function publishedQuestionsForSpot(prisma: ReturnType<typeof requirePrisma>, hotelId: string, zoneId: string, spotId: string): Promise<Question[]> {
  const rows = await prisma.form.findMany({
    where: { hotelId, scopeKey: { in: ['hotel', `zone:${zoneId}`, `spot:${spotId}`] } },
    include: { versions: { orderBy: { version: 'desc' }, take: 1 } },
  })
  const byKey = new Map(rows.map(row => [row.scopeKey, row]))
  const hotelForm = byKey.get('hotel')?.versions[0]
  const zoneForm = byKey.get(`zone:${zoneId}`)?.versions[0]
  const spotForm = byKey.get(`spot:${spotId}`)?.versions[0]
  const zoneQuestions = zoneForm ? parseQuestions(zoneForm.questions) : hotelForm ? parseQuestions(hotelForm.questions) : defaultHotelQuestions()
  const spotQuestions = spotForm ? parseQuestions(spotForm.questions) : []
  return [...zoneQuestions, ...spotQuestions]
}

const COOLDOWN_MS = 15 * 60_000
const IP_HOURLY_LIMIT = 60

export function createGuestRouter(ctx: AppContext, deps: { guestLimiter: RequestHandler; lookupLimiter: RequestHandler }): Router {
  const router = Router()

  router.get('/guest/:publicToken', deps.guestLimiter, async (req, res) => {
    const prisma = requirePrisma(ctx)
    const token = z.string().min(4).max(120).parse(req.params.publicToken)
    const spot = await prisma.spot.findUnique({ where: { publicToken: token }, include: { hotel: true, zone: true } })
    if (!spot) throw notFound('This review link is inactive.', 'SPOT_NOT_FOUND')
    const base = {
      hotel: { name: spot.hotel.name, logo: spot.hotel.logoUrl ?? '' },
      spot: { id: spot.id, name: spot.name, zone: spot.zone.name, zoneId: spot.zoneId, active: spot.active },
    }
    const deviceRaw = req.header('x-device-id')?.trim() || (typeof req.query.deviceId === 'string' ? req.query.deviceId : '') || ''
    const deviceHash = hashDevice(deviceRaw || req.ip || 'anonymous')
    let cooldown: { remainingMs: number; submittedAt: number } | null = null
    if (deviceRaw) {
      const cooldownHash = hashDevice(deviceRaw)
      const windowStart = new Date(Date.now() - COOLDOWN_MS)
      const recent = await prisma.review.findFirst({ where: { hotelId: spot.hotelId, spotId: spot.id, deviceHash: cooldownHash, createdAt: { gte: windowStart } }, orderBy: { createdAt: 'desc' } })
      if (recent) {
        const remaining = COOLDOWN_MS - (Date.now() - recent.createdAt.getTime())
        cooldown = { remainingMs: Math.max(0, remaining), submittedAt: recent.createdAt.getTime() }
      }
    }
    if (!spot.active) {
      res.json({ ...base, closed: true, questions: [], cooldown })
      return
    }
    const questions = await publishedQuestionsForSpot(prisma, spot.hotelId, spot.zoneId, spot.id)
    const recentScan = await prisma.spotScan.findFirst({
      where: { spotId: spot.id, deviceHash, createdAt: { gte: new Date(Date.now() - 5000) } },
      select: { id: true },
    })
    if (!recentScan) {
      await prisma.$transaction([
        prisma.spot.update({ where: { id: spot.id }, data: { scans: { increment: 1 } } }),
        prisma.spotScan.create({ data: { hotelId: spot.hotelId, spotId: spot.id, deviceHash } }),
      ])
    }
    res.json({ ...base, closed: false, questions, cooldown })
  })

  router.post('/guest/:publicToken/reviews', deps.guestLimiter, async (req, res) => {
    const prisma = requirePrisma(ctx)
    const token = z.string().min(4).max(120).parse(req.params.publicToken)
    const body = z.object({
      rating: z.coerce.number().int().min(1, 'Choose a star rating.').max(5, 'Rating must be from 1 to 5.'),
      values: z.record(z.string().max(80), z.string().max(500)).optional(),
      answers: z.array(z.object({ prompt: z.string().max(300), value: z.string().max(500) })).max(30).optional(),
      comment: z.string().max(1000).optional(),
      contact: z.string().max(200).optional(),
      name: z.string().max(120).optional(),
      anonymous: z.boolean().optional(),
      deviceId: z.string().max(120).optional(),
    }).parse(req.body)
    const spot = await prisma.spot.findUnique({ where: { publicToken: token }, include: { hotel: true, zone: true } })
    if (!spot) throw notFound('This review link is inactive.', 'SPOT_NOT_FOUND')
    if (!spot.active) throw new AppError(409, 'SPOT_CLOSED', 'This feedback link is closed.')
    const subscription = await prisma.subscription.findUnique({ where: { hotelId: spot.hotelId } })
    // Admin suspension stops guest submissions. Expired (read-only) hotels still accept guest feedback.
    if (subscription?.suspendedAt) throw new AppError(409, 'WORKSPACE_SUSPENDED', 'This feedback link is temporarily closed.')
    const nowMs = Date.now()
    const hourAgo = new Date(nowMs - 3_600_000)
    const ipHash = hashDevice(`ip:${req.ip || 'unknown'}`)
    const [spotRecent, ipRecent] = await Promise.all([
      prisma.review.count({ where: { hotelId: spot.hotelId, spotId: spot.id, createdAt: { gte: hourAgo } } }),
      prisma.review.count({ where: { hotelId: spot.hotelId, ipHash, createdAt: { gte: hourAgo } } }),
    ])
    if (spotRecent >= spot.hourlyLimit) throw new AppError(429, 'SPOT_RATE_LIMIT', 'This feedback link has reached its limit for now. Try again later.')
    if (ipRecent >= IP_HOURLY_LIMIT) throw new AppError(429, 'IP_RATE_LIMIT', 'Too many submissions from this network. Try again later.')

    const deviceRaw = req.header('x-device-id')?.trim() || body.deviceId || ''
    const deviceHash = deviceRaw ? hashDevice(deviceRaw) : hashDevice(`ip:${req.ip || 'unknown'}`)
    if (deviceRaw) {
      const windowStart = new Date(Date.now() - COOLDOWN_MS)
      const recent = await prisma.review.findFirst({ where: { hotelId: spot.hotelId, spotId: spot.id, deviceHash, createdAt: { gte: windowStart } }, orderBy: { createdAt: 'desc' } })
      if (recent) {
        const remaining = COOLDOWN_MS - (Date.now() - recent.createdAt.getTime())
        const mins = Math.max(1, Math.ceil(remaining / 60_000))
        throw new AppError(429, 'DEVICE_LIMIT', `You already sent feedback for this spot. Please try again in ${mins} min.`)
      }
    }

    const questions = await publishedQuestionsForSpot(prisma, spot.hotelId, spot.zoneId, spot.id)
    const visible = visibleQuestions(questions, body.rating)
    let answers: { prompt: string; value: string }[] = []
    if (body.values) {
      for (const question of visible) {
        const value = (body.values[question.id] ?? '').trim()
        if (question.required && !value) throw badRequest(`This question needs an answer: ${question.text}.`, 'ANSWER_REQUIRED')
        if (value) answers.push({ prompt: question.text, value })
      }

    } else if (body.answers?.length) {
      const byPrompt = new Map(visible.map(question => [question.text.trim().toLowerCase(), question]))
      const given = new Map<string, string>()
      for (const item of body.answers) {
        const question = byPrompt.get(item.prompt.trim().toLowerCase())
        const value = item.value.trim()
        if (question && value) given.set(question.id, value)
      }
      for (const question of visible) {
        const value = given.get(question.id) ?? ''
        if (question.required && !value) throw badRequest(`This question needs an answer: ${question.text}.`, 'ANSWER_REQUIRED')
        if (value) answers.push({ prompt: question.text, value })
      }
    } else {
      const required = visible.find(question => question.required)
      if (required) throw badRequest(`This question needs an answer: ${required.text}.`, 'ANSWER_REQUIRED')
    }

    const now = new Date()
    const low = body.rating <= 3
    const anonymous = body.anonymous !== false
    const guestName = anonymous ? 'Anonymous' : (body.name?.trim() || null)
    // While read-only, the review is stored but kept locked from the hotel (no alerts or rating in audit).
    const locked = isReadOnly(subscription, now.getTime())
    const review = await prisma.$transaction(async tx => {
      let created: Awaited<ReturnType<typeof tx.review.create>> | null = null
      for (let attempt = 0; attempt < 6 && !created; attempt++) {
        const reference = generateReference()
        try {
          created = await tx.review.create({
            data: {
              hotelId: spot.hotelId, spotId: spot.id, zoneId: spot.zoneId, reference, guestName,
              contact: body.contact?.trim() || null, rating: body.rating, comment: body.comment?.trim() || null,
              status: 'NEW', deviceHash, ipHash, createdAt: now,
              answers: { create: answers.map((answer, index) => ({ prompt: answer.prompt, value: answer.value, position: index })) },
            },
            include: { answers: true, notes: { include: { author: { select: { name: true } } } }, spot: { select: { name: true } } },
          })
        } catch (error) {
          const code = (error as { code?: string }).code
          if (code === 'P2002' && attempt < 5) continue
          throw error
        }
      }
      if (!created) throw new Error('Could not allocate a unique reference code.')
      if (locked) {
        // Never expose rating, text or reference to the hotel while locked.
        await tx.auditLog.create({ data: { hotelId: spot.hotelId, action: 'Review received', target: spot.name, details: 'New review waiting. Locked until the workspace is renewed.' } })
        return created
      }
      await tx.auditLog.create({ data: { hotelId: spot.hotelId, action: 'Review received', target: spot.name, details: `${body.rating} out of 5 stars. Reference ${created.reference}.` } })
      // Notify staff that feedback was received.
      const reviewers = await tx.user.findMany({
        where: { hotelId: spot.hotelId, status: 'ACTIVE', OR: [{ role: 'OWNER' }, { zones: { some: { zoneId: spot.zoneId } } }] },
        select: { id: true, name: true, email: true },
      })
      for (const reviewer of reviewers) {
        const title = low ? `Low rating: ${body.rating} ${body.rating === 1 ? 'star' : 'stars'}` : 'New review received'
        const text = `${spot.name} · ${spot.zone.name} · ${body.rating} out of 5`
        if (!low || spot.hotel.lowAlerts) {
          await tx.notification.create({ data: { hotelId: spot.hotelId, userId: reviewer.id, kind: 'LOW_RATING', title, body: text, reviewId: created.id, createdAt: now } })
        }
        if (low && spot.hotel.lowAlerts && reviewer.email) {
          const alertEmail = lowRatingAlertEmail({ staffName: reviewer.name, rating: body.rating, spotName: spot.name, zoneName: spot.zone.name, reference: created.reference, hotelName: spot.hotel.name, appUrl: ctx.env.appUrl })
          await enqueueJob(tx, 'SEND_EMAIL', {
            to: reviewer.email, subject: alertEmail.subject, body: alertEmail.text, html: alertEmail.html,
            kind: 'low-rating', hotelId: spot.hotelId,
          })
        }
      }
      return created
    })
    res.status(201).json({ reference: review.reference, status: 'New' })
  })

  // System feedback: guests rate the Revanta experience after submitting.
  router.post('/guest/:publicToken/system-feedback', deps.guestLimiter, async (req, res) => {
    const prisma = requirePrisma(ctx)
    const token = z.string().min(4).max(120).parse(req.params.publicToken)
    const body = z.object({ rating: z.coerce.number().int().min(1).max(5), comment: z.string().max(500).optional() }).parse(req.body)
    const spot = await prisma.spot.findUnique({ where: { publicToken: token } })
    if (!spot) throw notFound('This review link is inactive.', 'SPOT_NOT_FOUND')
    if (!spot.active) throw new AppError(409, 'SPOT_CLOSED', 'This feedback link is closed.')
    await prisma.systemFeedback.create({ data: { hotelId: spot.hotelId, spotId: spot.id, rating: body.rating, comment: body.comment?.trim() || null } })
    res.json({ ok: true })
  })

  router.get('/status/:reference', deps.lookupLimiter, async (req, res) => {
    const prisma = requirePrisma(ctx)
    const reference = normalizeReference(z.string().min(4).max(40).parse(req.params.reference))
    const review = await prisma.review.findUnique({ where: { reference }, select: { reference: true, status: true, createdAt: true, readAt: true, resolvedAt: true, resolutionNote: true } })
    if (!review) throw notFound('We could not find a review with this code. Check the code and try again.', 'REVIEW_NOT_FOUND')
    res.json({
      ref: review.reference, status: reviewStatusLabel[review.status],
      createdAt: review.createdAt.getTime(), readAt: review.readAt?.getTime(), resolvedAt: review.resolvedAt?.getTime(),
      resolutionNote: review.resolutionNote ?? undefined,
    })
  })

  return router
}

export const guestHelpers = { writeAudit }
