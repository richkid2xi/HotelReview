import type { BillingState, Cycle, Plan } from '../../../shared/models'

export const plans = {
  Starter: { price: 250, spots: 15 },
  Growth: { price: 550, spots: 50 },
  Pro: { price: 1200, spots: 150 },
} as const
export const planNames = Object.keys(plans) as Plan[]
export const recommendPlan = (spots: number) => planNames.find(plan => spots <= plans[plan].spots)
export const cedis = (value: number) => `GH₵${value.toLocaleString('en-GH')}`
export const planPrice = (plan: Plan, cycle: Cycle) => plans[plan].price * (cycle === 'Yearly' ? 10 : 1)
export const dayMs = 86_400_000
export type BillingStage = 'Trial' | 'Active' | 'Past due' | 'Read-only'
export function billingStatus(state: BillingState, now: number) {
  const unpaid = (end: number, trial: boolean) => {
    if (now <= end) return trial
      ? { stage: 'Trial' as BillingStage, locked: false, activeTrial: true, trialDays: Math.max(0, Math.ceil((end - now) / dayMs)), paymentDays: null as number | null, graceDays: null as number | null }
      : { stage: 'Active' as BillingStage, locked: false, activeTrial: false, trialDays: null as number | null, paymentDays: Math.ceil((end - now) / dayMs), graceDays: null as number | null }
    const overdueDays = Math.floor((now - end) / dayMs)
    const grace = 7 - overdueDays
    if (grace > 0) return { stage: 'Past due' as BillingStage, locked: false, activeTrial: false, trialDays: trial ? 0 : null, paymentDays: trial ? null : -overdueDays, graceDays: grace }
    return { stage: 'Read-only' as BillingStage, locked: true, activeTrial: false, trialDays: trial ? 0 : null, paymentDays: trial ? null : -overdueDays, graceDays: 0 }
  }
  if (state.manualLock) return { stage: 'Read-only' as BillingStage, locked: true, activeTrial: false, trialDays: null as number | null, paymentDays: null as number | null, graceDays: 0 as number | null }
  if (state.paidUntil) return unpaid(state.paidUntil, false)
  if (state.trialEnds) return unpaid(state.trialEnds, true)
  return { stage: 'Active' as BillingStage, locked: false, activeTrial: false, trialDays: null as number | null, paymentDays: null as number | null, graceDays: null as number | null }
}
/** Spot limits only block new spots. During a trial the Growth limit applies. */
export function spotLimit(state: BillingState, status: ReturnType<typeof billingStatus>) {
  if (state.custom) return Infinity
  return status.activeTrial ? plans.Growth.spots : state.plan === 'Pro' ? plans.Pro.spots : plans[state.plan].spots
}
