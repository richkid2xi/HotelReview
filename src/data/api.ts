import type { AuditEntry, BillingState, FormBody, Forms, Member, Notification, Preferences, Question, Review, Scope, Spot, Template, TrialInput, ZoneDef } from '../../shared/models'

const base = (import.meta.env.VITE_API_BASE_URL?.trim() || '/api').replace(/\/+$/, '')
const TOKEN_KEY = 'revanta.session'
const DEVICE_KEY = 'revanta.device'

export class ApiError extends Error {
  code: string
  status: number
  constructor(message: string, code: string, status: number) { super(message); this.code = code; this.status = status }
}

export const getToken = () => { try { return localStorage.getItem(TOKEN_KEY) || '' } catch { return '' } }
export const setToken = (token: string) => { try { if (token) localStorage.setItem(TOKEN_KEY, token); else localStorage.removeItem(TOKEN_KEY) } catch { /* Storage may be unavailable. */ } }

export function deviceId(): string {
  try {
    let id = localStorage.getItem(DEVICE_KEY)
    if (!id) { id = crypto.randomUUID(); localStorage.setItem(DEVICE_KEY, id) }
    return id
  } catch { return 'anonymous' }
}

type Options = { method?: string; body?: unknown; token?: string | null; signal?: AbortSignal; headers?: Record<string, string> }

async function request<T = any>(path: string, options: Options = {}): Promise<T> {
  const token = options.token === undefined ? getToken() : options.token
  const headers: Record<string, string> = { Accept: 'application/json', ...(options.headers ?? {}) }
  if (options.body !== undefined) headers['Content-Type'] = 'application/json'
  if (token) headers.Authorization = `Bearer ${token}`
  let response: Response
  try {
    response = await fetch(`${base}${path}`, { method: options.method ?? 'GET', headers, signal: options.signal, body: options.body === undefined ? undefined : JSON.stringify(options.body) })
  } catch {
    if (options.signal?.aborted) throw new ApiError('Request cancelled.', 'ABORTED', 0)
    throw new ApiError('The workspace service is unavailable. Check your connection and try again.', 'NETWORK_ERROR', 0)
  }
  const body: any = await response.json().catch(() => null)
  if (!response.ok) {
    const message = body?.error?.message ?? `The request failed (HTTP ${response.status}).`
    const code = body?.error?.code ?? 'REQUEST_FAILED'
    if (response.status === 401 && code === 'UNAUTHENTICATED') setToken('')
    throw new ApiError(message, code, response.status)
  }
  return body as T
}

export type WorkspaceData = {
  member: Member; preferences: Preferences; zones: ZoneDef[]; spots: Spot[]; forms: Forms; templates: Template[];
  members: Member[]; notifications: Notification[]; reviews: Review[]; billing: BillingState | null;
  billingView: { stage: string; locked: boolean; readOnly: boolean } | null;
  invoices: { id: string; number: string; amountMinor: number; amount: number; currency: string; status: string; method: string; reference?: string; date: number; periodStart?: number; periodEnd?: number }[];
  audit: AuditEntry[]; setup: string[]; limits: { spotLimit: number; spotCount: number }; serverNow: number;
}

export type SignInResult = { token: string; kind: 'member'; member: Member; requiresPasswordChange: boolean } | { token: string; kind: 'admin'; admin: { id: string; email: string; name: string; role: string }; mfa: boolean }

const scopeKey = (scope: Scope) => scope.type === 'hotel' ? 'hotel' : `${scope.type}:${scope.id}`

export const api = {
  request,
  signIn: (email: string, password: string) => request<SignInResult>('/auth/sign-in', { method: 'POST', body: { email, password }, token: '' }),
  trial: (input: TrialInput & { password: string; type: string; city: string }) => request<{ token: string; member: Member; workspace: { hotelId: string } }>('/auth/trial', { method: 'POST', token: '', body: {
    hotel: input.hotel, ownerName: input.member.name, email: input.member.email, phone: input.member.phone, password: input.password,
    rooms: input.rooms, areas: input.areas, plan: input.plan === 'Pro' || input.plan === 'Growth' ? input.plan : 'Starter', cycle: input.cycle,
    policyVersion: input.member.agreement?.version ?? 'prototype-2', type: input.type, city: input.city,
  } }),
  changePassword: (newPassword: string, currentPassword?: string) => request<{ member: Member }>('/auth/change-password', { method: 'POST', body: { newPassword, ...(currentPassword ? { currentPassword } : {}) } }),
  forgotPassword: (email: string) => request<{ ok: boolean; message?: string }>('/auth/forgot-password', { method: 'POST', body: { email }, token: '' }),
  signOut: () => request('/auth/sign-out', { method: 'POST' }),
  workspace: (signal?: AbortSignal) => request<WorkspaceData>('/workspace', { signal }),
  reviewsExportUrl: () => `${base}/reviews/export`,
  updateReview: (id: string, body: { action: 'read' | 'resolve' | 'reopen' | 'note'; note?: string }) => request<{ review: Review }>(`/reviews/${encodeURIComponent(id)}`, { method: 'PATCH', body }),
  createSpots: (spots: { zoneId: string; name: string }[]) => request<{ spots: Spot[] }>('/spots', { method: 'POST', body: { spots } }),
  updateSpot: (id: string, patch: { name?: string; active?: boolean }) => request<{ spot: Spot }>(`/spots/${encodeURIComponent(id)}`, { method: 'PATCH', body: patch }),
  createZone: (name: string) => request<{ zone: ZoneDef }>('/zones', { method: 'POST', body: { name } }),
  updateZone: (id: string, name: string) => request<{ zone: ZoneDef }>(`/zones/${encodeURIComponent(id)}`, { method: 'PATCH', body: { name } }),
  saveForm: (scope: Scope, body: FormBody) => request<{ form: unknown }>(`/forms/${encodeURIComponent(scopeKey(scope))}`, { method: 'PUT', body }),
  publishForm: (scope: Scope, body: FormBody) => request<{ version: number; warnings: string[] }>(`/forms/${encodeURIComponent(scopeKey(scope))}/publish`, { method: 'POST', body }),
  resetForm: (scope: Scope) => request<{ ok: boolean }>(`/forms/${encodeURIComponent(scopeKey(scope))}`, { method: 'DELETE' }),
  copyForm: (body: FormBody, scope: Scope, spotIds: string[]) => request<{ forms: Forms }>(`/forms/${encodeURIComponent(scopeKey(scope))}/copy`, { method: 'POST', body: { ...body, spotIds } }),
  saveTemplate: (name: string, questions: Question[]) => request<{ template: Template }>('/templates', { method: 'POST', body: { name, questions } }),
  deleteTemplate: (id: string) => request(`/templates/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  addMember: (body: { name: string; email: string; phone?: string; role: string; zones: string[]; password?: string }) => request<{ member: Member; temporaryPassword: string }>('/team', { method: 'POST', body }),
  updateMember: (id: string, body: { name?: string; phone?: string; role?: string; zones?: string[]; status?: string; password?: string }) => request<{ member: Member; temporaryPassword?: string }>(`/team/${encodeURIComponent(id)}`, { method: 'PATCH', body }),
  updateSettings: (body: Record<string, unknown>) => request<{ preferences: Preferences; member: Member }>('/settings', { method: 'PATCH', body }),
  billing: () => request('/billing'),
  checkout: (plan: string, cycle: string) => request<{ authorizationUrl: string; reference: string; mode: string }>('/billing/checkout', { method: 'POST', body: { plan, cycle } }),
  analytics: (period = 30, zoneId?: string) => request(`/analytics?period=${period}${zoneId ? `&zoneId=${encodeURIComponent(zoneId)}` : ''}`),
  markNotificationRead: (id: string) => request(`/notifications/${encodeURIComponent(id)}/read`, { method: 'PATCH' }),
  markAllNotificationsRead: () => request('/notifications/read-all', { method: 'POST' }),
  auditExportUrl: () => `${base}/audit/export`,
  guest: (token: string) => request<{ hotel: { name: string; logo: string }; spot: { id: string; name: string; zone: string; zoneId: string; active: boolean }; closed: boolean; questions: Question[]; cooldown?: { remainingMs: number; submittedAt: number } | null }>(`/guest/${encodeURIComponent(token)}`, { token: '', headers: { 'x-device-id': deviceId() } }),
  guestSubmit: (token: string, entry: { rating: number; values: Record<string, string>; comment: string; contact: string; name?: string; anonymous?: boolean }) => request<{ reference: string; status: string }>(`/guest/${encodeURIComponent(token)}/reviews`, { method: 'POST', token: '', headers: { 'x-device-id': deviceId() }, body: entry }),
  systemFeedback: (token: string, entry: { rating: number; comment?: string }) => request<{ ok: boolean }>(`/guest/${encodeURIComponent(token)}/system-feedback`, { method: 'POST', token: '', body: entry }),
  status: (ref: string) => request<{ ref: string; status: 'New' | 'Read' | 'Resolved'; createdAt?: number; readAt?: number; resolvedAt?: number; resolutionNote?: string }>(`/status/${encodeURIComponent(ref.trim())}`, { token: '' }),
}
