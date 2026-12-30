import type { PrismaClient } from '@prisma/client'
import type { Store } from 'express-rate-limit'
import { Prisma } from '@prisma/client'

/** Shared rate-limit counters stored in Postgres, so several API instances see the same limits. */
export class PrismaRateLimitStore implements Store {
  prefix: string
  windowMs: number
  private prisma: PrismaClient
  private touchedKeys = new Set<string>()

  constructor(prisma: PrismaClient, prefix: string, windowMs: number) {
    this.prisma = prisma
    this.prefix = prefix
    this.windowMs = windowMs
  }

  init(options: { windowMs?: number }): void {
    if (options.windowMs) this.windowMs = options.windowMs
  }

  async increment(key: string): Promise<{ totalHits: number; resetTime: Date | undefined }> {
    const fullKey = `${this.prefix}:${key}`
    const expiresAt = new Date(Date.now() + this.windowMs)
    this.touchedKeys.add(fullKey)
    const rows = await this.prisma.$queryRaw<{ count: number; expiresAt: Date }[]>`
      INSERT INTO "RateLimit" ("key", "count", "expiresAt")
      VALUES (${fullKey}, 1, ${expiresAt})
      ON CONFLICT ("key") DO UPDATE SET
        "count" = CASE WHEN "RateLimit"."expiresAt" <= NOW() THEN 1 ELSE "RateLimit"."count" + 1 END,
        "expiresAt" = CASE WHEN "RateLimit"."expiresAt" <= NOW() THEN EXCLUDED."expiresAt" ELSE "RateLimit"."expiresAt" END
      RETURNING "count", "expiresAt" AS "expiresAt"`
    const row = rows[0]
    return { totalHits: row?.count ?? 1, resetTime: row?.expiresAt ? new Date(row.expiresAt) : expiresAt }
  }

  async decrement(key: string): Promise<void> {
    const fullKey = `${this.prefix}:${key}`
    await this.prisma.$executeRaw(Prisma.sql`UPDATE "RateLimit" SET "count" = GREATEST("count" - 1, 0) WHERE "key" = ${fullKey}`)
  }

  async resetKey(key: string): Promise<void> {
    const fullKey = `${this.prefix}:${key}`
    this.touchedKeys.delete(fullKey)
    await this.prisma.$executeRaw(Prisma.sql`DELETE FROM "RateLimit" WHERE "key" = ${fullKey}`)
  }

  async resetAll(): Promise<void> {
    await this.prisma.$executeRaw(Prisma.sql`DELETE FROM "RateLimit" WHERE "key" LIKE ${`${this.prefix}:%`}`)
    this.touchedKeys.clear()
  }

  shutdown(): void { /* nothing to close */ }
}

export async function clearExpiredRateLimits(prisma: PrismaClient): Promise<void> {
  await prisma.$executeRaw(Prisma.sql`DELETE FROM "RateLimit" WHERE "expiresAt" <= NOW()`)
}
