import { createHash, randomInt } from 'node:crypto'
import { z } from 'zod'
import type { Prisma, PrismaClient } from '@prisma/client'
import type { AuthMember } from '../middleware/auth.js'
import type { Question } from '../shared-types.js'
import { questionShowValues, questionTypeValues } from '../lib/templates.js'

export const REF_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'

/** RV-XXXX-XXXX using 8 random characters from a 32-char alphabet (40 bits). */
export function generateReference(): string {
  let code = ''
  for (let i = 0; i < 8; i++) code += REF_ALPHABET[randomInt(0, REF_ALPHABET.length)]
  return `RV-${code.slice(0, 4)}-${code.slice(4)}`
}

export function normalizeReference(value: string): string {
  return value.trim().toUpperCase().replace(/\s+/g, '')
}

export function randomToken(bytes = 18): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789'
  let out = ''
  for (let i = 0; i < bytes; i++) out += alphabet[randomInt(0, alphabet.length)]
  return out
}

export function hashDevice(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

export const roleLabel: Record<string, 'Owner' | 'Manager' | 'Staff'> = { OWNER: 'Owner', MANAGER: 'Manager', STAFF: 'Staff' }
export const roleFromLabel: Record<string, 'OWNER' | 'MANAGER' | 'STAFF'> = { Owner: 'OWNER', Manager: 'MANAGER', Staff: 'STAFF' }
export const statusLabel: Record<string, 'Active' | 'Invited' | 'Deactivated' | 'Archived'> = { ACTIVE: 'Active', INVITED: 'Invited', DEACTIVATED: 'Deactivated', ARCHIVED: 'Archived' }
export const statusFromLabel: Record<string, 'ACTIVE' | 'INVITED' | 'DEACTIVATED' | 'ARCHIVED'> = { Active: 'ACTIVE', Invited: 'INVITED', Deactivated: 'DEACTIVATED', Archived: 'ARCHIVED' }
export const reviewStatusLabel: Record<string, 'New' | 'Read' | 'Resolved'> = { NEW: 'New', READ: 'Read', RESOLVED: 'Resolved' }
export const reviewStatusFromLabel: Record<string, 'NEW' | 'READ' | 'RESOLVED'> = { New: 'NEW', Read: 'READ', Resolved: 'RESOLVED' }

export const questionSchema = z.object({
  id: z.string().min(1).max(80),
  text: z.string().min(1).max(300),
  type: z.enum(questionTypeValues as [string, ...string[]]),
  required: z.boolean().default(false),
  options: z.array(z.string().max(80)).max(20).default([]),
  show: z.enum(questionShowValues as [string, ...string[]]).default('Always'),
})
export const questionsSchema = z.array(questionSchema).max(30)
export function parseQuestions(value: unknown): Question[] {
  const parsed = questionsSchema.safeParse(value)
  if (!parsed.success) return []
  return parsed.data as Question[]
}

export type UserWithZones = Prisma.UserGetPayload<{ include: { zones: { select: { zoneId: true } } } }>
export function memberOut(user: UserWithZones) {
  return {
    id: user.id, name: user.name, email: user.email, phone: user.phone ?? undefined,
    role: roleLabel[user.role], zones: user.zones.map(zone => zone.zoneId),
    status: statusLabel[user.status], assignee: user.name.split(/\s+/)[0] ?? user.name,
    firstLogin: user.firstLogin, restoreStatus: user.restoreStatus ? statusLabel[user.restoreStatus] : undefined,
    agreement: user.agreementVersion && user.agreementAcceptedAt ? { version: user.agreementVersion, acceptedAt: user.agreementAcceptedAt.getTime() } : undefined,
    activity: [] as { at: string; label: string; actor: string }[],
    credential: user.firstLogin ? undefined : { salt: '', digest: '' },
  }
}

export function zoneOut(zone: { id: string; name: string }) {
  return { id: zone.id, name: zone.name }
}

export function spotOut(spot: { id: string; zoneId: string; name: string; scans: number; active: boolean; publicToken: string }) {
  return { id: spot.id, zone: spot.zoneId, name: spot.name, scans: spot.scans, active: spot.active, publicToken: spot.publicToken, scanTimes: [] as number[] }
}

export type ReviewRow = Prisma.ReviewGetPayload<{
  include: {
    answers: true
    notes: { include: { author: { select: { name: true } } } }
  }
}>
export function reviewOut(review: ReviewRow, now = Date.now()) {
  return {
    id: review.id, ref: review.reference, guest: review.guestName ?? 'Anonymous', zone: review.zoneId, spotId: review.spotId,
    rating: review.rating, comment: review.comment ?? '', contact: review.contact ?? undefined,
    day: Math.max(0, Math.floor((now - review.createdAt.getTime()) / 86_400_000)), createdAt: review.createdAt.getTime(),
    answers: [...review.answers].sort((a, b) => a.position - b.position).map(answer => ({ prompt: answer.prompt, value: answer.value })),
    status: reviewStatusLabel[review.status], readAt: review.readAt?.getTime(), resolvedAt: review.resolvedAt?.getTime(),
    resolutionNote: review.resolutionNote ?? undefined,
    notes: review.notes.map(note => ({ id: note.id, at: note.createdAt.getTime(), authorId: note.authorId, text: note.body })),
  }
}

export function evidenceAnswers(review: { answers: { prompt: string; value: string }[] }) {
  return review.answers.map(answer => ({ prompt: answer.prompt, value: answer.value }))
}

export function auditOut(row: { id: string; createdAt: Date; action: string; target: string; details: string | null; before: string | null; after: string | null; actor?: { name: string } | null; actorId: string | null }, actorName?: string) {
  return {
    id: row.id, time: row.createdAt.getTime(), user: row.actor?.name ?? actorName ?? 'System', action: row.action,
    item: row.target, details: row.details ?? '', before: row.before ?? undefined, after: row.after ?? undefined,
  }
}

export function parseScopeKey(scopeKey: string): { scope: 'HOTEL' | 'ZONE' | 'SPOT'; zoneId?: string; spotId?: string } | null {
  if (scopeKey === 'hotel') return { scope: 'HOTEL' }
  if (scopeKey.startsWith('zone:')) {
    const zoneId = scopeKey.slice(5)
    return zoneId ? { scope: 'ZONE', zoneId } : null
  }
  if (scopeKey.startsWith('spot:')) {
    const spotId = scopeKey.slice(5)
    return spotId ? { scope: 'SPOT', spotId } : null
  }
  return null
}

export const iso = (date: Date | null | undefined) => date ? date.toISOString() : undefined

export const pageSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
})

export function csvEscape(value: unknown): string {
  const text = value === null || value === undefined ? '' : String(value)
  // Neutralize spreadsheet formulas (CSV injection) before quoting.
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}
export function toCsv(header: string[], rows: unknown[][]): string {
  return [header, ...rows].map(row => row.map(csvEscape).join(',')).join('\r\n') + '\r\n'
}

export function firstName(name: string) {
  return name.trim().split(/\s+/)[0] || name
}

export const ok = { ok: true } as const
export const q = (prisma: PrismaClient) => prisma

/** Find a member's zones (owner gets all hotel zones). */
export async function zoneIdsFor(prisma: PrismaClient, member: AuthMember): Promise<string[]> {
  if (member.role === 'OWNER') return (await prisma.zone.findMany({ where: { hotelId: member.hotelId }, select: { id: true } })).map(zone => zone.id)
  return [...member.zoneIds]
}
