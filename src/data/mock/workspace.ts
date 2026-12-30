import type { Spot, TrialInput } from '../../../shared/models'
import { initialZones } from './fixtures'
import type { WorkspaceKey, WorkspaceState } from '../workspace-state'
import { dayMs } from '@/features/settings/plans'
import { statusOf } from '@/features/team/permissions'
import { auditEntry } from './audit'
import { blankPreferences, emptyOwner, initialBilling, initialForms, initialPreferences, initialSpots, initialTeam, initialTemplates, sampleInvoices, seedData } from './fixtures'
import { defaultHotelBody } from '@/features/questions/presets'

export const scenario = new URLSearchParams(location.search).get('mock')
export const isEmptyWorkspace = (scope: string) => scope === 'empty' || scope === 'scenario-empty'
export const localOwnerId = (scope: string) => scope === 'demo' ? 'ama' : isEmptyWorkspace(scope) ? emptyOwner.id : ''
const sessionKey = (scope: string, key: WorkspaceKey) => key === 'light' ? 'revanta-preview:light' : `revanta-preview:v3:${scope === 'demo' ? '' : `${scope}:`}${key}`
const read = <K extends WorkspaceKey>(scope: string, key: K): WorkspaceState[K] | undefined => {
  try {
    const value = sessionStorage.getItem(sessionKey(scope, key))
    return value === null ? undefined : JSON.parse(value) as WorkspaceState[K]
  } catch { return undefined }
}
const write = <K extends WorkspaceKey>(scope: string, key: K, value: WorkspaceState[K]) => {
  sessionStorage.setItem(sessionKey(scope, key), JSON.stringify(value))
}

const hotelForm = () => {
  const questions = defaultHotelBody().questions
  return { hotel: { draft: { questions }, published: { version: 1, questions, publishedAt: Date.now(), publishedBy: 'Workspace owner' } } }
}
const defaultData = (scope: string) => {
  const demo = scope === 'demo'
  const seeded = demo ? seedData() : undefined
  return {
    reviews: () => seeded?.reviews ?? [],
    notifications: () => seeded?.notifications ?? [],
    spots: demo ? initialSpots : [],
    zones: demo || isEmptyWorkspace(scope) ? initialZones : [],
    forms: demo ? initialForms() : hotelForm(),
    templates: initialTemplates,
    members: demo ? initialTeam : isEmptyWorkspace(scope) ? [emptyOwner] : [],
    preferences: demo ? initialPreferences : blankPreferences,
    billing: initialBilling,
  }
}
const enter = (scope: string) => {
  const owner = (read(scope, 'members') ?? defaultData(scope).members).find(m => m.id === localOwnerId(scope) && statusOf(m) === 'Active' && !m.credential)
  if (owner && !read(scope, 'signed-in')) {
    write(scope, 'member-id', owner.id)
    write(scope, 'signed-in', true)
  }
}
async function startTrial(input: TrialInput) {
  const scope = input.member.id
  const makeSpot = (zone: string, name: string): Spot => ({ id: `s-${crypto.randomUUID().slice(0, 12)}`, name, zone, scans: 0, active: true, scanTimes: [] })
  const names: Record<string, string> = { Lobby: 'Front Desk', Restaurant: 'Restaurant', Poolside: 'Pool Deck', Spa: 'Spa Reception', General: 'Guest Welcome' }
  const zones = ['Room', ...input.areas.filter(area => !['Room'].includes(area))]
  const spots = [
    ...Array.from({ length: input.rooms }, (_, i) => makeSpot('Room', `Room ${String(i + 1).padStart(3, '0')}`)),
    ...input.areas.map(zone => makeSpot(zone, names[zone] ?? zone)),
  ]
  const hotelQuestions = defaultHotelBody().questions
  const zoneList = [...new Set(zones)].map(id => ({ id, name: id }))
  const initial: Partial<WorkspaceState> = {
    'signed-in': true, 'member-id': scope, members: [{ ...input.member, zones: [] }], reviews: [], notifications: [], spots, zones: zoneList,
    forms: { hotel: { draft: { questions: hotelQuestions }, published: { version: 1, questions: hotelQuestions, publishedAt: Date.now(), publishedBy: input.member.name } } },
    templates: initialTemplates,
    preferences: { ...blankPreferences, hotel: input.hotel, address: input.city, type: input.type, city: input.city, phone: input.member.phone ?? '', name: input.member.name, email: input.member.email, contactEmail: input.member.email },
    billing: { plan: input.plan, method: 'Paystack', cycle: input.cycle, trialEnds: Date.now() + 30 * dayMs, custom: input.custom },
    'audit-log': [auditEntry(input.member.name, 'Trial started', input.hotel, `${spots.length} spots and QR codes created. Growth features active for 30 days.`), auditEntry(input.member.name, 'Sign-in', 'Revanta workspace', 'Workspace owner signed in after simulated verification.')],
  }
  Object.entries(initial).forEach(([key, value]) => write(scope, key as WorkspaceKey, value))
  return scope
}
let simulatedFailure = false
export const mockWorkspace = {
  mode: 'mock' as const,
  async prepare(signal: AbortSignal) {
    if (scenario === 'slow' || scenario === 'error') await new Promise(resolve => setTimeout(resolve, scenario === 'slow' ? 1400 : 400))
    if (signal.aborted) return
    if (scenario === 'error' && !simulatedFailure) {
      simulatedFailure = true
      throw new Error('The simulated connection failed. Try again to load the workspace.')
    }
    if (scenario === 'empty') enter('scenario-empty')
  },
  read, write, enter, startTrial, defaultData, auditEntry, sampleInvoices,
}
