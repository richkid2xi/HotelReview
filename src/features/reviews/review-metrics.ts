import type { Review } from '../../../shared/models'

export const isLowRating = (rating: number) => rating <= 3

export function anchorReview(review: Review): Review {
  const date = new Date()
  date.setDate(date.getDate() - review.day)
  if (review.day) date.setHours(12, 0, 0, 0)
  const age = parseInt(review.time ?? '', 10) || 0
  return { ...review, createdAt: +date - age * (review.time?.endsWith('h') ? 3600000 : 60000) }
}
export function withCurrentDay(review: Review): Review {
  if (review.createdAt === undefined) return review
  const calendarDay = (date: Date) => Date.UTC(date.getFullYear(), date.getMonth(), date.getDate())
  const now = Date.now()
  const age = Math.max(0, now - review.createdAt)
  const day = Math.max(0, Math.round((calendarDay(new Date(now)) - calendarDay(new Date(review.createdAt))) / 86400000))
  return { ...review, day, time: day ? undefined : age < 60000 ? 'Now' : age < 3600000 ? `${Math.floor(age / 60000)}m` : `${Math.floor(age / 3600000)}h` }
}
const praiseAnswer = (review: Review) => review.answers.find(answer => /went well/i.test(answer.prompt))
const problemAnswer = (review: Review) => review.answers.find(answer => /went wrong/i.test(answer.prompt))
export const insightKey = (review: Review) => {
  const answer = review.rating >= 4 ? praiseAnswer(review) : problemAnswer(review)
  return (answer?.value ?? review.comment).trim().toLowerCase()
}
export function rankInsights(reviews: Review[], praise: boolean) {
  const groups = new Map<string, { key: string; name: string; count: number }>()
  for (const review of reviews) {
    if (praise ? review.rating < 4 : review.rating > 3) continue
    const answer = praise ? praiseAnswer(review) : problemAnswer(review)
    const name = (answer?.value ?? review.comment).trim()
    if (!name) continue
    const key = name.toLowerCase()
    const previous = groups.get(key)
    groups.set(key, { key, name, count: (previous?.count ?? 0) + 1 })
  }
  return [...groups.values()].sort((a, b) => b.count - a.count)
}
export const mean = (reviews: Review[]) => reviews.length ? reviews.reduce((sum, r) => sum + r.rating, 0) / reviews.length : 0
export const formatDate = (day: number, long = false) => {
  const date = new Date()
  date.setDate(date.getDate() - day)
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', ...(long ? { weekday: 'short' } : {}) }).format(date)
}
export const reviewTime = (review: Review) => review.time ?? (review.day === 0 ? 'Today' : `${review.day}d`)
