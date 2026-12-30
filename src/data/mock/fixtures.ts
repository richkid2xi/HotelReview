import { defaultZoneNames } from '../../../shared/models'
import type { Answer, BillingState, Forms, Member, Notification, Preferences, Review, ReviewStatus, Spot, Template, Zone, ZoneDef } from '../../../shared/models'
import { anchorReview, formatDate } from '@/features/reviews/review-metrics'
import { builtinTemplates, templateByName } from '@/features/questions/presets'

export const spotNames: Record<string, string> = { Room: 'Room 204', Restaurant: 'Main Dining Room', Poolside: 'Pool Deck', Lobby: 'Front Desk', Spa: 'Spa Reception', General: 'Guest Welcome' }

export const initialZones: ZoneDef[] = defaultZoneNames.map(name => ({ id: name, name }))

export const initialSpots: Spot[] = defaultZoneNames.map((zone, i) => ({ id: zone.toLowerCase(), zone, name: spotNames[zone], scans: [89, 66, 33, 24, 19, 17][i], active: true }))

export const initialTemplates: Template[] = builtinTemplates()

const zoneForm = (name: string, publishedBy = 'Ama Mensah') => {
  const questions = templateByName(name)
  return { draft: { questions }, published: { version: 1, questions, publishedAt: Date.now(), publishedBy } }
}
/** Room, Restaurant, Poolside and Spa have zone questions. Lobby and General use the hotel default. */
export const initialForms = (): Forms => ({
  hotel: zoneForm('General'),
  'zone:Room': zoneForm('Room'),
  'zone:Restaurant': zoneForm('Restaurant'),
  'zone:Poolside': zoneForm('Bar/Pool'),
  'zone:Spa': zoneForm('Spa'),
})

export const initialTeam: Member[] = [
  { id: 'ama', name: 'Ama Mensah', email: 'ama@palmcourt.example', role: 'Owner', zones: [], status: 'Active', assignee: 'Ama' },
  { id: 'kofi', name: 'Kofi Addo', email: 'kofi@palmcourt.example', role: 'Manager', zones: [...defaultZoneNames], status: 'Active', assignee: 'Kofi' },
  { id: 'esi', name: 'Esi Arthur', email: 'esi@palmcourt.example', role: 'Staff', zones: ['Lobby', 'Spa', 'General'], status: 'Active', assignee: 'Esi' },
  { id: 'yaw', name: 'Yaw Mensah', email: 'yaw@palmcourt.example', role: 'Staff', zones: [...defaultZoneNames], status: 'Active', assignee: 'Yaw' },
]

export const initialPreferences: Preferences = { hotel: 'Palm Court Hotel', address: '12 Palm Avenue, East Legon, Accra', contactEmail: 'frontdesk@palmcourt.example', phone: '+233 30 255 0140', logo: '', lowAlerts: true, summary: true, name: 'Ama Mensah', email: initialTeam[0].email }
export const initialBilling: BillingState = { plan: 'Growth', method: 'Paystack', cycle: 'Monthly' }

export const emptyOwner: Member = { id: 'local-owner', name: 'Workspace owner', email: '', role: 'Owner', zones: [], status: 'Active', assignee: 'Workspace owner' }
export const blankPreferences: Preferences = { hotel: '', address: '', contactEmail: '', phone: '', logo: '', lowAlerts: true, summary: false, name: '', email: '' }
export const sampleInvoices = () => [0, 1, 2].map(i => ({ number: `REV-${1038 - i}`, date: formatDate(2 + 30 * i), amount: 350 }))

const codeAlphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const seedRef = (index: number) => {
  let value = (index + 1) * 2654435761 % 4294967296
  let code = ''
  for (let i = 0; i < 8; i++) { value = (value * 1664525 + 1013904223) % 4294967296; code += codeAlphabet[value % codeAlphabet.length] }
  return `RV-${code.slice(0, 4)}-${code.slice(4)}`
}

const notes: Record<Zone, string[]> = {
  Room: ['The bed was comfortable and the room was quiet.', 'Housekeeping did a lovely job.'],
  Restaurant: ['Loved the breakfast buffet.', 'Dinner was fresh and arrived quickly.'],
  Poolside: ['The pool was clean and never felt crowded.', 'Plenty of shade by the pool.'],
  Lobby: ['Check-in was quick and easy.', 'We received a warm welcome at reception.'],
  Spa: ['The spa team was friendly and welcoming.', 'Loved the quiet treatment room.'],
  General: ['A lovely stay overall.', 'The staff were happy to help with directions.'],
}
const praise: Record<Zone, string[]> = {
  Room: ['Clean room', 'Comfortable bed', 'Quiet room'],
  Restaurant: ['Delicious food', 'Friendly staff'],
  Poolside: ['Clean pool', 'Great pool service'],
  Lobby: ['Quick check-in', 'Warm welcome'],
  Spa: ['Relaxing massage', 'Friendly spa team'],
  General: ['Friendly staff', 'Great breakfast'],
}
const quotas = [46, 34, 18, 12, 11, 8]
const targets = [189, 153, 79, 52, 52, 31]

type SeedInput = { zone: Zone; rating: number; comment: string; day: number; time?: string; guest?: string; spotId?: string; praise?: string; problem?: string; status?: ReviewStatus; resolvedHours?: number }
type State = { reviews: Review[]; notifications: Notification[] }

export function seedData(): State {
  const list: Review[] = []
  const add = (input: SeedInput) => {
    const id = list.length
    const low = input.rating <= 3
    const place = input.zone === 'General' ? 'the hotel' : `the ${input.zone.toLowerCase()}`
    const answers: Answer[] = [{ prompt: `How was your experience in ${place}?`, value: `${input.rating} / 5` }]
    if (low) {
      answers.push({ prompt: 'What went wrong?', value: input.problem ?? input.comment })
      answers.push({ prompt: 'Would you recommend us?', value: 'No' })
    } else {
      answers.push({ prompt: 'What went well?', value: input.praise ?? notes[input.zone][0] })
      answers.push({ prompt: 'Would you recommend us?', value: 'Yes' })
    }
    const status: ReviewStatus = input.status ?? (low ? 'Resolved' : 'Read')
    const createdAt = anchorReview({ id, ref: seedRef(id), guest: input.guest ?? 'Anonymous', zone: input.zone, spotId: input.spotId ?? input.zone.toLowerCase(), rating: input.rating, comment: input.comment, day: input.day, time: input.time, answers, status, notes: [] })
    const review: Review = {
      ...createdAt,
      status,
      readAt: status === 'New' ? undefined : createdAt.createdAt! + 20 * 60000,
      resolvedAt: status === 'Resolved' ? createdAt.createdAt! + (input.resolvedHours ?? 4) * 3600000 : undefined,
      resolutionNote: status === 'Resolved' && low ? 'The team fixed this and spoke to the guest.' : undefined,
    }
    list.push(review)
  }

  add({ zone: 'Room', rating: 2, comment: 'AC not cooling', time: '20m', day: 0, problem: 'Air conditioning', status: 'New' })
  add({ zone: 'Spa', rating: 5, comment: 'Friendly spa staff. The massage was excellent.', time: '45m', day: 0, guest: 'Nana Boateng', praise: 'Relaxing massage', status: 'New' })
  add({ zone: 'Room', rating: 1, comment: 'No hot water', time: '1h', day: 0, problem: 'Hot water', status: 'New' })
  add({ zone: 'Restaurant', rating: 2, comment: 'Waited 40 minutes', time: '3h', day: 0, problem: 'Slow service', status: 'Read' })
  add({ zone: 'General', rating: 2, comment: 'Weak Wi-Fi', time: '5h', day: 0, problem: 'Wi-Fi', status: 'New' })
  add({ zone: 'Lobby', rating: 3, comment: 'Check-in took longer than expected', day: 1, problem: 'Slow check-in', status: 'Read' })
  add({ zone: 'Room', rating: 2, comment: 'AC kept turning off', day: 2, problem: 'Air conditioning', status: 'Resolved' })
  add({ zone: 'Poolside', rating: 3, comment: 'Not enough clean towels', day: 3, problem: 'Clean towels', status: 'Resolved' })

  const resolvedComments = ['The AC blew warm air', 'The room never cooled down', 'The AC stopped during the night', 'The room was too warm', 'The AC made a rattling noise', 'The AC did not respond to the remote', 'The AC was not cooling evenly', 'Needed a fresh set of towels', 'Waited for a table', 'The pool shower was out of order', 'The room key stopped working', 'The Wi-Fi dropped out', 'Breakfast order was delayed', 'Could not find the spa entrance', 'The pool chairs needed cleaning', 'The hallway was noisy', 'The front desk missed my wake-up call', 'The menu was missing allergy details']
  const resolvedZones: Zone[] = ['Room', 'Restaurant', 'Poolside', 'Room', 'General', 'Restaurant', 'Spa', 'Poolside', 'Room', 'Lobby', 'Restaurant']
  resolvedComments.forEach((comment, i) => {
    const zone = i < 7 ? 'Room' : resolvedZones[i - 7]
    add({ zone, rating: i % 3 ? 3 : 2, comment, day: 8 + i, problem: comment, status: 'Resolved', resolvedHours: 2 + i % 15 })
  })

  const previewDay = 26
  const dayRatings = [4, 5, 4, 4, 4, 4]
  initialZones.forEach((zone, z) => add({ zone: zone.id, day: previewDay, rating: dayRatings[z], comment: notes[zone.id][0], praise: praise[zone.id][0], status: 'Read' }))

  const curve = [5, 5, 5, 4, 4, 5, 5, 4, 5, 4, 5, 5, 4, 5, 4, 5, 4, 5, 5, 4, 5, 4, 4, 5, 5, 5, 4, 5, 5, 4]
  initialZones.forEach((zoneDef, z) => {
    const zone = zoneDef.id
    const existing = list.filter(r => r.zone === zone)
    const remaining = quotas[z] - existing.length
    const fill = Array.from({ length: remaining }, (_, i) => {
      const base = (i * 11 + z * 5) % 29
      const day = base >= previewDay ? base + 1 : base
      return { day, rating: curve[day], comment: notes[zone][i % 2], praise: praise[zone][i % 2], guest: i % 3 ? 'Anonymous' : ['Sofia Owusu', 'Kwame Asare', 'Aisha Bello'][i % 3] }
    })
    let balance = targets[z] - [...existing, ...fill].reduce((sum, review) => sum + review.rating, 0)
    while (balance && fill.some(r => balance > 0 ? r.rating < 5 : r.rating > 3)) {
      for (const review of fill) {
        if (balance > 0 && review.rating < 5) { review.rating++; balance-- }
        else if (balance < 0 && review.rating > 3) { review.rating--; balance++ }
      }
    }
    fill.forEach(item => add({ zone, rating: item.rating, comment: item.comment, day: item.day, guest: item.guest, praise: item.praise, status: 'Read' }))
  })

  ;[105, 164].forEach((count, period) => {
    for (let i = 0; i < count; i++) {
      const zone = initialZones[(i * 7 + Math.floor(i / 6)) % initialZones.length].id
      const low = i < (period ? 3 : 10)
      const rating = low ? 2 : (i - 21) % 14 < 9 ? 5 : 4
      const day = 30 + period * 30 + (i * 11) % 30
      add({
        zone, day, rating, guest: 'Anonymous',
        comment: low ? 'Service took longer than expected.' : notes[zone][i % 2],
        praise: low ? undefined : praise[zone][i % 2], problem: low ? 'Service took longer than expected.' : undefined,
        status: low ? (i % 3 ? 'Resolved' : 'Read') : 'Read', resolvedHours: 2 + i % 15,
      })
    }
  })

  const notifications: Notification[] = []
  for (const review of list) {
    if (review.status !== 'New' || review.rating > 3) continue
    for (const member of initialTeam.filter(item => item.role !== 'Staff')) {
      notifications.push({
        id: `seed-n-${review.id}-${member.id}`, at: review.createdAt!, kind: 'low-rating',
        title: `Low rating: ${review.rating} ${review.rating === 1 ? 'star' : 'stars'}`,
        body: `${initialSpots.find(spot => spot.id === review.spotId)?.name ?? review.zone} · ${review.zone} · New review needs attention`,
        email: true, read: false, userId: member.id, reviewId: review.id,
      })
    }
  }
  return { reviews: list, notifications }
}

export const seed: Review[] = seedData().reviews
