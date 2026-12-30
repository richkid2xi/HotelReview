import rateLimit from 'express-rate-limit'
import type { RequestHandler } from 'express'
import type { PrismaClient } from '@prisma/client'
import type { Env } from '../config/env.js'
import { PrismaRateLimitStore } from '../lib/rate-limit-store.js'

const limited: RequestHandler = (_req, res) => {
  res.status(429).json({ error: { code: 'RATE_LIMITED', message: 'Too many requests. Try again later.' } })
}

export type RateLimiters = { general: RequestHandler; auth: RequestHandler; guest: RequestHandler; lookup: RequestHandler }

type Limits = { general: number; auth: number; guest: number; lookup: number }
const defaults: Limits = { general: 600, auth: 20, guest: 60, lookup: 60 }

/** IP rate limits backed by Postgres when a database exists (shared across instances). */
export function createRateLimiters(env: Env, prisma: PrismaClient | null = null, overrides: Partial<Limits> = {}): RateLimiters {
  const testing = env.nodeEnv === 'test'
  const limits: Limits = {
    general: overrides.general ?? (testing ? 10_000 : defaults.general),
    auth: overrides.auth ?? (testing ? 10_000 : defaults.auth),
    guest: overrides.guest ?? (testing ? 10_000 : defaults.guest),
    lookup: overrides.lookup ?? (testing ? 10_000 : defaults.lookup),
  }
  const build = (prefix: keyof Limits, windowMs: number, limit: number): RequestHandler => rateLimit({
    windowMs, limit, standardHeaders: 'draft-7', legacyHeaders: false, handler: limited,
    store: prisma ? new PrismaRateLimitStore(prisma, prefix, windowMs) : undefined,
    validate: { xForwardedForHeader: false, trustProxy: false },
  })
  return {
    general: build('general', 15 * 60_000, limits.general),
    auth: build('auth', 15 * 60_000, limits.auth),
    guest: build('guest', 10 * 60_000, limits.guest),
    lookup: build('lookup', 10 * 60_000, limits.lookup),
  }
}
