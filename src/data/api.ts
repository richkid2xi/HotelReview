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
export type AdminProfile = { id: string; email: string; name: string; role: string; roleLabel?: string; permissions?: string[] }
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
  owner: { name: string; email: string; phone: string | null; lastLoginAt?: number | null } | null;
  plan: string | null; cycle: string | null; status: string | null; stage: string; readOnly: boolean; suspendedAt: number | null;
  trialEndsAt: number | null; paidUntil: number | null; spotCount: number; memberCount: number; zoneCount: number;
  reviews30d: number; lastPaymentAt: number | null; lastPaymentAmountMinor: number | null; createdAt: number; archivedAt: number | null;
}
export type AdminInvoice = { id: string; number: string; amountMinor: number; currency: string; status: string; method: string; reference?: string; notes?: string; periodStart: number | null; periodEnd: number | null; paidAt: number | null; createdAt: number }
export type AdminBillingInvoice = AdminInvoice & { hotelId: string; hotelName: string }
export type AdminReminder = { id: string; hotelId?: string; hotelName?: string; channel: string; kind: string; daysBefore?: number | null; status: string; recipient?: string; subject?: string; body?: string; error?: string | null; dedupeKey?: string; sentAt: number | null; createdAt: number }
export type AdminReminderRow = AdminReminder & { hotelId: string; hotelName: string; recipient: string; subject: string; body: string; error: string | null }
export type AdminPropertyDetail = {
  property: AdminProperty; invoices: AdminInvoice[]; reminders: AdminReminder[];
  team: { id: string; name: string; email: string; phone: string | null; role: string; status: string; firstLogin: boolean; lastLoginAt: number | null; zoneCount: number; createdAt: number }[];
  zones: { id: string; name: string; spots: number; reviews: number }[];
  spots: { id: string; name: string; zoneId: string; zoneName: string; publicToken: string; active: boolean; scans: number; hourlyLimit: number }[];
  usage: { spots: number; zones: number; members: number; reviewsTotal: number; reviews30d: number; scans30d: number };
  lastLoginAt: number | null;
  notes: { id: string; adminEmail: string; body: string; createdAt: number }[];
  activity: { id: string; time: number; adminEmail: string; action: string; details: string | null; source: string }[];
}
export type AdminOverview = {
  properties: number; archived: number; members: number; spots: number; reviews30d: number; reminders: number; suspended: number;
  active: number; trial: number; expiring7: number; expired: number; monthlyRevenueMinor: number; monthlyPayments: number;
  lockedReviewsWaiting: number; failedJobs: number; stages: Record<string, number>; plans: Record<string, number>;
  needsAction: { hotelId: string; hotelName: string; reason: string; stage: string; at: number | null }[];
}
export type AdminList<T> = { items: T[]; page: number; pageSize: number; total: number; hasMore: boolean }
export type AdminFeedbackRow = { id: string; hotelId: string | null; spotId: string | null; rating: number; comment: string | null; createdAt: number }
export type AdminFeedback = AdminList<AdminFeedbackRow> & { average: number }
export type AdminAuditRow = { id: string; time: number; adminEmail: string; action: string; hotelId: string | null; target: string; details: string | null; before: string | null; after: string | null }
export type AdminOnboardingItem = { hotelId: string; hotelName: string; invited: boolean; loggedIn: boolean; zonesAdded: boolean; qrReady: boolean; firstReview: boolean; complete: boolean; stuck: boolean; stuckReason: string | null; daysSinceCreated: number; archived: boolean }
export type AdminOnboarding = { items: AdminOnboardingItem[]; summary: { total: number; complete: number; stuck: number; stages: Record<string, number> } }
export type AdminReceipt = { invoiceNumber: string; hotelId: string; hotelName: string; hotelEmail: string | null; hotelAddress: string | null; amountMinor: number; amount: number; currency: string; status: string; method: string; reference: string | null; notes: string | null; periodStart: number | null; periodEnd: number | null; paidAt: number | null; createdAt: number; issuedBy: string }
export type AdminViewSession = { id: string; hotelId: string; hotelName: string; reason: string; expiresAt: number }
export type AdminViewAs = {
  session: { id: string; reason: string; expiresAt: number; readOnly: boolean };
  hotel: { name: string; city: string | null; address: string | null; contactEmail: string | null; phone: string | null; logo: string | null; lowAlerts: boolean; summary: boolean };
  billing: { plan: string; cycle: string; stage: string; readOnly: boolean; activeTrial: boolean; trialDays: number | null; paymentDays: number | null; graceDays: number | null } | null;
  zones: { id: string; name: string }[];
  spots: { id: string; zone: string; name: string; scans: number; active: boolean; publicToken: string }[];
  team: { id: string; name: string; email: string; role: string; status: string }[];
  reviews: { id: string; ref: string; guest: string; zone: string; spotId: string; rating: number; comment: string; answers: { prompt: string; value: string }[]; status: string; createdAt: number }[];
  notes: { id: string; body: string; adminEmail: string; createdAt: number }[];
}
export type AdminTeamMember = { id: string; email: string; name: string; role: string; roleLabel: string; permissions: string[]; effectivePermissions?: string[]; active: boolean; createdAt: number; actions: number }
export type AdminTeam = { items: AdminTeamMember[]; roles: { id: string; label: string; description: string }[]; availablePermissions: string[] }
export type AdminActionRow = { id: string; time: number; action: string; hotelId: string | null; target: string; details: string | null; before: string | null; after: string | null }
export type AdminUserRow = { id: string; name: string; email: string; phone: string | null; role: string; status: string; firstLogin: boolean; lastLoginAt: number | null; createdAt: number; hotelId: string; hotelName: string; hasAuth: boolean; otpPending: boolean; otpExpiresAt: number | null }
export type AdminTicket = { id: string; hotelId: string | null; hotelName: string | null; subject: string; body: string; status: string; priority: string; assigneeId: string | null; assigneeEmail: string | null; createdByEmail: string | null; createdAt: number; updatedAt: number }
export type AdminTicketEvent = { id: string; kind: string; authorEmail: string; body: string; createdAt: number }
export type AdminTickets = AdminList<AdminTicket> & { assignees: { id: string; name: string; email: string }[] }
export type AdminAnnouncement = { id: string; title: string; body: string; audience: string; inApp: boolean; email: boolean; filter: Record<string, unknown> | null; recipientsCount: number; createdByEmail: string; createdAt: number }
export type AdminTemplate = { id: string; name: string; questions: Question[]; builtin: boolean; isDefault: boolean; position: number; updatedAt?: number; updatedByEmail?: string | null }
export type AdminAbuseReview = { id: string; reference: string; hotelId: string; hotelName: string; spotId: string; spotName: string; zoneId: string; rating: number; flagged: boolean; flagReason: string | null; flaggedAt: number | null; deviceSignal: string | null; ipSignal: string | null; createdAt: number }
export type AdminAbuseSpot = { id: string; hotelId: string; hotelName: string; zoneId: string; zoneName: string; name: string; publicToken: string; active: boolean; scans: number; hourlyLimit: number; createdAt: number }
export type AdminHealth = {
  database: boolean;
  modes: Record<string, string>;
  jobs: { pending: number; failed: number; recent: { id: string; kind: string; status: string; at: number; error: string | null }[] };
  lastJobRun: { kind: string; status: string; at: number } | null;
  lastReminderScan: { status: string; at: number; error: string | null } | null;
  failedEmails: { count: number; items: { id: string; kind: string; to: string | null; error: string | null; at: number; source: string }[] };
  failedWebhooks: { total: number; count: number; items: { id: string; event: string; reference: string | null; error: string | null; signatureValid: boolean; at: number }[] };
  apiErrors: { total: number; count: number; items: { id: string; method: string; path: string; status: number; code: string | null; message: string; at: number }[] };
}
export type AdminSearchResults = { hotels: { id: string; name: string; city: string | null; archived: boolean }[]; users: { id: string; name: string; email: string; role: string; status: string; hotelId: string; hotelName: string }[]; tickets: { id: string; subject: string; status: string; hotelName: string | null }[] }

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
  resetPassword: (accessToken: string, newPassword: string) => request<{ ok: boolean }>('/auth/reset-password', { method: 'POST', token: '', body: { accessToken, newPassword } }),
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
  clearNotifications: (ids?: string[], all?: boolean) => request('/notifications', { method: 'DELETE', body: { ...(ids ? { ids } : {}), ...(all ? { all: true } : {}) } }),
  auditExportUrl: () => `${base}/audit/export`,
  guest: (token: string) => request<{ hotel: { name: string; logo: string }; spot: { id: string; name: string; zone: string; zoneId: string; active: boolean }; closed: boolean; questions: Question[]; cooldown?: { remainingMs: number; submittedAt: number } | null }>(`/guest/${encodeURIComponent(token)}`, { token: '', headers: { 'x-device-id': deviceId() } }),
  guestSubmit: (token: string, entry: { rating: number; values: Record<string, string>; comment: string; contact: string; name?: string; anonymous?: boolean }) => request<{ reference: string; status: string }>(`/guest/${encodeURIComponent(token)}/reviews`, { method: 'POST', token: '', headers: { 'x-device-id': deviceId() }, body: entry }),
  systemFeedback: (token: string, entry: { rating: number; comment?: string }) => request<{ ok: boolean }>(`/guest/${encodeURIComponent(token)}/system-feedback`, { method: 'POST', token: '', body: entry }),
  status: (ref: string) => request<{ ref: string; status: 'New' | 'Read' | 'Resolved'; createdAt?: number; readAt?: number; resolvedAt?: number; resolutionNote?: string }>(`/status/${encodeURIComponent(ref.trim())}`, { token: '' }),
  adminMe: () => request<{ admin: AdminProfile }>('/admin/me'),
  adminOverview: () => request<AdminOverview>('/admin/overview'),
  adminProperties: (params: { q?: string; stage?: string; plan?: string; archived?: string; page?: number; pageSize?: number } = {}) => request<AdminList<AdminProperty>>(`/admin/properties${query(params)}`),
  adminProperty: (hotelId: string) => request<AdminPropertyDetail>(`/admin/properties/${encodeURIComponent(hotelId)}`),
  adminCreateProperty: (body: Record<string, unknown>) => request<{ property: { id: string; name: string; plan: string; stage: string; status: string }; owner: { id: string; name: string; email: string; status: string }; zones: { id: string; name: string }[]; spots: { id: string; name: string; zoneId: string; publicToken: string }[]; temporaryPassword: string }>('/admin/properties', { method: 'POST', body }),
  adminUpdateProperty: (hotelId: string, body: Record<string, unknown>) => request<{ property: { id: string; name: string } }>(`/admin/properties/${encodeURIComponent(hotelId)}`, { method: 'PATCH', body }),
  adminInviteOwner: (hotelId: string) => request<{ ok: boolean; temporaryPassword: string }>(`/admin/properties/${encodeURIComponent(hotelId)}/invite`, { method: 'POST' }),
  adminChangePlan: (hotelId: string, body: { plan: string; cycle?: string }) => request<{ plan: string; cycle: string; status: string }>(`/admin/properties/${encodeURIComponent(hotelId)}/plan`, { method: 'PATCH', body }),
  adminArchive: (hotelId: string) => request<{ archivedAt: number }>(`/admin/properties/${encodeURIComponent(hotelId)}/archive`, { method: 'POST' }),
  adminRestore: (hotelId: string) => request<{ archivedAt: null }>(`/admin/properties/${encodeURIComponent(hotelId)}/restore`, { method: 'POST' }),
  adminAddNote: (hotelId: string, body: string) => request<{ note: { id: string; adminEmail: string; body: string; createdAt: number } }>(`/admin/properties/${encodeURIComponent(hotelId)}/notes`, { method: 'POST', body: { body } }),
  adminDeleteNote: (hotelId: string, noteId: string) => request<{ ok: boolean }>(`/admin/properties/${encodeURIComponent(hotelId)}/notes/${encodeURIComponent(noteId)}`, { method: 'DELETE' }),
  adminActivity: (hotelId: string, params: { page?: number; pageSize?: number } = {}) => request<AdminList<{ id: string; source: string; time: number; actor: string; action: string; target: string; details: string | null; before: string | null; after: string | null }>>(`/admin/properties/${encodeURIComponent(hotelId)}/activity${query(params)}`),
  adminOnboarding: () => request<AdminOnboarding>('/admin/onboarding'),
  adminBillingInvoices: (params: { q?: string; hotelId?: string; method?: string; status?: string; page?: number; pageSize?: number } = {}) => request<AdminList<AdminBillingInvoice> & { paidTotalMinor: number }>(`/admin/billing/invoices${query(params)}`),
  adminReceipt: (invoiceId: string) => request<{ receipt: AdminReceipt }>(`/admin/invoices/${encodeURIComponent(invoiceId)}/receipt`),
  adminStartViewAs: (hotelId: string, reason: string) => request<{ session: AdminViewSession }>(`/admin/properties/${encodeURIComponent(hotelId)}/view-as`, { method: 'POST', body: { reason } }),
  adminViewAs: (sessionId: string) => request<AdminViewAs>(`/admin/view-as/${encodeURIComponent(sessionId)}`),
  adminEndViewAs: (sessionId: string) => request<{ ok: boolean }>(`/admin/view-as/${encodeURIComponent(sessionId)}`, { method: 'DELETE' }),
  adminSearch: (q: string) => request<AdminSearchResults>(`/admin/search${query({ q })}`),
  adminAdmins: () => request<AdminTeam>('/admin/admins'),
  adminCreateAdmin: (body: { name: string; email: string; role: string; permissions?: string[]; password?: string }) => request<{ admin: AdminTeamMember; temporaryPassword: string }>('/admin/admins', { method: 'POST', body }),
  adminUpdateAdmin: (id: string, body: { name?: string; role?: string; permissions?: string[]; active?: boolean }) => request<{ admin: AdminTeamMember }>(`/admin/admins/${encodeURIComponent(id)}`, { method: 'PATCH', body }),
  adminDeactivateAdmin: (id: string) => request<{ ok: boolean; active: boolean }>(`/admin/admins/${encodeURIComponent(id)}/deactivate`, { method: 'POST' }),
  adminAdminActions: (id: string, params: { page?: number; pageSize?: number } = {}) => request<AdminList<AdminActionRow> & { admin: { id: string; email: string; name: string; roleLabel: string } }>(`/admin/admins/${encodeURIComponent(id)}/actions${query(params)}`),
  adminUsers: (params: { q?: string; hotelId?: string; status?: string; page?: number; pageSize?: number } = {}) => request<AdminList<AdminUserRow>>(`/admin/users${query(params)}`),
  adminResetLink: (userId: string) => request<{ ok: boolean; sent: boolean }>(`/admin/users/${encodeURIComponent(userId)}/reset-link`, { method: 'POST' }),
  adminOneTimePassword: (userId: string, expiresInMinutes = 60) => request<{ temporaryPassword: string; expiresAt: number }>(`/admin/users/${encodeURIComponent(userId)}/one-time-password`, { method: 'POST', body: { expiresInMinutes } }),
  adminResendVerification: (userId: string) => request<{ ok: boolean; sent: boolean }>(`/admin/users/${encodeURIComponent(userId)}/resend-verification`, { method: 'POST' }),
  adminUnlockUser: (userId: string) => request<{ ok: boolean; status: string }>(`/admin/users/${encodeURIComponent(userId)}/unlock`, { method: 'POST' }),
  adminRevokeSessions: (userId: string) => request<{ ok: boolean; revokedAt: number }>(`/admin/users/${encodeURIComponent(userId)}/revoke-sessions`, { method: 'POST' }),
  adminTickets: (params: { status?: string; assignee?: string; q?: string; page?: number; pageSize?: number } = {}) => request<AdminTickets>(`/admin/tickets${query(params)}`),
  adminCreateTicket: (body: { hotelId?: string; hotelName?: string; subject: string; body: string; priority?: string; createdByEmail?: string }) => request<{ ticket: AdminTicket }>('/admin/tickets', { method: 'POST', body }),
  adminTicket: (ticketId: string) => request<{ ticket: AdminTicket; events: AdminTicketEvent[] }>(`/admin/tickets/${encodeURIComponent(ticketId)}`),
  adminUpdateTicket: (ticketId: string, body: { status?: string; priority?: string; assigneeId?: string | null }) => request<{ ticket: AdminTicket }>(`/admin/tickets/${encodeURIComponent(ticketId)}`, { method: 'PATCH', body }),
  adminAddTicketNote: (ticketId: string, body: string) => request<{ event: AdminTicketEvent }>(`/admin/tickets/${encodeURIComponent(ticketId)}/notes`, { method: 'POST', body: { body } }),
  adminAnnouncements: (params: { page?: number; pageSize?: number } = {}) => request<AdminList<AdminAnnouncement>>(`/admin/announcements${query(params)}`),
  adminSendAnnouncement: (body: { title: string; body: string; audience: 'ALL' | 'FILTERED'; filter?: Record<string, unknown>; inApp: boolean; email: boolean }) => request<{ announcement: AdminAnnouncement; recipients: number; notifications: number; emailsQueued: number }>('/admin/announcements', { method: 'POST', body }),
  adminTemplates: () => request<{ items: AdminTemplate[] }>('/admin/templates'),
  adminSaveTemplate: (body: { name: string; questions: Question[]; isDefault?: boolean; position?: number }) => request<{ template: AdminTemplate }>('/admin/templates', { method: 'POST', body }),
  adminUpdateTemplate: (id: string, body: { name?: string; questions?: Question[]; isDefault?: boolean; position?: number }) => request<{ template: AdminTemplate }>(`/admin/templates/${encodeURIComponent(id)}`, { method: 'PATCH', body }),
  adminDeleteTemplate: (id: string) => request<{ ok: boolean }>(`/admin/templates/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  adminAbuseReviews: (params: { flagged?: string; hotelId?: string; q?: string; page?: number; pageSize?: number } = {}) => request<AdminList<AdminAbuseReview>>(`/admin/abuse/reviews${query(params)}`),
  adminFlagReview: (id: string, reason?: string) => request<{ ok: boolean; flagged: boolean }>(`/admin/abuse/reviews/${encodeURIComponent(id)}/flag`, { method: 'POST', body: reason ? { reason } : {} }),
  adminUnflagReview: (id: string) => request<{ ok: boolean; flagged: boolean }>(`/admin/abuse/reviews/${encodeURIComponent(id)}/unflag`, { method: 'POST' }),
  adminAbuseSpots: (params: { q?: string; page?: number; pageSize?: number } = {}) => request<AdminList<AdminAbuseSpot>>(`/admin/abuse/spots${query(params)}`),
  adminUpdateAbuseSpot: (id: string, body: { active?: boolean; hourlyLimit?: number }) => request<{ spot: { id: string; name: string; active: boolean; hourlyLimit: number; publicToken: string } }>(`/admin/abuse/spots/${encodeURIComponent(id)}`, { method: 'PATCH', body }),
  adminRegenerateSpot: (id: string) => request<{ spot: { id: string; name: string; active: boolean; hourlyLimit: number; publicToken: string } }>(`/admin/abuse/spots/${encodeURIComponent(id)}/regenerate-token`, { method: 'POST' }),
  adminHealth: () => request<AdminHealth>('/admin/health'),
  adminDownload: async (path: string, filename: string) => {
    const token = getToken()
    const response = await fetch(`${base}${path}`, { headers: { Accept: 'text/csv', ...(token ? { Authorization: `Bearer ${token}` } : {}) } })
    if (!response.ok) throw new ApiError('The download failed.', 'DOWNLOAD_FAILED', response.status)
    const blob = await response.blob()
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = filename
    anchor.click()
    setTimeout(() => URL.revokeObjectURL(url), 2000)
  },
  adminRecordPayment: (hotelId: string, body: { amountMinor: number; method: 'MANUAL' | 'BANK' | 'CASH' | 'MOMO'; reference: string; periodDays: number; note?: string }) => request<{ invoice: AdminInvoice; paidUntil: number; status: string }>(`/admin/properties/${encodeURIComponent(hotelId)}/payments`, { method: 'POST', body }),
  adminExtend: (hotelId: string, body: { days: number; note?: string }) => request<{ trialEndsAt: number | null; paidUntil: number | null; status: string }>(`/admin/properties/${encodeURIComponent(hotelId)}/extend`, { method: 'POST', body }),
  adminSuspend: (hotelId: string, body: { reason?: string } = {}) => request<{ suspendedAt: number | null; readOnly: boolean }>(`/admin/properties/${encodeURIComponent(hotelId)}/suspend`, { method: 'POST', body }),
  adminReactivate: (hotelId: string) => request<{ suspendedAt: null; status: string; stage: string; readOnly: boolean }>(`/admin/properties/${encodeURIComponent(hotelId)}/reactivate`, { method: 'POST' }),
  adminReminders: (params: { hotelId?: string; channel?: string; kind?: string; page?: number; pageSize?: number } = {}) => request<AdminList<AdminReminderRow>>(`/admin/reminders${query(params)}`),
  adminSendReminders: (body: { hotelIds: string[]; channels: ('EMAIL' | 'SMS')[]; subject?: string; message?: string }) => request<{ queued: number; skipped: number; requestId: string }>('/admin/reminders', { method: 'POST', body }),
  adminSystemFeedback: (params: { page?: number; pageSize?: number } = {}) => request<AdminFeedback>(`/admin/system-feedback${query(params)}`),
  adminAudit: (params: { q?: string; action?: string; adminId?: string; hotelId?: string; page?: number; pageSize?: number } = {}) => request<AdminList<AdminAuditRow>>(`/admin/audit${query(params)}`),
  adminRunJobs: (limit = 25) => request<{ processed: number; done: number; retried: number; failed: number }>('/admin/jobs/run', { method: 'POST', body: { limit } }),
}
