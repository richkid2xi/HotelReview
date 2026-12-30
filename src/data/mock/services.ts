import type {
  Answer, FormBody, Forms, Member, Notification, Question, Review, ReviewStatus, Scope, Spot, Template, Zone, ZoneDef,
} from '../../../shared/models'
import { allows, locationsOf, statusOf } from '@/features/team/permissions'
import { formKey, ownForm, publishedQuestions, publishedVersion } from '@/features/questions/forms'
import { cloneQuestions, defaultHotelBody } from '@/features/questions/presets'

const uid = () => crypto.randomUUID()
const promptOf = (zone: Zone) => `How was your experience in ${zone === 'General' ? 'the hotel' : `the ${zone.toLowerCase()}`}?`

function need(actor: Member, permission: Parameters<typeof allows>[1], message = 'You do not have permission to do this.') {
  if (!allows(actor, permission)) throw new Error(message)
}
const byId = <T extends { id: string }>(list: T[], id: string, label: string) => {
  const found = list.find(item => item.id === id)
  if (!found) throw new Error(`${label} not found.`)
  return found
}
const active = (member: Member) => statusOf(member) === 'Active'

export function canSeeNotification(member: Member, item: Notification) {
  if (item.userId) return item.userId === member.id
  if (item.role) return member.role === item.role
  return false
}

/* ---------------- Reference codes ---------------- */

const refAlphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
/** A hard-to-guess code, for example RV-7KQ2-M9XD. Avoids letters and digits that look alike. */
export function makeRef(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8))
  const code = Array.from(bytes, value => refAlphabet[value % refAlphabet.length]).join('')
  return `RV-${code.slice(0, 4)}-${code.slice(4)}`
}
export const normalizeRef = (input: string) => {
  const clean = input.trim().toUpperCase().replace(/[^A-Z0-9]/g, '')
  return clean.startsWith('RV') ? clean : `RV${clean}`
}
export const sameRef = (a: string, b: string) => normalizeRef(a) === normalizeRef(b)

/* ---------------- Forms, templates and versions ---------------- */

/** Questions a guest sees for a spot: the zone's published questions plus the spot's own. */
export function getFormForSpot(forms: Forms, spot: Spot): Question[] {
  return publishedQuestions(forms, { type: 'spot', id: spot.id }, spot)
}
export function getPublishedFormForSpot(forms: Forms, spot: Spot) {
  return publishedVersion(forms, { type: 'spot', id: spot.id }, spot)
}
function validate(body: FormBody) {
  if (!body.questions.length) throw new Error('Add at least one question before publishing.')
  for (const q of body.questions) {
    if (!q.text.trim()) throw new Error('Add text to every question, or delete the empty question.')
    if ((q.type === 'Single choice' || q.type === 'Multiple choice') && q.options.filter(option => option.trim()).length < 2) throw new Error('Choice questions need at least 2 options.')
  }
}
const keepIds = (questions: Question[]): Question[] => questions.map(q => ({ ...q, options: [...q.options] }))
export function saveForm(forms: Forms, scope: Scope, body: FormBody, actor: Member): Forms {
  need(actor, 'questions')
  const key = formKey(scope)
  return { ...forms, [key]: { draft: { questions: keepIds(body.questions) }, published: ownForm(forms, scope)?.published } }
}
/** Publishing creates a new version. Old reviews keep the wording they were answered with. */
export function publishForm(forms: Forms, scope: Scope, body: FormBody, actor: Member, now = Date.now()): { forms: Forms; version: number } {
  need(actor, 'questions')
  validate(body)
  const key = formKey(scope)
  const existing = ownForm(forms, scope)
  const version = (existing?.published?.version ?? 0) + 1
  return {
    version,
    forms: { ...forms, [key]: { draft: { questions: keepIds(body.questions) }, published: { version, questions: keepIds(body.questions), publishedAt: now, publishedBy: actor.name } } },
  }
}
/** Remove a zone or spot form. Zones fall back to the hotel default. Spots fall back to the zone questions. */
export function resetForm(forms: Forms, scope: Scope, actor: Member): Forms {
  need(actor, 'questions')
  if (scope.type === 'hotel') throw new Error('The hotel default form cannot be reset.')
  const next = { ...forms }
  delete next[formKey(scope)]
  return next
}
/** Copy a form to selected spots. */
export function copyForm(forms: Forms, body: FormBody, targetSpotIds: string[], actor: Member, now = Date.now()): Forms {
  need(actor, 'questions')
  validate(body)
  const next = { ...forms }
  for (const spotId of targetSpotIds) {
    const key = formKey({ type: 'spot', id: spotId })
    const version = (next[key]?.published?.version ?? 0) + 1
    next[key] = {
      draft: { questions: keepIds(body.questions) },
      published: { version, questions: keepIds(body.questions), publishedAt: now, publishedBy: actor.name },
    }
  }
  return next
}
export function listTemplates(templates: Template[]) {
  return templates
}
export function saveTemplate(templates: Template[], name: string, questions: Question[], actor: Member): Template[] {
  need(actor, 'questions')
  const clean = name.trim()
  if (!clean) throw new Error('Enter a template name.')
  if (!questions.length) throw new Error('Add at least one question to save a template.')
  const entry: Template = { id: `own-${uid().slice(0, 8)}`, name: clean, questions: cloneQuestions(questions) }
  const index = templates.findIndex(template => !template.builtin && template.name.toLowerCase() === clean.toLowerCase())
  return index < 0 ? [...templates, entry] : templates.map((template, i) => i === index ? { ...entry, id: template.id } : template)
}
export function deleteTemplate(templates: Template[], id: string, actor: Member): Template[] {
  need(actor, 'questions')
  return templates.filter(template => template.builtin || template.id !== id)
}

/* ---------------- Reviews ---------------- */

/** Reviews a member can read: their zones only. */
export function listReviews(reviews: Review[], actor: Member, zones: ZoneDef[]): Review[] {
  if (!allows(actor, 'reviews')) return []
  const places = locationsOf(actor, zones)
  return reviews.filter(review => places.includes(review.zone))
}
export function getReview(reviews: Review[], id: Review['id'], actor: Member, zones: ZoneDef[]): Review {
  if (!allows(actor, 'reviews')) throw new Error('You do not have permission to view reviews.')
  const review = listReviews(reviews, actor, zones).find(item => item.id === id)
  if (!review) throw new Error('Review not found.')
  return review
}
function inScope(reviews: Review[], id: Review['id'], actor: Member, zones: ZoneDef[]) {
  need(actor, 'reviews')
  const review = reviews.find(item => item.id === id)
  if (!review) throw new Error('Review not found.')
  if (!locationsOf(actor, zones).includes(review.zone)) throw new Error('This review is outside your locations.')
  return review
}

export type PublicReview = { ref: string; status: ReviewStatus; rating?: number; zone?: Zone; createdAt?: number; readAt?: number; resolvedAt?: number; resolutionNote?: string }
/** Guest status lookup by reference code. Internal notes, contact details and comments stay private. */
export function lookupReview(reviews: Review[], ref: string): PublicReview | undefined {
  if (!ref.trim()) return undefined
  const review = reviews.find(item => sameRef(item.ref, ref))
  if (!review) return undefined
  return { ref: review.ref, status: review.status, rating: review.rating, zone: review.zone, createdAt: review.createdAt, readAt: review.readAt, resolvedAt: review.resolvedAt, resolutionNote: review.resolutionNote }
}

export type SubmitReviewInput = {
  spot: Spot; rating: number; values: Record<string, string>; comment: string; contact: string;
  existingRefs?: string[]; lowAlerts?: boolean; members?: Member[]; zones?: ZoneDef[]; now?: number;
}
export type SubmitReviewResult = { review: Review; notifications: Notification[] }

/** Creates a review. Feedback is never edited or deleted. Ratings 1-3 trigger an alert. */
export function submitReview(forms: Forms, input: SubmitReviewInput): SubmitReviewResult {
  const now = input.now ?? Date.now()
  if (!input.spot.active) throw new Error('This feedback link is closed.')
  if (input.rating < 1 || input.rating > 5) throw new Error('Choose an overall rating first.')
  const questions = getFormForSpot(forms, input.spot)
  const answers: Answer[] = [{ prompt: promptOf(input.spot.zone), value: `${input.rating} / 5` }]
  for (const question of questions) {
    const raw = (input.values[question.id] ?? '').trim()
    if (!raw) {
      if (question.required) throw new Error(`Answer: ${question.text}`)
      continue
    }
    answers.push({ prompt: question.text, value: question.type === 'Stars' ? `${raw} / 5` : raw })
  }
  const taken = new Set((input.existingRefs ?? []).map(normalizeRef))
  let ref = makeRef()
  for (let i = 0; i < 20 && taken.has(normalizeRef(ref)); i++) ref = makeRef()
  const review: Review = {
    id: now, ref, guest: 'Anonymous', createdAt: now, day: 0, spotId: input.spot.id, zone: input.spot.zone,
    rating: input.rating, comment: input.comment.trim(), contact: input.contact.trim() || undefined, answers,
    status: 'New', notes: [],
  }
  const notifications: Notification[] = []
  if (input.rating <= 3 && input.lowAlerts !== false) {
    const place = input.spot.name ?? input.spot.id
    for (const member of input.members ?? []) {
      if (!active(member) || !allows(member, 'reviews') || !input.zones || !locationsOf(member, input.zones).includes(input.spot.zone)) continue
      notifications.push({
        id: uid(), at: now, kind: 'low-rating', title: `Low rating: ${input.rating} ${input.rating === 1 ? 'star' : 'stars'}`,
        body: `${place} · ${input.spot.zone} · New review needs attention`, email: true, read: false, userId: member.id, reviewId: review.id,
      })
    }
  }
  return { review, notifications }
}

export type ReviewAction = { actor: Member; zones: ZoneDef[]; now?: number }
const stamp = (ctx: ReviewAction) => ctx.now ?? Date.now()
const patchReview = (reviews: Review[], id: Review['id'], patch: (review: Review) => Review): Review[] =>
  reviews.map(review => review.id === id ? patch(review) : review)

/** Mark a New review as Read. */
export function markRead(reviews: Review[], id: Review['id'], ctx: ReviewAction): Review[] {
  inScope(reviews, id, ctx.actor, ctx.zones)
  const found = reviews.find(review => review.id === id)!
  if (found.status !== 'New') return reviews
  return patchReview(reviews, id, review => ({ ...review, status: 'Read', readAt: stamp(ctx) }))
}
/** Resolve a review, with an optional note. */
export function resolveReview(reviews: Review[], id: Review['id'], note: string, ctx: ReviewAction): Review[] {
  inScope(reviews, id, ctx.actor, ctx.zones)
  const now = stamp(ctx)
  return patchReview(reviews, id, review => ({ ...review, status: 'Resolved', readAt: review.readAt ?? now, resolvedAt: now, resolutionNote: note.trim() || undefined }))
}
/** Move a Resolved review back to New (for example when the problem came back). */
export function reopenReview(reviews: Review[], id: Review['id'], ctx: ReviewAction): Review[] {
  inScope(reviews, id, ctx.actor, ctx.zones)
  return patchReview(reviews, id, review => ({ ...review, status: 'New', resolvedAt: undefined, resolutionNote: undefined, readAt: undefined }))
}
/** Add an internal note. Notes are private and never shown to guests. */
export function addNote(reviews: Review[], id: Review['id'], text: string, ctx: ReviewAction): Review[] {
  inScope(reviews, id, ctx.actor, ctx.zones)
  if (!text.trim()) throw new Error('Write a note first.')
  return patchReview(reviews, id, review => ({ ...review, notes: [...review.notes, { id: uid(), at: stamp(ctx), authorId: ctx.actor.id, text: text.trim() }] }))
}

/* ---------------- Team and spots (no hard delete) ---------------- */

export function saveMember(actor: Member, members: Member[], member: Member, zones: ZoneDef[]): Member[] {
  need(actor, 'team')
  const previous = members.find(item => item.id === member.id)
  if (previous && previous.role === 'Owner' && actor.id !== previous.id) throw new Error('Only the owner can change the owner account.')
  if (member.role === 'Owner' && actor.role !== 'Owner') throw new Error('Only an owner can set the owner role.')
  if (previous && previous.role === 'Owner' && member.role !== 'Owner') throw new Error('The owner role cannot be removed here.')
  if (member.role !== 'Owner' && actor.role !== 'Owner' && !member.zones.every(zone => locationsOf(actor, zones).includes(zone))) throw new Error('You can only assign zones you cover.')
  return members.some(item => item.id === member.id) ? members.map(item => item.id === member.id ? member : item) : [...members, member]
}
/** Deactivate or archive: never delete. The member keeps their history. */
export function deactivateMember(members: Member[], memberId: string, next: 'Deactivated' | 'Archived', actor: Member) {
  need(actor, 'team')
  const target = byId(members, memberId, 'Member')
  if (target.role === 'Owner') throw new Error('The owner account cannot be deactivated.')
  return { members: members.map(m => m.id === memberId ? { ...m, status: next, restoreStatus: target.status === 'Deactivated' ? 'Deactivated' : 'Active' } : m) }
}
export function createSpots(spots: Spot[], next: { id: string; zone: Zone; name: string }, actor: Member) {
  need(actor, 'spots')
  if (spots.some(spot => spot.name?.trim().toLowerCase() === next.name.trim().toLowerCase() && spot.zone === next.zone)) throw new Error('A spot with this name already exists in this zone.')
  return [...spots, { id: next.id, zone: next.zone, name: next.name.trim(), active: true, scans: 0, scanTimes: [] }]
}
export function updateSpot(spots: Spot[], spotId: string, patch: Partial<Pick<Spot, 'name' | 'active' | 'zone'>>, actor: Member) {
  need(actor, 'spots')
  return spots.map(spot => spot.id === spotId ? { ...spot, ...patch } : spot)
}
export function updateZone(zones: ZoneDef[], zoneId: string, name: string, actor: Member) {
  need(actor, 'questions')
  const clean = name.trim()
  if (!clean) throw new Error('Enter a zone name.')
  if (zones.some(zone => zone.id !== zoneId && zone.name.toLowerCase() === clean.toLowerCase())) throw new Error('A zone with this name already exists.')
  return zones.map(zone => zone.id === zoneId ? { ...zone, name: clean } : zone)
}
export function addZone(zones: ZoneDef[], name: string, actor: Member) {
  need(actor, 'questions')
  const clean = name.trim()
  if (!clean) throw new Error('Enter a zone name.')
  if (zones.some(zone => zone.name.toLowerCase() === clean.toLowerCase())) throw new Error('A zone with this name already exists.')
  return [...zones, { id: clean, name: clean }]
}

export const defaultQuestionsForHotel = () => defaultHotelBody()
