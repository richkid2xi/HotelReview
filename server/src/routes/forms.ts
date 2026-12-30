import { Router } from 'express'
import type { RequestHandler } from 'express'
import { z } from 'zod'
import type { PrismaClient } from '@prisma/client'
import { Prisma } from '@prisma/client'
import type { AppContext } from '../lib/access.js'
import { assertWritable, assertZoneAccess, cleanText, requirePrisma } from '../lib/access.js'
import { badRequest, conflict, notFound } from '../lib/errors.js'
import type { AuthMember } from '../middleware/auth.js'
import { builtinTemplates, defaultHotelQuestions } from '../lib/templates.js'
import { parseQuestions, parseScopeKey, parseQuestions as parseStored, questionsSchema } from './helpers.js'
import type { Forms } from '../shared-frontend.js'

type ScopeRow = { scope: 'HOTEL' | 'ZONE' | 'SPOT'; scopeKey: string; zoneId?: string | null; spotId?: string | null; zoneName?: string; spotName?: string }

async function resolveScope(prisma: PrismaClient, member: AuthMember, scopeKey: string): Promise<ScopeRow> {
  const parsed = parseScopeKey(scopeKey)
  if (!parsed) throw badRequest('Unknown form target.', 'INVALID_SCOPE')
  if (parsed.zoneId && !z.string().uuid().safeParse(parsed.zoneId).success) throw badRequest('Unknown form target.', 'INVALID_SCOPE')
  if (parsed.spotId && !z.string().uuid().safeParse(parsed.spotId).success) throw badRequest('Unknown form target.', 'INVALID_SCOPE')
  if (parsed.scope === 'HOTEL') return { scope: 'HOTEL', scopeKey: 'hotel' }
  if (parsed.scope === 'ZONE') {
    const zone = await prisma.zone.findFirst({ where: { id: parsed.zoneId!, hotelId: member.hotelId } })
    if (!zone) throw notFound('Zone not found.')
    assertZoneAccess(member, zone.id)
    return { scope: 'ZONE', scopeKey, zoneId: zone.id, zoneName: zone.name }
  }
  const spot = await prisma.spot.findFirst({ where: { id: parsed.spotId!, hotelId: member.hotelId }, include: { zone: { select: { name: true } } } })
  if (!spot) throw notFound('Spot not found.')
  assertZoneAccess(member, spot.zoneId)
  return { scope: 'SPOT', scopeKey, spotId: spot.id, zoneId: spot.zoneId, spotName: spot.name, zoneName: spot.zone.name }
}

function scopeLabel(row: ScopeRow): string {
  if (row.scope === 'HOTEL') return 'Hotel default form'
  if (row.scope === 'ZONE') return `${row.zoneName ?? 'Zone'} zone form`
  return `${row.spotName ?? 'Spot'} form`
}

function formOut(form: { scopeKey: string; draftQuestions: unknown; versions: { version: number; questions: unknown; publishedAt: Date; publishedBy: string | null }[] }, names: Map<string, string>) {
  const latest = form.versions[0]
  return {
    draft: { questions: parseStored(form.draftQuestions) },
    published: latest ? { version: latest.version, questions: parseStored(latest.questions), publishedAt: latest.publishedAt.getTime(), publishedBy: latest.publishedBy ? names.get(latest.publishedBy) ?? 'Team' : undefined } : undefined,
  }
}

export async function loadFormsMap(prisma: PrismaClient, hotelId: string): Promise<{ forms: Forms; names: Map<string, string> }> {
  const [rows, users] = await Promise.all([
    prisma.form.findMany({ where: { hotelId }, include: { versions: { orderBy: { version: 'desc' }, take: 1 } }, orderBy: { createdAt: 'asc' } }),
    prisma.user.findMany({ where: { hotelId }, select: { id: true, name: true } }),
  ])
  const names = new Map(users.map(user => [user.id, user.name]))
  const forms: Forms = {}
  for (const row of rows) forms[row.scopeKey] = formOut(row, names)
  return { forms, names }
}

export function createFormsRouter(ctx: AppContext, deps: { requireQuestions: RequestHandler }): Router {
  const router = Router()

  // ---------- Forms ----------
  router.get('/forms', deps.requireQuestions, async (req, res) => {
    const prisma = requirePrisma(ctx)
    const member = req.member as AuthMember
    const { forms } = await loadFormsMap(prisma, member.hotelId)
    const zones = await prisma.zone.findMany({ where: { hotelId: member.hotelId }, select: { id: true } })
    const spots = await prisma.spot.findMany({ where: { hotelId: member.hotelId }, select: { id: true, zoneId: true } })
    const visibleZones = member.role === 'OWNER' ? zones.map(zone => zone.id) : member.zoneIds
    const visibleSpots = member.role === 'OWNER' ? spots.map(spot => spot.id) : spots.filter(spot => visibleZones.includes(spot.zoneId)).map(spot => spot.id)
    const out: Forms = {}
    for (const [key, value] of Object.entries(forms)) {
      const parsed = parseScopeKey(key)
      if (!parsed) continue
      if (parsed.scope === 'ZONE' && !visibleZones.includes(parsed.zoneId!)) continue
      if (parsed.scope === 'SPOT' && !visibleSpots.includes(parsed.spotId!)) continue
      out[key] = value
    }
    res.json({ forms: out })
  })

  router.put('/forms/:scopeKey', deps.requireQuestions, async (req, res) => {
    const prisma = requirePrisma(ctx)
    const member = req.member as AuthMember
    const scope = await resolveScope(prisma, member, String(req.params.scopeKey))
    const body = z.object({ questions: questionsSchema }).parse(req.body)
    await assertWritable(prisma, member.hotelId)
    const saved = await prisma.$transaction(async tx => {
      const form = await tx.form.upsert({
        where: { hotelId_scopeKey: { hotelId: member.hotelId, scopeKey: scope.scopeKey } },
        create: { hotelId: member.hotelId, scope: scope.scope, scopeKey: scope.scopeKey, zoneId: scope.zoneId ?? null, spotId: scope.spotId ?? null, draftQuestions: body.questions as unknown as object, updatedBy: member.id },
        update: { draftQuestions: body.questions as unknown as object, updatedBy: member.id, scope: scope.scope, zoneId: scope.zoneId ?? null, spotId: scope.spotId ?? null },
        include: { versions: { orderBy: { version: 'desc' }, take: 1 } },
      })
      await tx.auditLog.create({ data: { hotelId: member.hotelId, actorId: member.id, action: 'Form saved', target: scopeLabel(scope), details: `Draft saved · ${body.questions.length} questions.` } })
      return form
    })
    const names = new Map([[member.id, member.name]])
    res.json({ form: formOut(saved, names) })
  })

  router.post('/forms/:scopeKey/publish', deps.requireQuestions, async (req, res) => {
    const prisma = requirePrisma(ctx)
    const member = req.member as AuthMember
    const scope = await resolveScope(prisma, member, String(req.params.scopeKey))
    const body = z.object({ questions: questionsSchema.optional() }).parse(req.body)
    await assertWritable(prisma, member.hotelId)
    const result = await prisma.$transaction(async tx => {
      const existing = await tx.form.findUnique({ where: { hotelId_scopeKey: { hotelId: member.hotelId, scopeKey: scope.scopeKey } }, include: { versions: { orderBy: { version: 'desc' }, take: 1 } } })
      if (!existing && !body.questions) throw badRequest('Save questions before publishing this form.', 'EMPTY_FORM')
      const questions = body.questions ?? parseStored(existing!.draftQuestions)
      if (!questions.length) throw badRequest('Add at least one question before publishing.', 'EMPTY_FORM')
      const form = existing
        ? await tx.form.update({ where: { id: existing.id }, data: { draftQuestions: questions as unknown as object, updatedBy: member.id } })
        : await tx.form.create({ data: { hotelId: member.hotelId, scope: scope.scope, scopeKey: scope.scopeKey, zoneId: scope.zoneId ?? null, spotId: scope.spotId ?? null, draftQuestions: questions as unknown as object, updatedBy: member.id } })
      const previousVersion = existing?.versions[0]?.version ?? 0
      const version = previousVersion + 1
      await tx.formVersion.create({ data: { hotelId: member.hotelId, formId: form.id, version, questions: questions as unknown as object, publishedBy: member.id } })
      await tx.auditLog.create({
        data: {
          hotelId: member.hotelId, actorId: member.id, action: 'Form published', target: scopeLabel(scope),
          details: `Version ${version} is live. Old reviews keep their answers.`,
          before: previousVersion ? `Version ${previousVersion}` : 'No version', after: `Version ${version} · ${questions.length} questions`,
        },
      })
      return { version, questions }
    })
    res.json({ version: result.version, warnings: result.questions.length > 6 ? ['More than 6 questions can lower completion. 6 or fewer is suggested.'] : [] })
  })

  router.delete('/forms/:scopeKey', deps.requireQuestions, async (req, res) => {
    const prisma = requirePrisma(ctx)
    const member = req.member as AuthMember
    const scope = await resolveScope(prisma, member, String(req.params.scopeKey))
    if (scope.scope === 'HOTEL') throw badRequest('The hotel default form cannot be removed. Edit and publish it instead.', 'HOTEL_FORM_REQUIRED')
    await assertWritable(prisma, member.hotelId)
    await prisma.$transaction(async tx => {
      await tx.form.deleteMany({ where: { hotelId: member.hotelId, scopeKey: scope.scopeKey } })
      await tx.auditLog.create({ data: { hotelId: member.hotelId, actorId: member.id, action: scope.scope === 'ZONE' ? 'Form reset' : 'Form removed', target: scopeLabel(scope), details: scope.scope === 'ZONE' ? 'Reverted to the inherited form.' : 'Spot questions removed. The spot now shows its zone questions.' } })
    })
    res.json({ ok: true })
  })

  router.post('/forms/:scopeKey/copy', deps.requireQuestions, async (req, res) => {
    const prisma = requirePrisma(ctx)
    const member = req.member as AuthMember
    const scope = await resolveScope(prisma, member, String(req.params.scopeKey))
    if (scope.scope === 'SPOT') throw badRequest('Only a hotel or zone form can be copied to spots.', 'INVALID_COPY_SOURCE')
    const body = z.object({ spotIds: z.array(z.string().uuid()).min(1, 'Select at least one spot.').max(100), questions: questionsSchema.optional(), label: z.string().max(120).optional() }).parse(req.body)
    await assertWritable(prisma, member.hotelId)
    const spots = await prisma.spot.findMany({ where: { hotelId: member.hotelId, id: { in: body.spotIds } } })
    if (spots.length !== new Set(body.spotIds).size) throw notFound('One of the selected spots was not found.')
    for (const spot of spots) assertZoneAccess(member, spot.zoneId)
    const source = await prisma.form.findUnique({ where: { hotelId_scopeKey: { hotelId: member.hotelId, scopeKey: scope.scopeKey } }, include: { versions: { orderBy: { version: 'desc' }, take: 1 } } })
    const sourceQuestions = body.questions ?? (source?.versions[0] ? parseStored(source.versions[0].questions) : scope.scope === 'HOTEL' ? defaultHotelQuestions() : source ? parseStored(source.draftQuestions) : defaultHotelQuestions())
    if (!sourceQuestions.length) throw badRequest('There are no published questions to copy.', 'EMPTY_FORM')
    await prisma.$transaction(async tx => {
      for (const spot of spots) {
        const scopeKey = `spot:${spot.id}`
        const existing = await tx.form.findUnique({ where: { hotelId_scopeKey: { hotelId: member.hotelId, scopeKey } }, include: { versions: { orderBy: { version: 'desc' }, take: 1 } } })
        const form = existing
          ? await tx.form.update({ where: { id: existing.id }, data: { draftQuestions: sourceQuestions as unknown as object, updatedBy: member.id } })
          : await tx.form.create({ data: { hotelId: member.hotelId, scope: 'SPOT', scopeKey, spotId: spot.id, zoneId: spot.zoneId, draftQuestions: sourceQuestions as unknown as object, updatedBy: member.id } })
        await tx.formVersion.create({ data: { hotelId: member.hotelId, formId: form.id, version: (existing?.versions[0]?.version ?? 0) + 1, questions: sourceQuestions as unknown as object, publishedBy: member.id } })
      }
      await tx.auditLog.create({ data: { hotelId: member.hotelId, actorId: member.id, action: 'Form copied', target: body.label ?? scopeLabel(scope), details: `Form copied to ${spots.length} ${spots.length === 1 ? 'spot' : 'spots'}.` } })
    })
    const { forms } = await loadFormsMap(prisma, member.hotelId)
    res.json({ forms })
  })

  // ---------- Templates ----------
  router.get('/templates', deps.requireQuestions, async (req, res) => {
    const prisma = requirePrisma(ctx)
    const member = req.member as AuthMember
    const custom = await prisma.template.findMany({ where: { hotelId: member.hotelId }, orderBy: { createdAt: 'asc' } })
    res.json({
      templates: [
        ...builtinTemplates(),
        ...custom.map(row => ({ id: row.id, name: row.name, builtin: false, questions: parseStored(row.questions) })),
      ],
    })
  })

  router.post('/templates', deps.requireQuestions, async (req, res) => {
    const prisma = requirePrisma(ctx)
    const member = req.member as AuthMember
    const body = z.object({ name: z.string().trim().min(1, 'Enter a template name.').max(60), questions: questionsSchema }).parse(req.body)
    await assertWritable(prisma, member.hotelId)
    if (builtinTemplates().some(template => template.name.toLowerCase() === body.name.toLowerCase())) throw conflict('That name belongs to a built-in template. Choose another name.', 'TEMPLATE_NAME_BUILTIN')
    const saved = await prisma.$transaction(async tx => {
      const template = await tx.template.upsert({
        where: { hotelId_name: { hotelId: member.hotelId, name: body.name } },
        create: { hotelId: member.hotelId, name: body.name, questions: body.questions as unknown as object, createdBy: member.id },
        update: { questions: body.questions as unknown as object },
      })
      await tx.auditLog.create({ data: { hotelId: member.hotelId, actorId: member.id, action: 'Template saved', target: template.name, details: `${body.questions.length} questions saved as a template.` } })
      return template
    })
    res.status(201).json({ template: { id: saved.id, name: saved.name, builtin: false, questions: parseStored(saved.questions) } })
  })

  router.delete('/templates/:id', deps.requireQuestions, async (req, res) => {
    const prisma = requirePrisma(ctx)
    const member = req.member as AuthMember
    const rawId = z.string().min(1).max(80).parse(req.params.id)
    if (rawId.startsWith('t-')) throw badRequest('Built-in templates cannot be deleted.', 'BUILTIN_TEMPLATE')
    const id = z.string().uuid().parse(rawId)
    await assertWritable(prisma, member.hotelId)
    const template = await prisma.template.findFirst({ where: { id, hotelId: member.hotelId } })
    if (!template) throw notFound('Template not found.')
    await prisma.$transaction(async tx => {
      await tx.template.delete({ where: { id } })
      await tx.auditLog.create({ data: { hotelId: member.hotelId, actorId: member.id, action: 'Template deleted', target: template.name, details: 'Template removed. Forms that used it are not changed.' } })
    })
    res.json({ ok: true })
  })

  return router
}

export const formHelpers = { parseQuestions, cleanText, Prisma }
