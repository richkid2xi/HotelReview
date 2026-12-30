import { createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'
import type { AuthAdapter, AuthUser, SignInResult } from './types.js'
import { AppError } from '../lib/errors.js'
import type { Logger } from '../lib/logger.js'

const TOKEN_TTL_SECONDS = 12 * 60 * 60

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString('hex')
  const digest = scryptSync(password, salt, 64).toString('hex')
  return `scrypt$${salt}$${digest}`
}

export function verifyPassword(password: string, stored: string): boolean {
  const [scheme, salt, digest] = stored.split('$')
  if (scheme !== 'scrypt' || !salt || !digest) return false
  const actual = scryptSync(password, salt, 64)
  const expected = Buffer.from(digest, 'hex')
  return actual.length === expected.length && timingSafeEqual(actual, expected)
}

type TokenPayload = { sub: string; email: string; exp: number; mfa: boolean; iat: number }

/**
 * Local-only auth adapter. Stores scrypt password hashes and signs HMAC tokens.
 * Used when NODE_ENV !== production and Supabase keys are blank.
 */
export function createLocalAuthAdapter(prisma: PrismaClient, envSecret: string, logger?: Logger): AuthAdapter {
  const secret = envSecret
  const sign = (payload: TokenPayload) => {
    const body = Buffer.from(JSON.stringify(payload)).toString('base64url')
    const sig = createHmac('sha256', secret).update(body).digest('base64url')
    return `${body}.${sig}`
  }
  const tokenFor = (user: { id: string; email: string; isAdmin: boolean; mfa: boolean }) => sign({
    sub: user.id, email: user.email, exp: Math.floor(Date.now() / 1000) + TOKEN_TTL_SECONDS, mfa: user.mfa && user.isAdmin, iat: Date.now(),
  })
  const adapter: AuthAdapter = {
    mode: 'local',
    async signUp({ email, name, password }) {
      const clean = email.trim().toLowerCase()
      const exists = await prisma.localAuthUser.findUnique({ where: { email: clean } })
      if (exists) throw new AppError(409, 'EMAIL_IN_USE', 'This email is already registered.')
      const user = await prisma.localAuthUser.create({ data: { email: clean, name: name.trim(), passwordHash: hashPassword(password) } })
      logger?.info('Local auth user created.', { authUserId: user.id })
      return { authUserId: user.id, token: tokenFor(user) }
    },
    async signIn({ email, password }): Promise<SignInResult | null> {
      const clean = email.trim().toLowerCase()
      const user = await prisma.localAuthUser.findUnique({ where: { email: clean } })
      if (!user || user.bannedAt || !verifyPassword(password, user.passwordHash)) return null
      return { authUserId: user.id, token: tokenFor(user), mfa: Boolean(user.mfa && user.isAdmin) }
    },
    async verifyToken(token): Promise<AuthUser | null> {
      const [body, sig] = token.split('.')
      if (!body || !sig) return null
      const expected = createHmac('sha256', secret).update(body).digest('base64url')
      const a = Buffer.from(sig)
      const b = Buffer.from(expected)
      if (a.length !== b.length || !timingSafeEqual(a, b)) return null
      let payload: TokenPayload
      try { payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as TokenPayload } catch { return null }
      if (!payload?.sub || typeof payload.exp !== 'number' || payload.exp < Math.floor(Date.now() / 1000)) return null
      const user = await prisma.localAuthUser.findUnique({ where: { id: payload.sub } })
      if (!user) return null
      // Banned users are rejected by the membership lookup (403) until they sign in again (401).
      return { id: user.id, email: user.email, mfa: Boolean(payload.mfa && user.isAdmin && user.mfa), iat: typeof payload.iat === 'number' ? payload.iat : 0 }
    },
    async createUser({ email, name, password }) {
      const clean = email.trim().toLowerCase()
      const exists = await prisma.localAuthUser.findUnique({ where: { email: clean } })
      if (exists) throw new AppError(409, 'EMAIL_IN_USE', 'This email is already registered.')
      const user = await prisma.localAuthUser.create({ data: { email: clean, name: name.trim(), passwordHash: hashPassword(password) } })
      return { authUserId: user.id }
    },
    async setPassword(authUserId, password) {
      const result = await prisma.localAuthUser.updateMany({ where: { id: authUserId }, data: { passwordHash: hashPassword(password) } })
      if (!result.count) throw new AppError(404, 'AUTH_USER_NOT_FOUND', 'The sign-in account was not found.')
    },
    async updateEmail(authUserId, email) {
      const clean = email.trim().toLowerCase()
      const existing = await prisma.localAuthUser.findUnique({ where: { email: clean } })
      if (existing && existing.id !== authUserId) throw new AppError(409, 'EMAIL_IN_USE', 'This email is already registered.')
      const result = await prisma.localAuthUser.updateMany({ where: { id: authUserId }, data: { email: clean } })
      if (!result.count) throw new AppError(404, 'AUTH_USER_NOT_FOUND', 'The sign-in account was not found.')
    },
    async requestPasswordReset(email) {
      const clean = email.trim().toLowerCase()
      const user = await prisma.localAuthUser.findUnique({ where: { email: clean } })
      if (!user || user.bannedAt) return null
      const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!?-_'
      const bytes = randomBytes(18)
      const temporaryPassword = Array.from(bytes, value => alphabet[value % alphabet.length]).join('')
      await prisma.localAuthUser.update({ where: { id: user.id }, data: { passwordHash: hashPassword(temporaryPassword) } })
      return { temporaryPassword }
    },
    async resendVerification() {
      return { sent: true }
    },
    async ban(authUserId) {
      await prisma.localAuthUser.updateMany({ where: { id: authUserId }, data: { bannedAt: new Date() } })
    },
    async unban(authUserId) {
      await prisma.localAuthUser.updateMany({ where: { id: authUserId }, data: { bannedAt: null } })
    },
  }
  return adapter
}
