import { Router } from 'express'
import type { RequestHandler } from 'express'
import type { AppContext } from '../lib/access.js'
import type { TokenVerifier } from '../middleware/auth.js'
import { requirePasswordChanged } from '../middleware/auth.js'
import { createRequireAdmin } from '../middleware/admin.js'
import { requirePermission } from '../middleware/permissions.js'
import type { RateLimiters } from '../middleware/rateLimit.js'
import { createAuthRouter } from './auth.js'
import { createGuestRouter } from './guest.js'
import { createWorkspaceRouter } from './workspace.js'
import { createReviewsRouter, createNotificationsRouter } from './reviews.js'
import { createSpotsRouter } from './spots.js'
import { createFormsRouter } from './forms.js'
import { createTeamRouter } from './team.js'
import { createSettingsRouter } from './settings.js'
import { createBillingRouter } from './billing.js'
import { createAnalyticsRouter } from './analytics.js'
import { createAuditRouter } from './audit.js'
import { createAdminRouter } from './admin.js'

export type ApiDeps = {
  requireAuth: RequestHandler
  verifyToken: TokenVerifier
  limiters: RateLimiters
}

/** All /api routes. Public routes (auth, guest, status, admin with separate auth) are mounted before hotel member routes. */
export function createApiRouter(ctx: AppContext, deps: ApiDeps): Router {
  const router = Router()
  const { requireAuth, limiters } = deps

  router.get('/', (_req, res) => {
    res.json({ service: 'revanta-api', version: '1.0.0', phase: 8 })
  })

  router.use('/auth', createAuthRouter(ctx, { requireAuth, authLimiter: limiters.auth }))
  router.use('/', createGuestRouter(ctx, { guestLimiter: limiters.guest, lookupLimiter: limiters.lookup }))
  router.use('/admin', createAdminRouter(ctx, { requireAdmin: createRequireAdmin({ env: ctx.env, verifyToken: deps.verifyToken }) }))

  router.get('/me', requireAuth, (req, res) => {
    res.json({ member: req.member })
  })

  // Everything below needs an active member with a changed password.
  const protectedRouter = Router()
  const authGuard: RequestHandler = (req, res, next) => requireAuth(req, res, error => {
    if (error) return next(error)
    return requirePasswordChanged(req, res, next)
  })
  const guarded = (prefixes: string[]): RequestHandler => (req, res, next) => {
    if (prefixes.some(prefix => req.path === prefix || req.path.startsWith(`${prefix}/`))) return authGuard(req, res, next)
    return next()
  }
  protectedRouter.use('/reviews', authGuard, createReviewsRouter(ctx, { requireReviews: requirePermission('reviews') }))
  protectedRouter.use('/notifications', authGuard, createNotificationsRouter(ctx))
  protectedRouter.use('/team', authGuard, createTeamRouter(ctx, { requireTeam: requirePermission('team'), authLimiter: limiters.auth }))
  protectedRouter.use('/settings', authGuard, createSettingsRouter(ctx))
  protectedRouter.use('/billing', authGuard, createBillingRouter(ctx, { requireBilling: requirePermission('billing') }))
  protectedRouter.use('/analytics', authGuard, createAnalyticsRouter(ctx, { requireAnalytics: requirePermission('analytics') }))
  protectedRouter.use('/audit', authGuard, createAuditRouter(ctx, { requireBilling: requirePermission('billing') }))
  protectedRouter.use('/workspace', authGuard, createWorkspaceRouter(ctx))
  protectedRouter.use(guarded(['/zones', '/spots']), createSpotsRouter(ctx, { requirePermission }))
  protectedRouter.use(guarded(['/forms', '/templates']), createFormsRouter(ctx, { requireQuestions: requirePermission('questions') }))
  router.use('/', protectedRouter)

  return router
}
