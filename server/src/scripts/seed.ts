import { PrismaClient } from '@prisma/client'

/**
 * Seed one sample hotel for local development.
 * Run with: pnpm --dir server db:seed  (needs DATABASE_URL and migrated tables)
 * This does not create Supabase Auth users. authUserId stays null until Phase 2 links them.
 */
const prisma = new PrismaClient()

const HOTEL = '00000000-0000-4000-8000-000000000001'
const USER = { owner: '00000000-0000-4000-8000-000000000101', manager: '00000000-0000-4000-8000-000000000102', staff: '00000000-0000-4000-8000-000000000103' }
const zone = (n: number) => `00000000-0000-4000-8000-0000000002${String(n).padStart(2, '0')}`
const spot = (n: number) => `00000000-0000-4000-8000-0000000003${String(n).padStart(2, '0')}`
const form = (n: number) => `00000000-0000-4000-8000-0000000004${String(n).padStart(2, '0')}`
const version = (n: number) => `00000000-0000-4000-8000-0000000005${String(n).padStart(2, '0')}`
const reviewId = (n: number) => `00000000-0000-4000-8000-0000000006${String(n).padStart(2, '0')}`

type SeedQuestion = { id: string; text: string; type: string; required: boolean; options: string[]; show: 'Always' | 'Low' | 'High' }
const q = (id: string, text: string, type: SeedQuestion['type'], extra: Partial<SeedQuestion> = {}): SeedQuestion => ({ id, text, type, required: false, options: [], show: 'Always', ...extra })

const ROOM_QUESTIONS: SeedQuestion[] = [
  q('room-clean', 'Was your room clean?', 'Yes / no', { required: true }),
  q('room-working', 'Was everything in your room working?', 'Yes / no'),
  q('room-bed', 'How comfortable was your bed?', 'Stars'),
  q('room-recommend', 'Would you recommend us?', 'Yes / no'),
]
const RESTAURANT_QUESTIONS: SeedQuestion[] = [
  q('rest-food', 'How was the food?', 'Stars', { required: true }),
  q('rest-fast', 'Was the service fast?', 'Yes / no'),
  q('rest-improve', 'What should we improve?', 'Short text'),
]
const POOL_QUESTIONS: SeedQuestion[] = [
  q('pool-area', 'How was the pool area?', 'Stars'),
  q('pool-ready', 'Were towels and chairs ready?', 'Yes / no'),
]
const GENERAL_QUESTIONS: SeedQuestion[] = [
  q('gen-improve', 'What could we improve?', 'Short text'),
  q('gen-recommend', 'Would you recommend us?', 'Yes / no'),
]
const SPA_QUESTIONS: SeedQuestion[] = [
  q('spa-treatment', 'How was your treatment?', 'Stars', { required: true }),
  q('spa-clean', 'Was the spa clean and quiet?', 'Yes / no'),
]

const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const refFor = (index: number) => {
  let value = (index + 7) * 2654435761 % 4294967296
  let code = ''
  for (let i = 0; i < 8; i++) { value = (value * 1664525 + 1013904223) % 4294967296; code += alphabet[value % alphabet.length] }
  return `RV-${code.slice(0, 4)}-${code.slice(4)}`
}

const now = Date.now()
const day = 86_400_000
const daysAgo = (days: number, hours = 0) => new Date(now - days * day - hours * 3_600_000)

async function main() {
  await prisma.$transaction(async tx => {
    // Idempotent: remove the previous sample hotel and its children, then recreate it.
    const where = { hotelId: HOTEL }
    await tx.notification.deleteMany({ where })
    await tx.reviewNote.deleteMany({ where })
    await tx.answer.deleteMany({ where })
    await tx.review.deleteMany({ where })
    await tx.formVersion.deleteMany({ where })
    await tx.form.deleteMany({ where })
    await tx.template.deleteMany({ where })
    await tx.spot.deleteMany({ where })
    await tx.userZone.deleteMany({ where })
    await tx.auditLog.deleteMany({ where })
    await tx.invoice.deleteMany({ where })
    await tx.subscription.deleteMany({ where })
    await tx.user.deleteMany({ where })
    await tx.zone.deleteMany({ where })
    await tx.hotel.deleteMany({ where: { id: HOTEL } })

    await tx.hotel.create({
      data: {
        id: HOTEL, name: 'Palm Court Hotel', city: 'Accra', address: '12 Palm Avenue, East Legon, Accra',
        contactEmail: 'frontdesk@palmcourt.example', phone: '+233 30 255 0140', lowAlerts: true, summary: true,
      },
    })

    await tx.user.createMany({
      data: [
        { id: USER.owner, hotelId: HOTEL, name: 'Ama Mensah', email: 'ama@palmcourt.example', role: 'OWNER', status: 'ACTIVE', firstLogin: false },
        { id: USER.manager, hotelId: HOTEL, name: 'Kofi Addo', email: 'kofi@palmcourt.example', role: 'MANAGER', status: 'ACTIVE', firstLogin: false },
        { id: USER.staff, hotelId: HOTEL, name: 'Esi Arthur', email: 'esi@palmcourt.example', role: 'STAFF', status: 'ACTIVE', firstLogin: false },
      ],
    })

    const zones = [
      { id: zone(1), name: 'Room' }, { id: zone(2), name: 'Restaurant' }, { id: zone(3), name: 'Poolside' },
      { id: zone(4), name: 'Lobby' }, { id: zone(5), name: 'Spa' }, { id: zone(6), name: 'General' },
    ]
    await tx.zone.createMany({ data: zones.map((item, i) => ({ ...item, hotelId: HOTEL, position: i })) })

    await tx.userZone.createMany({
      data: zones.map(item => ({ hotelId: HOTEL, userId: USER.manager, zoneId: item.id })),
    })
    await tx.userZone.createMany({
      data: [zone(4), zone(5)].map(zoneId => ({ hotelId: HOTEL, userId: USER.staff, zoneId })),
    })

    const spots = [
      { id: spot(1), zoneId: zone(1), name: 'Room 204', publicToken: 'seed-token-room-204', scans: 92 },
      { id: spot(2), zoneId: zone(2), name: 'Main Dining Room', publicToken: 'seed-token-dining', scans: 66 },
      { id: spot(3), zoneId: zone(3), name: 'Pool Deck', publicToken: 'seed-token-pool', scans: 33 },
      { id: spot(4), zoneId: zone(4), name: 'Front Desk', publicToken: 'seed-token-frontdesk', scans: 24 },
      { id: spot(5), zoneId: zone(5), name: 'Spa Reception', publicToken: 'seed-token-spa', scans: 19 },
      { id: spot(6), zoneId: zone(6), name: 'Guest Welcome', publicToken: 'seed-token-welcome', scans: 17 },
    ]
    await tx.spot.createMany({ data: spots.map(item => ({ ...item, hotelId: HOTEL, active: true })) })

    const formRows = [
      { id: form(1), scope: 'HOTEL' as const, scopeKey: 'hotel', zoneId: null, spotId: null, questions: GENERAL_QUESTIONS },
      { id: form(2), scope: 'ZONE' as const, scopeKey: `zone:${zone(1)}`, zoneId: zone(1), spotId: null, questions: ROOM_QUESTIONS },
      { id: form(3), scope: 'ZONE' as const, scopeKey: `zone:${zone(2)}`, zoneId: zone(2), spotId: null, questions: RESTAURANT_QUESTIONS },
      { id: form(4), scope: 'ZONE' as const, scopeKey: `zone:${zone(3)}`, zoneId: zone(3), spotId: null, questions: POOL_QUESTIONS },
      { id: form(5), scope: 'ZONE' as const, scopeKey: `zone:${zone(5)}`, zoneId: zone(5), spotId: null, questions: SPA_QUESTIONS },
    ]
    for (const [index, row] of formRows.entries()) {
      await tx.form.create({
        data: { id: row.id, hotelId: HOTEL, scope: row.scope, scopeKey: row.scopeKey, zoneId: row.zoneId, spotId: row.spotId, draftQuestions: row.questions, updatedBy: USER.owner },
      })
      await tx.formVersion.create({
        data: { id: version(index + 1), hotelId: HOTEL, formId: row.id, version: 1, questions: row.questions, publishedBy: USER.owner, publishedAt: daysAgo(20) },
      })
    }

    await tx.template.create({
      data: { id: '00000000-0000-4000-8000-000000000701', hotelId: HOTEL, name: 'Deluxe Room', questions: ROOM_QUESTIONS, createdBy: USER.owner },
    })

    await tx.subscription.create({
      data: { hotelId: HOTEL, plan: 'GROWTH', cycle: 'MONTHLY', status: 'TRIAL', trialEndsAt: new Date(now + 30 * day) },
    })

    const reviewSeed = [
      { n: 1, spotId: spot(1), zoneId: zone(1), rating: 2, comment: 'AC not cooling', status: 'NEW' as const, age: 0.4, answers: [{ prompt: 'Was everything in your room working?', value: 'No' }] },
      { n: 2, spotId: spot(3), zoneId: zone(3), rating: 5, comment: 'Plenty of shade by the pool.', status: 'NEW' as const, age: 1, answers: [{ prompt: 'Was towels and chairs ready?', value: 'Yes' }] },
      { n: 3, spotId: spot(1), zoneId: zone(1), rating: 1, comment: 'No hot water', status: 'NEW' as const, age: 1.5, answers: [{ prompt: 'Was your room clean?', value: 'No' }] },
      { n: 4, spotId: spot(2), zoneId: zone(2), rating: 2, comment: 'Waited 40 minutes', status: 'READ' as const, age: 4, answers: [{ prompt: 'Was the service fast?', value: 'No' }] },
      { n: 5, spotId: spot(6), zoneId: zone(6), rating: 2, comment: 'Weak Wi-Fi', status: 'NEW' as const, age: 6, answers: [{ prompt: 'What could we improve?', value: 'Weak Wi-Fi' }] },
      { n: 6, spotId: spot(4), zoneId: zone(4), rating: 3, comment: 'Check-in took longer than expected', status: 'READ' as const, age: 28, answers: [{ prompt: 'How was check-in?', value: '2 / 5' }] },
      { n: 7, spotId: spot(1), zoneId: zone(1), rating: 2, comment: 'AC kept turning off', status: 'RESOLVED' as const, age: 50, resolvedNote: 'Replaced the AC filter and spoke to the guest.', answers: [{ prompt: 'Was everything in your room working?', value: 'No' }] },
      { n: 8, spotId: spot(3), zoneId: zone(3), rating: 3, comment: 'Not enough clean towels', status: 'RESOLVED' as const, age: 75, resolvedNote: 'Pool team added fresh towels every hour.', answers: [{ prompt: 'Were towels and chairs ready?', value: 'No' }] },
      { n: 9, spotId: spot(5), zoneId: zone(5), rating: 5, comment: 'The massage was excellent.', status: 'READ' as const, age: 10, answers: [{ prompt: 'How was your treatment?', value: '5 / 5' }] },
      { n: 10, spotId: spot(2), zoneId: zone(2), rating: 5, comment: 'Loved the breakfast buffet.', status: 'READ' as const, age: 14, answers: [{ prompt: 'How was the food?', value: '5 / 5' }] },
      { n: 11, spotId: spot(1), zoneId: zone(1), rating: 4, comment: 'Housekeeping did a lovely job.', status: 'READ' as const, age: 20, answers: [{ prompt: 'Was your room clean?', value: 'Yes' }] },
      { n: 12, spotId: spot(4), zoneId: zone(4), rating: 5, comment: 'We received a warm welcome at reception.', status: 'READ' as const, age: 22, answers: [{ prompt: 'How was check-in?', value: '5 / 5' }] },
    ]
    for (const item of reviewSeed) {
      const createdAt = daysAgo(item.age)
      const resolved = item.status === 'RESOLVED'
      const read = item.status !== 'NEW'
      const id = reviewId(item.n)
      await tx.review.create({
        data: {
          id, hotelId: HOTEL, spotId: item.spotId, zoneId: item.zoneId, reference: refFor(item.n), guestName: 'Anonymous',
          rating: item.rating, comment: item.comment, status: item.status, createdAt,
          readAt: read ? new Date(+createdAt + 20 * 60_000) : null, readById: read ? USER.manager : null,
          resolvedAt: resolved ? new Date(+createdAt + 5 * 3_600_000) : null, resolvedById: resolved ? USER.owner : null,
          resolutionNote: resolved ? item.resolvedNote : null,
          answers: {
            create: [
              { prompt: 'Overall rating', value: `${item.rating} / 5`, position: 0 },
              ...item.answers.map((answer, index) => ({ prompt: answer.prompt, value: answer.value, position: index + 1 })),
            ],
          },
        },
      })
      if (item.n === 1) {
        await tx.reviewNote.create({
          data: { hotelId: HOTEL, reviewId: id, authorId: USER.manager, body: 'Guests reported warm air in the afternoon. Check the compressor.' },
        })
      }
      if (item.status === 'NEW' && item.rating <= 3) {
        for (const userId of [USER.owner, USER.manager]) {
          await tx.notification.create({
            data: {
              hotelId: HOTEL, userId, kind: 'LOW_RATING', title: `Low rating: ${item.rating} ${item.rating === 1 ? 'star' : 'stars'}`,
              body: `${item.zoneId === zone(1) ? 'Room 204' : 'Guest Welcome'} · New review needs attention`, reviewId: id, createdAt,
            },
          })
        }
      }
    }

    await tx.invoice.create({
      data: {
        hotelId: HOTEL, subscriptionId: (await tx.subscription.findUniqueOrThrow({ where: { hotelId: HOTEL } })).id,
        number: 'REV-SEED-001', amountMinor: 55000, currency: 'GHS', status: 'paid', paystackReference: 'seed-ref-001', paidAt: daysAgo(3),
      },
    })

    await tx.auditLog.createMany({
      data: [
        { hotelId: HOTEL, actorId: USER.owner, action: 'Trial started', target: 'Palm Court Hotel', details: '6 zones, 6 spots and templates created.' },
        { hotelId: HOTEL, actorId: USER.owner, action: 'Form published', target: 'Room zone', details: 'Version 1 is live.', before: 'No version', after: 'Version 1 · 4 questions' },
        { hotelId: HOTEL, actorId: USER.manager, action: 'Review updated', target: refFor(7), details: 'Review resolved', before: 'New', after: 'Resolved' },
      ],
    })
  })
  console.log('Seed complete: Palm Court Hotel sample data is ready.')
}

main().catch(error => {
  console.error(error)
  process.exitCode = 1
}).finally(() => prisma.$disconnect())
