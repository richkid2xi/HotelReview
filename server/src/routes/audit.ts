import { Router } from 'express'
import type { RequestHandler } from 'express'
import { z } from 'zod'
import type { AppContext } from '../lib/access.js'
import { requirePrisma } from '../lib/access.js'
import { auditOut, toCsv } from './helpers.js'
import type { AuthMember } from '../middleware/auth.js'

const querySchema = z.object({
  q: z.string().trim().max(120).optional(),
  action: z.string().trim().max(80).optional(),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
})

export function createAuditRouter(ctx: AppContext, deps: { requireBilling: RequestHandler }): Router {
  const router = Router()
  const whereFor = (hotelId: string, filters: z.infer<typeof querySchema>) => ({
    hotelId,
    ...(filters.action ? { action: { equals: filters.action, mode: 'insensitive' as const } } : {}),
    ...(filters.from || filters.to ? { createdAt: { ...(filters.from ? { gte: new Date(filters.from) } : {}), ...(filters.to ? { lte: new Date(filters.to) } : {}) } } : {}),
    ...(filters.q ? { OR: [{ action: { contains: filters.q, mode: 'insensitive' as const } }, { target: { contains: filters.q, mode: 'insensitive' as const } }, { details: { contains: filters.q, mode: 'insensitive' as const } }] } : {}),
  })
  const include = { actor: { select: { name: true } } } as const

  router.get('/', deps.requireBilling, async (req, res) => {
    const prisma = requirePrisma(ctx)
    const member = req.member as AuthMember
    const filters = querySchema.parse(req.query)
    const where = whereFor(member.hotelId, filters)
    const [total, rows] = await Promise.all([
      prisma.auditLog.count({ where }),
      prisma.auditLog.findMany({ where, include, orderBy: { createdAt: 'desc' }, skip: (filters.page - 1) * filters.pageSize, take: filters.pageSize }),
    ])
    res.json({ items: rows.map(row => auditOut(row)), page: filters.page, pageSize: filters.pageSize, total, hasMore: filters.page * filters.pageSize < total })
  })

  router.get('/export', deps.requireBilling, async (req, res) => {
    const prisma = requirePrisma(ctx)
    const member = req.member as AuthMember
    const filters = querySchema.parse({ ...req.query, page: 1, pageSize: 100 })
    const rows = await prisma.auditLog.findMany({ where: whereFor(member.hotelId, filters), include, orderBy: { createdAt: 'desc' }, take: 5000 })
    const csv = toCsv(['Time', 'User', 'Action', 'Item', 'Details', 'Before', 'After'], rows.map(row => [row.createdAt.toISOString(), row.actor?.name ?? 'System', row.action, row.target, row.details ?? '', row.before ?? '', row.after ?? '']))
    res.setHeader('Content-Type', 'text/csv; charset=utf-8')
    res.setHeader('Content-Disposition', 'attachment; filename="revanta-audit-log.csv"')
    res.send(csv)
  })

  return router
}
