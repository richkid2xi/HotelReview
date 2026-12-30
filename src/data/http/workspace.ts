import { routes } from '../../../shared/contracts'
import { apiErrorSchema, identifierSchema, workspaceAvailabilitySchema } from '../../../shared/validation'
import type { Member, Preferences, Question, Review, Spot } from '../../../shared/models'

type WriteBodies = {
  signIn: { email: string; password: string }
  trial: { hotel: string; ownerName: string; email: string; policyVersion: string }
  updateReview: { status?: 'New' | 'Read' | 'Resolved'; note?: string; resolutionNote?: string }
  createSpots: Pick<Spot, 'name' | 'zone'>[]
  updateSpot: Partial<Pick<Spot, 'name' | 'active'>>
  saveForm: { questions: Question[] }
  publishForm: { questions: Question[] }
  saveMember: Pick<Member, 'name' | 'email' | 'role' | 'zones'>
  updateSettings: Partial<Preferences>
  guestReview: Pick<Review, 'contact' | 'rating' | 'comment' | 'answers'>
}
type ClientRoute = Exclude<keyof typeof routes, 'paystack'>
type Options<K extends ClientRoute> = { signal?: AbortSignal } &
  (typeof routes[K][1] extends `${string}:id${string}` ? { id: string } : { id?: never }) &
  (K extends keyof WriteBodies ? { body: WriteBodies[K] } : { body?: never })

export const httpWorkspace = {
  mode: 'http' as const,
  async request<K extends ClientRoute, T>(name: K, options: Options<K>, schema: { parse: (value: unknown) => T }): Promise<T> {
    const [method, template] = routes[name]
    const path = options.id === undefined ? template : template.replace(':id', encodeURIComponent(identifierSchema.parse(options.id)))
    const base = (import.meta.env.VITE_API_BASE_URL?.trim() || '/api').replace(/\/+$/, '')
    const response = await fetch(`${base}${path}`, {
      method, signal: options.signal, credentials: 'same-origin',
      headers: options.body === undefined ? { Accept: 'application/json' } : { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    })
    const body: unknown = await response.json().catch(() => null)
    if (!response.ok) {
      let message = response.status === 501 ? 'The workspace API is not implemented yet.' : `The workspace API is unavailable (HTTP ${response.status}).`
      try { message = apiErrorSchema.parse(body).error.message } catch { /* Preserve the transport error. */ }
      throw new Error(message)
    }
    return schema.parse(body)
  },
  async prepare(signal: AbortSignal) {
    await httpWorkspace.request('workspace', { signal }, workspaceAvailabilitySchema)
    // Mock session keys, passwords and data never cross into a live connection.
    throw new Error('The API responded, but live workspace and sign-in services are not connected yet.')
  },
}
