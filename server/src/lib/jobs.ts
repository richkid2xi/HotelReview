import { Prisma, type Job, type PrismaClient } from '@prisma/client'
import type { AppContext } from './access.js'
import { addDays, billingInfo, DAY_MS } from './billing.js'
import { reminderEmail } from './email-templates.js'
import { planLimits } from './billing.js'

export type JobPayload = Record<string, unknown>

type Context = Pick<AppContext, 'prisma' | 'adapters' | 'env' | 'logger'> & { prisma: PrismaClient }

export async function enqueueJob(
  prisma: PrismaClient | Prisma.TransactionClient,
  kind: string,
  payload: JobPayload,
  options: { runAt?: Date; maxAttempts?: number } = {},
): Promise<Job> {
  return prisma.job.create({ data: { kind, payload: payload as Prisma.InputJsonValue, runAt: options.runAt ?? new Date(), maxAttempts: options.maxAttempts ?? 5 } })
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : 'Unknown error').slice(0, 500)

/** Run due jobs in the retryable Job table. Uses SKIP LOCKED so parallel runners do not double-send. */
export async function runJobs(ctx: Context, options: { limit?: number; kind?: string } = {}): Promise<{ processed: number; done: number; failed: number; retried: number }> {
  const limit = options.limit ?? 20
  const result = { processed: 0, done: 0, failed: 0, retried: 0 }
  for (let i = 0; i < limit; i++) {
    const claimed = await ctx.prisma.$queryRaw<Job[]>`
      UPDATE "Job" SET "status" = 'RUNNING'::"JobStatus", "lockedAt" = NOW(), "attempts" = "attempts" + 1, "updatedAt" = NOW()
      WHERE "id" = (
        SELECT "id" FROM "Job"
        WHERE "status" = 'PENDING'::"JobStatus" AND "runAt" <= NOW()
          ${options.kind ? Prisma.sql`AND "kind" = ${options.kind}` : Prisma.empty}
        ORDER BY "runAt" ASC LIMIT 1 FOR UPDATE SKIP LOCKED
      )
      RETURNING *`
    const job = claimed[0]
    if (!job) break
    result.processed++
    try {
      await runJob(ctx, job)
      await ctx.prisma.job.update({ where: { id: job.id }, data: { status: 'DONE', lastError: null, lockedAt: null } })
      result.done++
    } catch (error) {
      const message = errorText(error)
      if (job.attempts >= job.maxAttempts) {
        await ctx.prisma.job.update({ where: { id: job.id }, data: { status: 'FAILED', lastError: message, lockedAt: null } })
        result.failed++
      } else {
        const backoff = Math.min(3_600_000, 30_000 * 2 ** Math.max(0, job.attempts - 1))
        await ctx.prisma.job.update({ where: { id: job.id }, data: { status: 'PENDING', lastError: message, lockedAt: null, runAt: new Date(Date.now() + backoff) } })
        result.retried++
      }
      ctx.logger.warn('Job failed.', { jobId: job.id, kind: job.kind, attempts: job.attempts, message })
    }
  }
  return result
}

export async function runJob(ctx: Context, job: Pick<Job, 'id' | 'kind' | 'payload'>): Promise<void> {
  const payload = (job.payload ?? {}) as Record<string, unknown>
  switch (job.kind) {
    case 'SEND_EMAIL': {
      await ctx.adapters.email.send({
        to: String(payload.to), subject: typeof payload.subject === 'string' ? payload.subject : undefined,
        body: String(payload.body ?? ''), html: typeof payload.html === 'string' ? payload.html : undefined, kind: String(payload.kind ?? 'generic'), hotelId: typeof payload.hotelId === 'string' ? payload.hotelId : undefined,
      })
      return
    }
    case 'SEND_SMS': {
      await ctx.adapters.sms.send({
        to: String(payload.to), body: String(payload.body ?? ''), kind: String(payload.kind ?? 'generic'),
        hotelId: typeof payload.hotelId === 'string' ? payload.hotelId : undefined,
      })
      return
    }
    case 'DELIVER_REMINDER': {
      const reminder = await ctx.prisma.reminder.findUnique({ where: { id: String(payload.reminderId) } })
      if (!reminder) return
      if (reminder.status === 'SENT') return
      try {
        if (reminder.channel === 'EMAIL') {
          const email = reminderEmail({ hotelName: reminder.recipient, subject: reminder.subject ?? 'Revanta', body: reminder.body, appUrl: ctx.env.appUrl })
          await ctx.adapters.email.send({ to: reminder.recipient, subject: email.subject, body: email.text, html: email.html, kind: `reminder:${reminder.kind}`, hotelId: reminder.hotelId })
        }
        else await ctx.adapters.sms.send({ to: reminder.recipient, body: reminder.body, kind: `reminder:${reminder.kind}`, hotelId: reminder.hotelId })
        await ctx.prisma.reminder.update({ where: { id: reminder.id }, data: { status: 'SENT', sentAt: new Date(), error: null } })
      } catch (error) {
        await ctx.prisma.reminder.update({ where: { id: reminder.id }, data: { status: 'FAILED', error: errorText(error) } })
        throw error
      }
      return
    }
    case 'REMINDERS_SCAN': {
      await scanAndQueueReminders(ctx)
      return
    }
    case 'AI_SUMMARY': {
      const key = String(payload.key)
      const summary = await ctx.adapters.ai.summarize(payload.input as Parameters<typeof ctx.adapters.ai.summarize>[0])
      const expiresAt = new Date(Date.now() + 7 * DAY_MS)
      await ctx.prisma.cacheEntry.upsert({
        where: { key },
        create: { key, value: { ...summary, generatedAt: new Date().toISOString() }, expiresAt },
        update: { value: { ...summary, generatedAt: new Date().toISOString() }, expiresAt },
      })
      return
    }
    default:
      throw new Error(`Unknown job kind: ${job.kind}`)
  }
}

// ---------- Reminders ----------

const REMINDER_STAGES = [
  { key: 'd14', daysBefore: 14, kind: 'TRIAL_EXPIRING' as const },
  { key: 'd7', daysBefore: 7, kind: 'TRIAL_EXPIRING' as const },
  { key: 'd3', daysBefore: 3, kind: 'TRIAL_EXPIRING' as const },
  { key: 'd1', daysBefore: 1, kind: 'TRIAL_EXPIRING' as const },
  { key: 'expired', daysBefore: 0, kind: 'PAST_DUE' as const },
  { key: 'locked', daysBefore: -7, kind: 'EXPIRED' as const },
]

export function reminderKindFor(sub: { status: string; trialEndsAt: Date | null; paidUntil: Date | null }): 'TRIAL' | 'PAID' {
  return sub.paidUntil ? 'PAID' : 'TRIAL'
}

export function reminderMessage(hotelName: string, endDate: Date, stage: { daysBefore: number }): { subject: string; body: string } {
  const days = Math.ceil((endDate.getTime() - Date.now()) / DAY_MS)
  if (days > 0) {
    return {
      subject: `Revanta: ${days} ${days === 1 ? 'day' : 'days'} left on your plan`,
      body: `Hello ${hotelName}, your Revanta access ends on ${endDate.toUTCString()}. Renew in Billing to keep your team's tools open. Guests can still send reviews while your workspace is read-only.`,
    }
  }
  if (stage.daysBefore === 0) {
    return {
      subject: 'Revanta: your plan has ended — 7 days of grace left',
      body: `Hello ${hotelName}, your Revanta access ended on ${endDate.toUTCString()}. Your workspace is Past due for 7 days. Pay in Billing to keep full access open. Guests can still send reviews.`,
    }
  }
  return {
    subject: 'Revanta: your workspace is read-only',
    body: `Hello ${hotelName}, your Revanta workspace is now read-only because payment is overdue. Pay in Billing to reopen it. Your data is kept and guests can still send reviews.`,
  }
}

/** Create reminder rows and delivery jobs for all due stages. Dedupe keys stop duplicate sends. */
export async function scanAndQueueReminders(ctx: Context, now = new Date()): Promise<{ created: number; stages: number }> {
  const prisma = ctx.prisma
  const subs = await prisma.subscription.findMany({
    where: { suspendedAt: null },
    include: { hotel: { select: { id: true, name: true, contactEmail: true, phone: true, users: { where: { role: 'OWNER', status: { in: ['ACTIVE', 'INVITED'] } }, select: { email: true, phone: true }, take: 1 } } } },
  })
  let created = 0
  for (const sub of subs) {
    const end = sub.paidUntil ?? sub.trialEndsAt
    if (!end) continue
    const info = billingInfo(sub, now.getTime())
    if (info.stage === 'Active' && !sub.paidUntil && sub.status === 'TRIAL') {
      // Trial still has time; only send when it enters a stage window.
    }
    const daysLeft = Math.ceil((end.getTime() - now.getTime()) / DAY_MS)
    const overdueDays = Math.floor((now.getTime() - end.getTime()) / DAY_MS)
    let stage: (typeof REMINDER_STAGES)[number] | undefined
    if (daysLeft > 0) stage = REMINDER_STAGES.find(item => item.key !== 'expired' && item.key !== 'locked' && item.daysBefore === daysLeft)
    else if (overdueDays === 0) stage = REMINDER_STAGES.find(item => item.key === 'expired')
    else if (overdueDays === 7) stage = REMINDER_STAGES.find(item => item.key === 'locked')
    if (!stage) continue
    const kind = sub.trialEndsAt && !sub.paidUntil ? (stage.daysBefore > 0 ? 'TRIAL_EXPIRING' as const : stage.key === 'expired' ? 'TRIAL_EXPIRED' as const : 'PAST_DUE' as const) : (stage.key === 'expired' ? 'PAST_DUE' as const : stage.key === 'locked' ? 'EXPIRED' as const : stage.daysBefore <= 7 ? 'EXPIRING' as const : 'EXPIRING' as const)
    const email = sub.hotel.contactEmail || sub.hotel.users[0]?.email
    const phone = sub.hotel.phone || sub.hotel.users[0]?.phone
    const message = reminderMessage(sub.hotel.name, end, stage)
    const channels: { channel: 'EMAIL' | 'SMS'; recipient?: string | null; subject?: string; body: string }[] = [
      { channel: 'EMAIL', recipient: email, subject: message.subject, body: message.body },
      { channel: 'SMS', recipient: phone, body: `${message.subject}. ${message.body}`.slice(0, 300) },
    ]
    for (const item of channels) {
      if (!item.recipient) continue
      if (item.channel === 'SMS' && ctx.adapters.sms.mode === 'disabled') continue
      const dedupeKey = `${sub.hotelId}:${end.toISOString()}:${stage.key}:${item.channel}`
      try {
        const reminder = await prisma.reminder.create({
          data: {
            hotelId: sub.hotelId, channel: item.channel, kind, daysBefore: stage.daysBefore, recipient: item.recipient,
            subject: item.subject, body: item.body, status: 'PENDING', dedupeKey,
          },
        })
        await enqueueJob(prisma, 'DELIVER_REMINDER', { reminderId: reminder.id }, { maxAttempts: 5 })
        created++
      } catch (error) {
        if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')) throw error
        // Duplicate stage already recorded: never send twice.
      }
    }
  }
  return { created, stages: subs.length }
}

export async function queueManualReminders(
  ctx: Context,
  input: { hotelIds: string[]; channels: ('EMAIL' | 'SMS')[]; subject?: string; message?: string; requestId: string },
): Promise<{ reminders: unknown[]; skipped: number }> {
  const prisma = ctx.prisma
  const hotels = await prisma.hotel.findMany({
    where: { id: { in: input.hotelIds } },
    include: {
      subscription: true,
      users: { where: { role: 'OWNER', status: { in: ['ACTIVE', 'INVITED'] } }, select: { email: true, phone: true }, take: 1 },
    },
  })
  const reminders: unknown[] = []
  let skipped = 0
  for (const hotel of hotels) {
    const end = hotel.subscription?.paidUntil ?? hotel.subscription?.trialEndsAt ?? null
    const email = hotel.contactEmail || hotel.users[0]?.email
    const phone = hotel.phone || hotel.users[0]?.phone
    const subject = input.subject?.trim() || 'A message from Revanta about your plan'
    const body = input.message?.trim() || `Hello ${hotel.name}, ${end ? `your Revanta access ends on ${end.toUTCString()}. ` : ''}Open Billing in your workspace to renew or review your plan.`
    for (const channel of input.channels) {
      const recipient = channel === 'EMAIL' ? email : phone
      if (!recipient) { skipped++; continue }
      if (channel === 'SMS' && ctx.adapters.sms.mode === 'disabled') { skipped++; continue }
      const dedupeKey = `manual:${input.requestId}:${hotel.id}:${channel}`
      try {
        const reminder = await prisma.reminder.create({
          data: {
            hotelId: hotel.id, channel, kind: 'MANUAL', recipient, subject: channel === 'EMAIL' ? subject : undefined,
            body, status: 'PENDING', dedupeKey,
          },
        })
        await enqueueJob(prisma, 'DELIVER_REMINDER', { reminderId: reminder.id }, { maxAttempts: 5 })
        reminders.push(reminder)
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') { skipped++; continue }
        throw error
      }
    }
  }
  return { reminders, skipped }
}

/** Maximum spots allowed by a subscription plan (used by spot creation). */
export const spotLimit = planLimits
export function defaultTrialEnd(now = new Date()): Date {
  return addDays(now, 30)
}
