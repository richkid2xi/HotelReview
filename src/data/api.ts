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
export type AdminProfile = { id: string; email: string; name: string; role: string }
const ADMIN_KEY = 'revanta.admin'
export const getStoredAdmin = (): AdminProfile | null => { try { const raw = localStorage.getItem(ADMIN_KEY); return raw ? JSON.parse(raw) as AdminProfile : null } catch { return null } }
export const setStoredAdmin = (admin: AdminProfile | null) => { try { if (admin) localStorage.setItem(ADMIN_KEY, JSON.stringify(admin)); else localStorage.removeItem(ADMIN_KEY) } catch { /* Storage may be unavailable. */ } }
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

export type SignInResult = { token: string; kind: 'member'; member: Member; requiresPasswordChange: boolean } | { token: string; kind: 'admin'; admin: AdminProfile; mfa: boolean }

export type AdminProperty = {
  id: string; name: string; city: string | null; address: string | null; contactEmail: string | null; phone: string | null;
  owner: { name: string; email: string; phone: string | null } | null;
  plan: string | null; cycle: string | null; status: string | null; stage: string; readOnly: boolean; suspendedAt: number | null;
  trialEndsAt: number | null; paidUntil: number | null; spotCount: number; memberCount: number; zoneCount: number;
  reviews30d: number; lastPaymentAt: number | null; lastPaymentAmountMinor: number | null; createdAt: number;
}
export type AdminInvoice = { id: string; number: string; amountMinor: number; currency: string; status: string; method: string; reference?: string; notes?: string; periodStart: number | null; periodEnd: number | null; paidAt: number | null; createdAt: number }
export type AdminReminder = { id: string; hotelId?: string; hotelName?: string; channel: string; kind: string; daysBefore?: number | null; status: string; recipient?: string; subject?: string; body?: string; error?: string | null; dedupeKey?: string; sentAt: number | null; createdAt: number }
export type AdminReminderRow = AdminReminder & { hotelId: string; hotelName: string; recipient: string; subject: string; body: string; error: string | null }
export type AdminPropertyDetail = { property: AdminProperty; invoices: AdminInvoice[]; reminders: AdminReminder[] }
export type AdminOverview = { properties: number; members: number; spots: number; reviews30d: number; reminders: number; suspended: number; stages: Record<string, number>; plans: Record<string, number> }
export type AdminList<T> = { items: T[]; page: number; pageSize: number; total: number; hasMore: boolean }
export type AdminFeedbackRow = { id: string; hotelId: string | null; spotId: string | null; rating: number; comment: string | null; createdAt: number }
export type AdminFeedback = AdminList<AdminFeedbackRow> & { average: number }
export type AdminAuditRow = { id: string; time: number; adminEmail: string; action: string; hotelId: string | null; target: string; details: string | null; before: string | null; after: string | null }

const scopeKey = (scope: Scope) => scope.type === 'hotel' ? 'hotel' : `${scope.type}:${scope.id}`
const query = (params: Record<string, string | number | undefined>) => { const search = new URLSearchParams(); for (const [key, value] of Object.entries(params)) if (value !== undefined && value !== '') search.set(key, String(value)); const text = search.toString(); return text ? `?${text}` : '' }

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
  adminMe: () => request<{ admin: AdminProfile }>('/admin/me'),
  adminOverview: () => request<AdminOverview>('/admin/overview'),
  adminProperties: (params: { q?: string; page?: number; pageSize?: number } = {}) => request<AdminList<AdminProperty>>(`/admin/properties${query(params)}`),
  adminProperty: (hotelId: string) => request<AdminPropertyDetail>(`/admin/properties/${encodeURIComponent(hotelId)}`),
  adminRecordPayment: (hotelId: string, body: { amountMinor: number; method: 'MANUAL' | 'BANK' | 'CASH' | 'MOMO'; reference: string; periodDays: number; note?: string }) => request<{ invoice: AdminInvoice; paidUntil: number; status: string }>(`/admin/properties/${encodeURIComponent(hotelId)}/payments`, { method: 'POST', body }),
  adminExtend: (hotelId: string, body: { days: number; note?: string }) => request<{ trialEndsAt: number | null; paidUntil: number | null; status: string }>(`/admin/properties/${encodeURIComponent(hotelId)}/extend`, { method: 'POST', body }),
  adminSuspend: (hotelId: string, body: { reason?: string } = {}) => request<{ suspendedAt: number | null; readOnly: boolean }>(`/admin/properties/${encodeURIComponent(hotelId)}/suspend`, { method: 'POST', body }),
  adminReactivate: (hotelId: string) => request<{ suspendedAt: null; status: string; stage: string; readOnly: boolean }>(`/admin/properties/${encodeURIComponent(hotelId)}/reactivate`, { method: 'POST' }),
  adminReminders: (params: { hotelId?: string; channel?: string; kind?: string; page?: number; pageSize?: number } = {}) => request<AdminList<AdminReminderRow>>(`/admin/reminders${query(params)}`),
  adminSendReminders: (body: { hotelIds: string[]; channels: ('EMAIL' | 'SMS')[]; subject?: string; message?: string }) => request<{ queued: number; skipped: number; requestId: string }>('/admin/reminders', { method: 'POST', body }),
  adminSystemFeedback: (params: { page?: number; pageSize?: number } = {}) => request<AdminFeedback>(`/admin/system-feedback${query(params)}`),
  adminAudit: (params: { page?: number; pageSize?: number } = {}) => request<AdminList<AdminAuditRow>>(`/admin/audit${query(params)}`),
  adminRunJobs: (limit = 25) => request<{ processed: number; done: number; retried: number; failed: number }>('/admin/jobs/run', { method: 'POST', body: { limit } }),
}
