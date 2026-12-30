import express from 'express'
import { timingSafeEqual } from 'node:crypto'
import type { Express, RequestHandler } from 'express'
import cors from 'cors'
import helmet from 'helmet'
import type { PrismaClient } from '@prisma/client'
import { env as defaultEnv } from './config/env.js'
import type { Env } from './config/env.js'
import type { Adapters } from './adapters/types.js'
import { buildAdapters } from './adapters/index.js'
import { createLogger } from './lib/logger.js'
import { getPrisma } from './lib/prisma.js'
import { runJobs } from './lib/jobs.js'
import { serviceUnavailable, unauthorized } from './lib/errors.js'
import type { AppContext } from './lib/access.js'
import type { MemberLoader, TokenVerifier } from './middleware/auth.js'
import { createRequireAuth } from './middleware/auth.js'
import { createErrorHandler, notFoundHandler } from './middleware/errors.js'
import { createRateLimiters } from './middleware/rateLimit.js'
import type { RateLimiters } from './middleware/rateLimit.js'
import { createRequestLogger } from './middleware/requestLogger.js'
import { createHealthHandler } from './routes/health.js'
import { createApiRouter } from './routes/index.js'
import { fakeCheckoutHandler, handlePaystackWebhook } from './routes/billing.js'
import swaggerUi from 'swagger-ui-express'

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a)
  const right = Buffer.from(b)
  return left.length === right.length && timingSafeEqual(left, right)
}

function collectRoutes(stack: any[], prefix = ''): { method: string; path: string }[] {
  const out: { method: string; path: string }[] = []
  for (const layer of stack || []) {
    if (layer.route) {
      const rp = layer.route.path === '/' ? '' : layer.route.path
      const routePath = (prefix + rp).replace(/\/+/g, '/') || '/'
      for (const method of Object.keys(layer.route.methods || {})) {
        out.push({ method: method.toUpperCase(), path: routePath || '/' })
      }
    } else if (layer.name === 'router' && layer.handle && layer.handle.stack) {
      const mount = typeof layer.rawPath === 'string' ? layer.rawPath : ''
      const cleanMount = mount === '/' ? '' : (mount.endsWith('/') && mount.length > 1 ? mount.slice(0, -1) : mount)
      const nextPrefix = (prefix + cleanMount).replace(/\/+/g, '/') || ''
      out.push(...collectRoutes(layer.handle.stack, nextPrefix))
    }
  }
  return out
}

export function buildSwaggerSpec(app: any, serverUrl: string): any {
  const stack = app._router ? app._router.stack : (app.router ? app.router.stack : [])
  const routes = collectRoutes(stack, '')
  const paths: Record<string, any> = {}
  const publicPath = (path: string) => path === '/' || path === '/api' || path === '/health' || path === '/api/health' || path === '/api/billing/fake-checkout' || path.startsWith('/api/auth/') || path.startsWith('/api/guest/') || path.startsWith('/api/status/') || path.startsWith('/api/webhooks/') || path.startsWith('/api/internal/')
  for (const r of routes) {
    // Convert Express :param to OpenAPI {param}
    const openPath = r.path.replace(/:([A-Za-z_][\w]*)/g, '{$1}')
    if (!paths[openPath]) paths[openPath] = {}
    const params = [...openPath.matchAll(/\{([^}]+)\}/g)].map(match => ({ name: match[1], in: 'path', required: true, schema: { type: 'string' } }))
    const segment = r.path.split('/').filter(Boolean)[1] ?? 'general'
    const method = r.method.toLowerCase()
    paths[openPath][method] = {
      tags: [segment],
      summary: `${r.method} ${r.path}`,
      ...(params.length ? { parameters: params } : {}),
      ...(!publicPath(r.path) ? { security: [{ bearerAuth: [] }] } : {}),
      ...(method !== 'get' && method !== 'delete' && !publicPath(r.path) ? { requestBody: { required: false, content: { 'application/json': { schema: { type: 'object' } } } } } : {}),
      responses: { '200': { description: 'OK' }, ...(!publicPath(r.path) ? { '401': { description: 'Missing or invalid access token.' } } : {}) },
    }
  }
  return {
    openapi: '3.0.0',
    info: { title: 'Revanta API', version: '1.0.0', description: 'Revanta hotel review API. Send the access token as a Bearer token for protected routes.' },
    servers: [{ url: serverUrl }],
    components: { securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } } },
    paths,
  }
}

export type AppDeps = {
  env?: Env
  verifyToken?: TokenVerifier
  loadMember?: MemberLoader
  prisma?: PrismaClient | null
  adapters?: Adapters
  rateLimits?: Partial<{ general: number; auth: number; guest: number; lookup: number }>
  autoRunJobs?: boolean
}

export function createApp(deps: AppDeps = {}): Express {
  const config = deps.env ?? defaultEnv
  const logger = createLogger(config.logLevel)
  const prisma = deps.prisma !== undefined ? deps.prisma : getPrisma(config)
  const adapters = deps.adapters ?? buildAdapters(config, prisma, logger)
  const ctx: AppContext = { prisma, adapters, env: config, logger }
  const app = express()
  const running = { jobs: false }

  app.disable('x-powered-by')
  app.set('trust proxy', 1)
  app.use(createRequestLogger(logger))

  // Run queued jobs shortly after a response finishes (development and self-hosted). Production also has the cron endpoint/script.
  if (config.nodeEnv !== 'test' && prisma && deps.autoRunJobs !== false) {
    const db = prisma
    app.use((_req, res, next) => {
      res.on('finish', () => {
        if (running.jobs) return
        running.jobs = true
        const timer = setTimeout(() => {
          runJobs({ ...ctx, prisma: db }, { limit: 10 })
            .catch(error => logger.warn('Background job run failed.', { message: error instanceof Error ? error.message : 'unknown' }))
            .finally(() => { running.jobs = false })
        }, 30)
        timer.unref?.()
      })
      next()
    })
  }

  app.use(helmet())
  app.use(cors({
    origin(origin, callback) {
      if (!origin || config.corsOrigins.includes('*') || config.corsOrigins.includes(origin)) return callback(null, true)
      return callback(null, false)
    },
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'x-hotel-id', 'x-request-id', 'x-device-id', 'x-job-token', 'x-paystack-signature'],
    maxAge: 600,
  }))
  app.use(express.json({
    limit: '4mb',
    verify: (req, _res, buf) => { (req as express.Request & { rawBody?: Buffer }).rawBody = Buffer.from(buf) },
  }))

  const health = createHealthHandler({ env: config, prisma })
  app.get('/health', health)
  app.get('/api/health', health)

  // Public fake checkout page (only answers in local fake payment mode).
  app.get('/api/billing/fake-checkout', fakeCheckoutHandler(ctx))

  // Paystack webhook: raw body was captured by express.json verify; verify HMAC before any processing.
  app.post('/api/webhooks/paystack', async (req, res, next) => {
    try {
      if (!prisma) throw serviceUnavailable('The database is not configured on this server.', 'DATABASE_NOT_CONFIGURED')
      const raw = req.rawBody ?? Buffer.from(JSON.stringify(req.body ?? {}))
      const result = await handlePaystackWebhook({ ...ctx, prisma }, raw, req.header('x-paystack-signature'))
      res.json(result)
    } catch (error) { next(error) }
  })

  // Scheduled job runner endpoint (cron). Token is required in production.
  const runJobsEndpoint: RequestHandler = async (req, res) => {
    const provided = req.header('x-job-token') || (typeof req.query.token === 'string' ? req.query.token : '')
    if (config.jobRunnerToken) {
      if (!provided || !safeEqual(provided, config.jobRunnerToken)) throw unauthorized('Invalid job runner token.', 'INVALID_JOB_TOKEN')
    } else if (config.isProduction) {
      throw serviceUnavailable('The job runner token is not configured.', 'JOB_RUNNER_NOT_CONFIGURED')
    }
    if (!prisma) { res.json({ processed: 0, done: 0, failed: 0, retried: 0 }); return }
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 25))
    res.json(await runJobs({ ...ctx, prisma }, { limit }))
  }
  app.get('/api/internal/run-jobs', runJobsEndpoint)
  app.post('/api/internal/run-jobs', runJobsEndpoint)

  const limiters: RateLimiters = createRateLimiters(config, prisma, deps.rateLimits)
  const verifyToken: TokenVerifier = deps.verifyToken ?? (async token => adapters.auth.verifyToken(token))
  const requireAuth = createRequireAuth({ env: config, verifyToken, loadMember: deps.loadMember, logger })
  app.use('/api', limiters.general)
  app.use('/api', createApiRouter(ctx, { requireAuth, verifyToken, limiters }))

  // API docs and the OpenAPI JSON are available in every environment.
  const swaggerSpec = buildSwaggerSpec(app, config.publicApiUrl)
  const docsOptions = { customSiteTitle: 'Revanta API docs', swaggerOptions: { persistAuthorization: true } }
  app.get('/api/docs.json', (_req, res) => { res.json(swaggerSpec) })
  app.use('/api/docs', swaggerUi.serve, swaggerUi.setup(swaggerSpec, docsOptions))
  app.use('/docs', swaggerUi.serve, swaggerUi.setup(swaggerSpec, docsOptions))
  app.use(notFoundHandler)
  app.use(createErrorHandler(logger, prisma))
  return app
}
