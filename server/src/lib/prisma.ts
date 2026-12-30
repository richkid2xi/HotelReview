import { PrismaClient } from '@prisma/client'
import type { Env } from '../config/env.js'

let client: PrismaClient | null = null
let clientUrl: string | null = null

/**
 * Return a shared Prisma client, or null when no database URL is configured.
 * The app must stay usable for health checks when the database is missing.
 */
export function getPrisma(env?: Pick<Env, 'databaseUrl'>): PrismaClient | null {
  const url = env ? env.databaseUrl : process.env.DATABASE_URL
  if (!url) return null
  if (client && clientUrl === url) return client
  client = new PrismaClient({ datasources: { db: { url } }, transactionOptions: { maxWait: 10_000, timeout: 30_000 }, log: ['warn', 'error'] })
  clientUrl = url
  return client
}

export async function disconnectPrisma(): Promise<void> {
  if (!client) return
  await client.$disconnect()
  client = null
  clientUrl = null
}

/** True when the database answers SELECT 1 within the timeout. Never throws. */
export async function checkDatabase(prisma: PrismaClient | null, timeoutMs = 1500): Promise<boolean> {
  if (!prisma) return false
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const ping = prisma.$queryRaw`SELECT 1`
    const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('Database check timed out.')), timeoutMs) })
    await Promise.race([ping, timeout])
    return true
  } catch {
    return false
  } finally {
    if (timer) clearTimeout(timer)
  }
}
