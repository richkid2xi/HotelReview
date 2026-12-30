import type { RequestHandler } from 'express'
import type { PlatformRole } from '@prisma/client'
import type { Env } from '../config/env.js'
import { getPrisma } from '../lib/prisma.js'
import { forbidden, unauthorized } from '../lib/errors.js'
import type { TokenVerifier } from './auth.js'

export type AuthAdmin = { id: string; email: string; name: string; role: PlatformRole; mfa: boolean }

/**
 * Platform admin auth. Separate from hotel members: the token must map to an active PlatformAdmin row
 * and carry a verified second factor. A hotel user token can never pass this middleware.
 */
export function createRequireAdmin(deps: { env: Env; verifyToken: TokenVerifier }): RequestHandler {
  return async (req, _res, next) => {
    try {
      const header = req.header('authorization') ?? ''
      const match = /^Bearer (.+)$/i.exec(header.trim())
      if (!match) return next(unauthorized('Send an admin access token as a Bearer token.'))
      const user = await deps.verifyToken(match[1].trim()).catch(() => null)
      if (!user) return next(unauthorized('The access token is not valid.'))
      const prisma = getPrisma(deps.env)
      if (!prisma) return next(unauthorized('Admin access is unavailable.'))
      const admin = await prisma.platformAdmin.findUnique({ where: { authUserId: user.id } })
      if (!admin || !admin.active) return next(forbidden('Platform admin access is required.', 'ADMIN_REQUIRED'))
      if (!user.mfa && !admin.mfaEnrolled) return next(forbidden('Two-factor authentication is required for admin access.', 'MFA_REQUIRED'))
      if (!user.mfa) return next(forbidden('Two-factor authentication is required for admin access.', 'MFA_REQUIRED'))
      req.admin = { id: admin.id, email: admin.email, name: admin.name, role: admin.role, mfa: true }
      next()
    } catch (error) {
      next(error)
    }
  }
}
