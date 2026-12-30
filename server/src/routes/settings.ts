import { Router } from 'express'
import { z } from 'zod'
import type { AppContext } from '../lib/access.js'
import { assertWritable, requirePrisma } from '../lib/access.js'
import { badRequest, conflict, forbidden } from '../lib/errors.js'
import { memberOut } from './helpers.js'
import type { AuthMember } from '../middleware/auth.js'

const nullableText = (max: number) => z.string().trim().max(max).optional()

const settingsSchema = z.object({
  hotel: z.string().trim().min(1, 'Enter a hotel name.').max(120).optional(),
  address: nullableText(200).optional(),
  city: nullableText(80).optional(),
  contactEmail: z.union([z.string().trim().email('Enter a valid contact email.').max(254), z.literal('')]).optional(),
  phone: nullableText(40).optional(),
  logo: z.union([
    z.literal(''),
    z.string().max(3_000_000).regex(/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/, 'Choose a PNG, JPEG, or WebP image.'),
  ]).optional(),
  lowAlerts: z.boolean().optional(),
  summary: z.boolean().optional(),
  name: z.string().trim().min(2, 'Enter a name for your account.').max(120).optional(),
  email: z.string().trim().toLowerCase().email('Enter a valid work email.').max(254).optional(),
  agreementVersion: z.string().trim().min(1).max(40).optional(),
  area: z.string().trim().max(60).optional(),
})

const HOTEL_KEYS = ['hotel', 'address', 'city', 'contactEmail', 'phone', 'logo', 'lowAlerts', 'summary'] as const

function preferencesOut(hotel: { name: string; address: string | null; city: string | null; contactEmail: string | null; phone: string | null; logoUrl: string | null; lowAlerts: boolean; summary: boolean }, member: AuthMember) {
  return {
    hotel: hotel.name, address: hotel.address ?? '', contactEmail: hotel.contactEmail ?? '', phone: hotel.phone ?? '',
    logo: hotel.logoUrl ?? '', lowAlerts: hotel.lowAlerts, summary: hotel.summary, name: member.name, email: member.email, city: hotel.city ?? '', type: undefined as string | undefined,
  }
}

export function createSettingsRouter(ctx: AppContext): Router {
  const router = Router()

  router.get('/', async (req, res) => {
    const prisma = requirePrisma(ctx)
    const member = req.member as AuthMember
    const [hotel, user] = await Promise.all([
      prisma.hotel.findUniqueOrThrow({ where: { id: member.hotelId } }),
      prisma.user.findUniqueOrThrow({ where: { id: member.id }, include: { zones: { select: { zoneId: true } } } }),
    ])
    res.json({ preferences: preferencesOut(hotel, member), member: memberOut(user) })
  })

  router.patch('/', async (req, res) => {
    const prisma = requirePrisma(ctx)
    const member = req.member as AuthMember
    const body = settingsSchema.parse(req.body)
    const touchesHotel = HOTEL_KEYS.some(key => body[key] !== undefined)
    if (touchesHotel && member.role !== 'OWNER') throw forbidden('Only an owner can change hotel details or notification preferences.', 'OWNER_ONLY')
    if (touchesHotel) await assertWritable(prisma, member.hotelId)
    const current = await prisma.hotel.findUniqueOrThrow({ where: { id: member.hotelId } })
    const user = await prisma.user.findUniqueOrThrow({ where: { id: member.id }, include: { zones: { select: { zoneId: true } } } })
    if (body.email && body.email !== user.email.toLowerCase()) {
      const duplicate = await prisma.user.findFirst({ where: { hotelId: member.hotelId, id: { not: member.id }, email: body.email } })
      if (duplicate) throw conflict('Another member already uses this email.', 'EMAIL_IN_USE')
      if (!user.authUserId) throw badRequest('This account has no sign-in identity.', 'NO_AUTH_IDENTITY')
      try { await ctx.adapters.auth.updateEmail(user.authUserId, body.email) } catch (error) {
        if (error instanceof Error && /already|registered|exists/i.test(error.message)) throw conflict('This email is already registered.', 'EMAIL_IN_USE')
        throw error
      }
    }
    const updated = await prisma.$transaction(async tx => {
      const hotel = touchesHotel ? await tx.hotel.update({
        where: { id: member.hotelId },
        data: {
          ...(body.hotel !== undefined ? { name: body.hotel } : {}),
          ...(body.address !== undefined ? { address: body.address || null } : {}),
          ...(body.city !== undefined ? { city: body.city || null } : {}),
          ...(body.contactEmail !== undefined ? { contactEmail: body.contactEmail || null } : {}),
          ...(body.phone !== undefined ? { phone: body.phone || null } : {}),
          ...(body.logo !== undefined ? { logoUrl: body.logo || null } : {}),
          ...(body.lowAlerts !== undefined ? { lowAlerts: body.lowAlerts } : {}),
          ...(body.summary !== undefined ? { summary: body.summary } : {}),
        },
      }) : current
      const nextUser = await tx.user.update({
        where: { id: member.id },
        data: {
          ...(body.name !== undefined ? { name: body.name } : {}),
          ...(body.email !== undefined ? { email: body.email } : {}),
          ...(body.agreementVersion !== undefined ? { agreementVersion: body.agreementVersion, agreementAcceptedAt: new Date() } : {}),
        },
        include: { zones: { select: { zoneId: true } } },
      })
      const area = body.area || (touchesHotel ? 'Hotel details' : body.agreementVersion ? 'Terms & privacy' : 'Account & security')
      await tx.auditLog.create({
        data: {
          hotelId: member.hotelId, actorId: member.id,
          action: body.agreementVersion ? 'Terms and privacy accepted' : body.email && body.email !== user.email ? 'Account security' : 'Settings updated',
          target: area, details: body.agreementVersion ? `Notice version ${body.agreementVersion}.` : 'Workspace preferences saved.',
          before: `${current.name}`, after: `${hotel.name}`,
        },
      })
      return { hotel, user: nextUser }
    })
    res.json({ preferences: preferencesOut(updated.hotel, { ...member, name: updated.user.name, email: updated.user.email }), member: memberOut(updated.user) })
  })

  return router
}
