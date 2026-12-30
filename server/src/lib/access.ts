import type { Prisma, PrismaClient } from '@prisma/client'
import type { Env } from '../config/env.js'
import type { Adapters } from '../adapters/types.js'
import type { Logger } from './logger.js'
import { forbidden, notFound, serviceUnavailable } from './errors.js'
import type { AuthMember } from '../middleware/auth.js'
import { canAccessZone } from '../middleware/permissions.js'
import { isReadOnly } from './billing.js'

export type AppContext = {
  prisma: PrismaClient | null
  adapters: Adapters
  env: Env
  logger: Logger
}

export function requirePrisma(ctx: Pick<AppContext, 'prisma'>): PrismaClient {
  if (!ctx.prisma) throw serviceUnavailable('The database is not configured on this server.', 'DATABASE_NOT_CONFIGURED')
  return ctx.prisma
}

/** All zone ids a member may access. Owners cover every zone of the hotel. */
export async function accessibleZoneIds(prisma: PrismaClient, member: AuthMember): Promise<string[]> {
  if (member.role === 'OWNER') return (await prisma.zone.findMany({ where: { hotelId: member.hotelId }, select: { id: true } })).map(zone => zone.id)
  return [...member.zoneIds]
}

export function assertZoneAccess(member: AuthMember, zoneId: string): void {
  if (!canAccessZone(member, zoneId)) throw forbidden('This zone is outside your access.')
}

export function zoneScopeWhere(member: AuthMember, zoneIds?: string[]): Prisma.ReviewWhereInput {
  if (member.role === 'OWNER') return zoneIds?.length ? { zoneId: { in: zoneIds } } : {}
  return { zoneId: { in: member.zoneIds.filter(id => !zoneIds?.length || zoneIds.includes(id)) } }
}

export async function assertWritable(prisma: PrismaClient, hotelId: string, now = new Date()): Promise<void> {
  const subscription = await prisma.subscription.findUnique({ where: { hotelId } })
  if (isReadOnly(subscription, now.getTime())) throw forbidden('This workspace is read-only. Guests can still submit reviews.', 'READ_ONLY')
}

export type AuditInput = {
  hotelId: string
  actorId?: string | null
  action: string
  target: string
  details?: string
  before?: string
  after?: string
}
export async function writeAudit(client: PrismaClient | Prisma.TransactionClient, input: AuditInput): Promise<void> {
  await client.auditLog.create({
    data: {
      hotelId: input.hotelId, actorId: input.actorId ?? null, action: input.action, target: input.target,
      details: input.details, before: input.before, after: input.after,
    },
  })
}

/** Find one row scoped by hotel, or throw 404. Never allow cross-hotel lookups. */
export async function findScoped<T>(query: Promise<T | null>, message = 'Not found.'): Promise<T> {
  const row = await query
  if (!row) throw notFound(message)
  return row
}

export function cleanText(value: unknown, max = 2000): string | undefined {
  if (typeof value !== 'string') return undefined
  const text = value.trim()
  if (!text) return undefined
  return text.slice(0, max)
}
