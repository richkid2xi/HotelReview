import type { BillingCycle, Plan, Subscription } from '@prisma/client'
import type { Prisma, PrismaClient } from '@prisma/client'

export const DAY_MS = 86_400_000
export const CURRENCY = 'GHS'

export const planLimits: Record<Plan, number> = { STARTER: 15, GROWTH: 50, PRO: 150 }
// Prices in minor units (pesewas). Yearly = 10x monthly.
export const planPricesMinor: Record<Plan, number> = { STARTER: 25_000, GROWTH: 55_000, PRO: 120_000 }
export const planNames: Plan[] = ['STARTER', 'GROWTH', 'PRO']

export function priceMinor(plan: Plan, cycle: BillingCycle): number {
  return planPricesMinor[plan] * (cycle === 'YEARLY' ? 10 : 1)
}

export function addPeriod(from: Date, cycle: BillingCycle): Date {
  const next = new Date(from)
  if (cycle === 'YEARLY') next.setUTCFullYear(next.getUTCFullYear() + 1)
  else next.setUTCMonth(next.getUTCMonth() + 1)
  return next
}

export function addDays(from: Date, days: number): Date {
  return new Date(from.getTime() + days * DAY_MS)
}

export type BillingStageName = 'Trial' | 'Active' | 'Past due' | 'Read-only'
export type BillingInfo = {
  stage: BillingStageName
  locked: boolean
  activeTrial: boolean
  trialDays: number | null
  paymentDays: number | null
  graceDays: number | null
  suspended: boolean
}

type SubLike = Pick<Subscription, 'plan' | 'cycle' | 'status' | 'trialEndsAt' | 'paidUntil' | 'lockedAt' | 'suspendedAt'> | null | undefined

/** Same rules as the preview: trial 30 days > active/past due with 7-day grace > read-only. */
export function billingInfo(sub: SubLike, now = Date.now()): BillingInfo {
  const base = { activeTrial: false, trialDays: null as number | null, paymentDays: null as number | null, graceDays: null as number | null, suspended: false }
  if (!sub) return { ...base, stage: 'Active', locked: false }
  const suspended = Boolean(sub.suspendedAt)
  if (suspended) return { ...base, suspended: true, stage: 'Read-only', locked: true }
  const unpaid = (end: number, trial: boolean): BillingInfo => {
    if (now <= end) return trial
      ? { ...base, stage: 'Trial', locked: false, activeTrial: true, trialDays: Math.max(0, Math.ceil((end - now) / DAY_MS)) }
      : { ...base, stage: 'Active', locked: false, paymentDays: Math.ceil((end - now) / DAY_MS) }
    const overdueDays = Math.floor((now - end) / DAY_MS)
    const grace = 7 - overdueDays
    if (grace > 0) return { ...base, stage: 'Past due', locked: false, activeTrial: false, trialDays: trial ? 0 : null, paymentDays: trial ? null : -overdueDays, graceDays: grace }
    return { ...base, stage: 'Read-only', locked: true, activeTrial: false, trialDays: trial ? 0 : null, paymentDays: trial ? null : -overdueDays, graceDays: 0 }
  }
  if (sub.lockedAt) return { ...base, stage: 'Read-only', locked: true }
  if (sub.paidUntil) return unpaid(sub.paidUntil.getTime(), false)
  if (sub.trialEndsAt && (sub.status === 'TRIAL' || sub.status === 'READ_ONLY')) return unpaid(sub.trialEndsAt.getTime(), true)
  if (sub.status === 'READ_ONLY') return { ...base, stage: 'Read-only', locked: true }
  if (sub.status === 'PAST_DUE') {
    const end = (sub.paidUntil ?? sub.trialEndsAt)?.getTime() ?? now
    return unpaid(end, false)
  }
  return { ...base, stage: 'Active', locked: false, activeTrial: sub.status === 'TRIAL' && Boolean(sub.trialEndsAt && sub.trialEndsAt.getTime() > now) }
}

export function isReadOnly(sub: SubLike, now = Date.now()): boolean {
  return billingInfo(sub, now).locked
}

/**
 * When the workspace is locked, reviews created at or after this instant are locked.
 * Reviews before it stay readable. Returns null when the workspace is not locked.
 */
export function lockedSince(sub: SubLike, now = Date.now()): Date | null {
  if (!sub || !isReadOnly(sub, now)) return null
  if (sub.suspendedAt) return sub.suspendedAt
  if (sub.lockedAt) return sub.lockedAt
  const end = sub.paidUntil ?? sub.trialEndsAt
  if (!end) return new Date(0)
  return new Date(end.getTime() + 7 * DAY_MS)
}

/** Prisma filter that keeps locked reviews out of every hotel-facing query. */
export function visibleReviewWhere(cutoff: Date | null): Prisma.ReviewWhereInput {
  const base: Prisma.ReviewWhereInput = { flagged: false }
  if (!cutoff) return base
  return { ...base, createdAt: { lt: cutoff } }
}

/** True when a review's content must stay hidden from the hotel. */
export function isReviewLocked(review: { createdAt: Date }, cutoff: Date | null): boolean {
  return Boolean(cutoff && review.createdAt.getTime() >= cutoff.getTime())
}

/** Spot limit for a subscription. Trials and active workspaces use the plan limit; trial defaults to Growth. */
export function spotLimitFor(sub: Pick<Subscription, 'plan' | 'status' | 'trialEndsAt'> | null, now = Date.now()): number {
  const onTrial = !sub || (sub.status === 'TRIAL' && Boolean(sub.trialEndsAt && sub.trialEndsAt.getTime() > now))
  return onTrial ? planLimits.GROWTH : planLimits[sub.plan]
}

/** Sync stored status with the stage after time passes or an admin action. */
export async function syncSubscriptionStatus(prisma: PrismaClient, hotelId: string, now = new Date()): Promise<void> {
  const sub = await prisma.subscription.findUnique({ where: { hotelId } })
  if (!sub || sub.suspendedAt) return
  const info = billingInfo(sub, now.getTime())
  const status = info.stage === 'Trial' ? 'TRIAL' : info.stage === 'Read-only' ? 'READ_ONLY' : info.stage === 'Past due' ? 'PAST_DUE' : 'ACTIVE'
  if (sub.status !== status) await prisma.subscription.update({ where: { hotelId }, data: { status } })
}
