import type { RequestHandler } from 'express'
import type { PlatformRole } from '@prisma/client'
import type { Env } from '../config/env.js'
import { getPrisma } from '../lib/prisma.js'
import { forbidden, unauthorized } from '../lib/errors.js'
import type { TokenVerifier } from './auth.js'

export type AdminPermission =
  | 'overview'
  | 'hotels.read'
  | 'hotels.write'
  | 'billing.read'
  | 'billing.write'
  | 'team.manage'
  | 'access.help'
  | 'support'
  | 'view-as'
  | 'announcements'
  | 'templates'
  | 'abuse'
  | 'health'
  | 'audit.read'
  | 'jobs'

export const allAdminPermissions: AdminPermission[] = [
  'overview', 'hotels.read', 'hotels.write', 'billing.read', 'billing.write', 'team.manage',
  'access.help', 'support', 'view-as', 'announcements', 'templates', 'abuse', 'health', 'audit.read', 'jobs',
]

/** Role defaults. Extra permissions on the admin row are added on top. */
export const adminRolePermissions: Record<PlatformRole, AdminPermission[]> = {
  ADMIN: allAdminPermissions,
  SUPPORT: ['overview', 'hotels.read', 'hotels.write', 'access.help', 'support', 'view-as', 'abuse', 'announcements', 'health'],
  FINANCE: ['overview', 'hotels.read', 'billing.read', 'billing.write', 'health', 'audit.read'],
}

export const adminRoleLabel: Record<string, 'Owner' | 'Support' | 'Finance'> = {
  ADMIN: 'Owner',
  SUPPORT: 'Support',
  FINANCE: 'Finance',
}

export function effectivePermissions(role: PlatformRole, extra: string[] = []): string[] {
  return [...new Set([...adminRolePermissions[role], ...extra])]
}

export type AuthAdmin = {
  id: string
  email: string
  name: string
  role: PlatformRole
  roleLabel: 'Owner' | 'Support' | 'Finance'
  permissions: string[]
  mfa: boolean
}

export function adminCan(admin: Pick<AuthAdmin, 'permissions'>, permission: AdminPermission): boolean {
  return admin.permissions.includes('*') || admin.permissions.includes(permission)
}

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
      if (deps.env.adminMfaRequired && !user.mfa) return next(forbidden('Two-factor authentication is required for admin access.', 'MFA_REQUIRED'))
      req.admin = {
        id: admin.id, email: admin.email, name: admin.name, role: admin.role,
        roleLabel: adminRoleLabel[admin.role] ?? 'Owner',
        permissions: admin.permissions.includes('*') ? ['*'] : effectivePermissions(admin.role, admin.permissions),
        mfa: true,
      }
      next()
    } catch (error) {
      next(error)
    }
  }
}

/** Server-side role check for one admin action. */
export function requireAdminPermission(permission: AdminPermission): RequestHandler {
  return (req, _res, next) => {
    if (!req.admin) return next(unauthorized('Send an admin access token as a Bearer token.'))
    if (!adminCan(req.admin, permission)) return next(forbidden('Your admin role cannot do this.', 'ADMIN_PERMISSION_REQUIRED'))
    next()
  }
}
