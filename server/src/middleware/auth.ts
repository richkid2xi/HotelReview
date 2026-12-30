import type { RequestHandler } from 'express'
import { createClient } from '@supabase/supabase-js'
import type { Env } from '../config/env.js'
import { getPrisma } from '../lib/prisma.js'
import { badRequest, forbidden, unauthorized } from '../lib/errors.js'
import type { Logger } from '../lib/logger.js'
import { silentLogger } from '../lib/logger.js'

export type Role = 'OWNER' | 'MANAGER' | 'STAFF'
export type MemberStatus = 'INVITED' | 'ACTIVE' | 'DEACTIVATED' | 'ARCHIVED'
export type AuthMember = {
  id: string
  hotelId: string
  authUserId: string | null
  role: Role
  status: MemberStatus
  name: string
  email: string
  phone?: string | null
  zoneIds: string[]
  firstLogin?: boolean
  sessionsRevokedAt?: number | null
}
export type TokenVerifier = (token: string) => Promise<{ id: string; email?: string; mfa?: boolean; iat?: number } | null>
export type MemberLoader = (authUserId: string, hotelId?: string) => Promise<AuthMember | null>

/** Verify a Supabase access token with the project's Auth server. */
export function createSupabaseVerifier(env: Env): TokenVerifier {
  let client: ReturnType<typeof createClient> | null = null
  return async token => {
    if (!env.supabaseUrl || !env.supabaseAnonKey) return null
    client ??= createClient(env.supabaseUrl, env.supabaseAnonKey, { auth: { persistSession: false, autoRefreshToken: false } })
    const { data, error } = await client.auth.getUser(token)
    if (error || !data.user) return null
    try {
      const claims = JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8')) as { iat?: number }
      return { id: data.user.id, iat: typeof claims.iat === 'number' ? claims.iat * 1000 : undefined }
    } catch { return { id: data.user.id } }
  }
}

/** Load the active membership for an auth user. Uses x-hotel-id when a user belongs to more than one hotel. */
export function createMemberLoader(env: Pick<Env, 'databaseUrl'>): MemberLoader {
  return async (authUserId, hotelId) => {
    const prisma = getPrisma(env)
    if (!prisma) return null
    const rows = (await prisma.user.findMany({
      where: { authUserId, status: { in: ['ACTIVE', 'INVITED'] }, ...(hotelId ? { hotelId } : {}) },
      include: { zones: { select: { zoneId: true } } },
      orderBy: { createdAt: 'asc' },
      take: 2,
    })).filter(row => row.status === 'ACTIVE' || row.firstLogin)
    if (!rows.length) return null
    if (!hotelId && rows.length > 1) return null
    const row = rows[0]
    return {
      id: row.id, hotelId: row.hotelId, authUserId, role: row.role, status: row.status,
      name: row.name, email: row.email, phone: row.phone, zoneIds: row.zones.map(zone => zone.zoneId), firstLogin: row.firstLogin,
      sessionsRevokedAt: row.sessionsRevokedAt?.getTime() ?? null,
    }
  }
}

export type AuthDeps = {
  env: Env
  verifyToken?: TokenVerifier
  loadMember?: MemberLoader
  logger?: Logger
}

export function createRequireAuth(deps: AuthDeps): RequestHandler {
  const verify = deps.verifyToken ?? createSupabaseVerifier(deps.env)
  const load = deps.loadMember ?? createMemberLoader(deps.env)
  const log = deps.logger ?? silentLogger
  return async (req, _res, next) => {
    try {
      const header = req.header('authorization') ?? ''
      const match = /^Bearer (.+)$/i.exec(header.trim())
      if (!match) return next(unauthorized('Send an access token as a Bearer token.'))
      const token = match[1].trim()
      if (!token) return next(unauthorized())
      const user = await verify(token).catch(error => {
        log.warn('Token verification failed.', { error: error instanceof Error ? error.message : 'unknown' })
        return null
      })
      if (!user) return next(unauthorized('The access token is not valid.'))
      const hotelId = req.header('x-hotel-id')?.trim() || undefined
      if (hotelId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(hotelId)) {
        return next(badRequest('The x-hotel-id header is not a valid hotel id.', 'INVALID_HOTEL_HEADER'))
      }
      const member = await load(user.id, hotelId)
      if (!member) return next(forbidden('No active membership was found for this account.'))
      if (member.sessionsRevokedAt && (user.iat ?? 0) < member.sessionsRevokedAt) {
        return next(unauthorized('Your session was revoked. Sign in again.', 'SESSION_REVOKED'))
      }
      req.member = member
      req.authUser = { id: user.id, mfa: Boolean(user.mfa) }
      next()
    } catch (error) {
      next(error)
    }
  }
}

/** Blocks invited members until they replace their temporary password. */
export const requirePasswordChanged: RequestHandler = (req, _res, next) => {
  if (!req.member) return next(unauthorized())
  if (req.member.firstLogin) return next(forbidden('Change your temporary password before using the workspace.', 'PASSWORD_CHANGE_REQUIRED'))
  next()
}
