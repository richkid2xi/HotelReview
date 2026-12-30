import type { Request, RequestHandler } from 'express'
import type { AuthMember, Role } from './auth.js'
import { badRequest, forbidden, unauthorized } from '../lib/errors.js'

export type Permission = 'reviews' | 'spots' | 'questions' | 'analytics' | 'team' | 'billing' | 'settings' | 'audit'

const ownerOnly: readonly Permission[] = ['billing', 'settings', 'audit']
const rolePermissions: Record<Role, readonly Permission[]> = {
  OWNER: ['reviews', 'spots', 'questions', 'analytics', 'team', 'billing', 'settings', 'audit'],
  MANAGER: ['reviews', 'spots', 'questions', 'analytics', 'team'],
  STAFF: ['reviews'],
}

/** Roles decide access. There are no permission toggles. Billing, settings and audit are owner only. */
export function can(role: Role, permission: Permission): boolean {
  if (ownerOnly.includes(permission)) return role === 'OWNER'
  return rolePermissions[role].includes(permission)
}

/** Owner covers every zone. Manager and Staff cover only their assigned zones. */
export function canAccessZone(member: Pick<AuthMember, 'role' | 'zoneIds'>, zoneId: string): boolean {
  return member.role === 'OWNER' || member.zoneIds.includes(zoneId)
}

export function requirePermission(permission: Permission): RequestHandler {
  return (req, _res, next) => {
    if (!req.member) return next(unauthorized())
    if (!can(req.member.role, permission)) return next(forbidden())
    next()
  }
}

export function requireRole(...roles: Role[]): RequestHandler {
  return (req, _res, next) => {
    if (!req.member) return next(unauthorized())
    if (!roles.includes(req.member.role)) return next(forbidden())
    next()
  }
}

/** Check that the member can access the zone returned by `extract`. Owner passes every zone. */
export function requireZoneScope(extract: (req: Request) => string | undefined): RequestHandler {
  return (req, _res, next) => {
    if (!req.member) return next(unauthorized())
    const zoneId = extract(req)
    if (!zoneId) return next(badRequest('A zone is required for this action.', 'ZONE_REQUIRED'))
    if (!canAccessZone(req.member, zoneId)) return next(forbidden('This zone is outside your access.'))
    next()
  }
}
