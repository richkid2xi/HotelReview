import type { RequestHandler } from 'express'
import type { PrismaClient } from '@prisma/client'
import type { Env } from '../config/env.js'
import { checkDatabase, getPrisma } from '../lib/prisma.js'

/** Health check. Always answers 200, even when the database is missing or down. */
export function createHealthHandler(deps: { env: Env; prisma?: PrismaClient | null }): RequestHandler {
  const startedAt = Date.now()
  return async (_req, res) => {
    const prisma = deps.prisma !== undefined ? deps.prisma : getPrisma(deps.env)
    const connected = await checkDatabase(prisma)
    res.status(200).json({
      status: 'ok',
      service: 'revanta-api',
      version: '0.1.0',
      env: deps.env.nodeEnv,
      uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
      database: connected ? 'connected' : 'not connected',
      time: new Date().toISOString(),
    })
  }
}
