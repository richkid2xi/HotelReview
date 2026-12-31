import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import { createClient } from '@supabase/supabase-js'
import nodemailer from 'nodemailer'
import type { Env } from '../config/env.js'
import { AppError, serviceUnavailable } from '../lib/errors.js'
import type { Logger } from '../lib/logger.js'
import type { AiAdapter, AiSummaryInput, AuthAdapter, AuthUser, EmailAdapter, MessageInput, PaymentAdapter, PaymentInitInput, PaymentWebhook, SignInResult, SmsAdapter } from './types.js'

// ---------- Supabase Auth adapter ----------

function decodeJwtPayload(token: string): Record<string, unknown> {
  try {
    const part = token.split('.')[1]
    return part ? JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as Record<string, unknown> : {}
  } catch { return {} }
}

export function createSupabaseAuthAdapter(env: Env): AuthAdapter {
  const url = env.supabaseUrl ?? ''
  const admin = createClient(url, env.supabaseServiceRoleKey ?? '', { auth: { persistSession: false, autoRefreshToken: false } })
  const disabled = () => new AppError(503, 'AUTH_NOT_CONFIGURED', 'Supabase Auth is not configured.')
  // Short-lived cache so one page load does not call Supabase Auth for every request.
  const verifiedTokens = new Map<string, { user: AuthUser; expiresAt: number }>()
  const verifyCacheMs = 60_000
  const adapter: AuthAdapter = {
    mode: 'supabase',
    async signUp({ email, name, password }) {
      const clean = email.trim().toLowerCase()
      const { data, error } = await admin.auth.admin.createUser({ email: clean, password, email_confirm: true, user_metadata: { name } })
      if (error || !data.user) throw new AppError(409, 'SIGNUP_FAILED', error?.message ?? 'Could not create the sign-in account.')
      const result = await adapter.signIn({ email: clean, password })
      if (!result) throw new AppError(502, 'AUTH_FAILED', 'The account was created but sign-in failed.')
      return { authUserId: data.user.id, token: result.token }
    },
    async signIn({ email, password }): Promise<SignInResult | null> {
      const clean = email.trim().toLowerCase()
      const response = await fetch(`${url}/auth/v1/token?grant_type=password`, {
        method: 'POST', headers: { apikey: env.supabaseAnonKey ?? '', 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: clean, password }),
      })
      if (!response.ok) return null
      const data = await response.json() as { access_token?: string; user?: { id: string; email?: string } }
      if (!data.access_token || !data.user) return null
      const claims = decodeJwtPayload(data.access_token)
      return { authUserId: data.user.id, token: data.access_token, mfa: claims.aal === 'aal2' }
    },
    async verifyToken(token): Promise<AuthUser | null> {
      const key = createHash('sha256').update(token).digest('hex')
      const now = Date.now()
      const cached = verifiedTokens.get(key)
      if (cached && cached.expiresAt > now) return cached.user
      if (cached) verifiedTokens.delete(key)
      const response = await fetch(`${url}/auth/v1/user`, { headers: { apikey: env.supabaseAnonKey ?? '', Authorization: `Bearer ${token}` } })
      if (!response.ok) return null
      const user = await response.json() as { id?: string; email?: string }
      if (!user.id) return null
      const claims = decodeJwtPayload(token)
      const verified: AuthUser = { id: user.id, email: user.email ?? '', mfa: claims.aal === 'aal2', iat: typeof claims.iat === 'number' ? claims.iat * 1000 : 0 }
      const expiresAt = typeof claims.exp === 'number' ? claims.exp * 1000 : now + verifyCacheMs
      const ttl = Math.max(5_000, Math.min(verifyCacheMs, expiresAt - now))
      if (verifiedTokens.size > 5_000) {
        for (const [entryKey, entry] of verifiedTokens) if (entry.expiresAt <= now) verifiedTokens.delete(entryKey)
      }
      verifiedTokens.set(key, { user: verified, expiresAt: now + ttl })
      return verified
    },
    async createUser({ email, name, password }) {
      const clean = email.trim().toLowerCase()
      const { data, error } = await admin.auth.admin.createUser({ email: clean, password, email_confirm: true, user_metadata: { name } })
      if (error || !data.user) throw new AppError(409, 'INVITE_FAILED', error?.message ?? 'Could not create the sign-in account.')
      return { authUserId: data.user.id }
    },
    async setPassword(authUserId, password) {
      const { error } = await admin.auth.admin.updateUserById(authUserId, { password })
      if (error) throw new AppError(502, 'PASSWORD_UPDATE_FAILED', error.message)
    },
    async updateEmail(authUserId, email) {
      const { error } = await admin.auth.admin.updateUserById(authUserId, { email: email.trim().toLowerCase(), email_confirm: true })
      if (error) throw new AppError(409, 'EMAIL_UPDATE_FAILED', error.message)
    },
    async requestPasswordReset(email) {
      const clean = email.trim().toLowerCase()
      const { data, error } = await admin.auth.admin.generateLink({ type: 'recovery', email: clean, options: { redirectTo: `${env.appUrl}/reset-password` } })
      if (error || !data) return null
      const properties = data.properties as { action_link?: string } | undefined
      return properties?.action_link ? { link: properties.action_link } : null
    },
    async resendVerification(email) {
      const clean = email.trim().toLowerCase()
      const { error } = await admin.auth.resend({ type: 'signup', email: clean })
      if (error) throw new AppError(502, 'VERIFICATION_RESEND_FAILED', error.message)
      return { sent: true }
    },
    async ban(authUserId) {
      const { error } = await admin.auth.admin.updateUserById(authUserId, { ban_duration: '876000h' })
      if (error) throw new AppError(502, 'AUTH_BAN_FAILED', error.message)
    },
    async unban(authUserId) {
      const { error } = await admin.auth.admin.updateUserById(authUserId, { ban_duration: 'none' })
      if (error) throw new AppError(502, 'AUTH_UNBAN_FAILED', error.message)
    },
  }
  void disabled
  return adapter
}

export function createDisabledAuthAdapter(): AuthAdapter {
  const fail = async (): Promise<never> => { throw new AppError(503, 'AUTH_NOT_CONFIGURED', 'Sign-in is not configured on this server.') }
  return {
    mode: 'disabled', signUp: fail, signIn: fail, verifyToken: fail, createUser: fail, setPassword: fail, updateEmail: fail, requestPasswordReset: fail, resendVerification: fail, ban: fail, unban: fail,
  }
}

// ---------- Paystack / fake payment ----------

const localPaystackSecret = (env: Env) => env.paystackSecretKey || 'local-paystack-secret'
const signBody = (body: Buffer, secret: string) => createHmac('sha512', secret).update(body).digest('hex')
const signatureMatches = (body: Buffer, signature: string | undefined, secret: string) => {
  if (!signature) return false
  const expected = Buffer.from(signBody(body, secret), 'hex')
  const actual = Buffer.from(signature, 'hex')
  return expected.length === actual.length && timingSafeEqual(expected, actual)
}

export function createPaystackAdapter(env: Env): PaymentAdapter {
  const secret = env.paystackSecretKey ?? ''
  return {
    mode: 'paystack',
    async initialize(input: PaymentInitInput) {
      const response = await fetch('https://api.paystack.co/transaction/initialize', {
        method: 'POST', headers: { Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: input.email, amount: input.amountMinor, currency: input.currency, reference: input.reference, callback_url: input.callbackUrl, metadata: input.metadata }),
      })
      const data = await response.json().catch(() => null) as { status?: boolean; message?: string; data?: { authorization_url?: string; reference?: string } } | null
      if (!response.ok || !data?.status || !data.data?.authorization_url) throw new AppError(502, 'PAYSTACK_ERROR', data?.message ?? 'Paystack could not start the payment.')
      return { authorizationUrl: data.data.authorization_url, reference: data.data.reference ?? input.reference }
    },
    verifyWebhook(rawBody, signature) {
      return signatureMatches(rawBody, signature, secret)
    },
    parseWebhook(rawBody): PaymentWebhook {
      const payload = JSON.parse(rawBody.toString('utf8')) as { event?: string; data?: { reference?: string; amount?: number; currency?: string; status?: string; customer?: { customer_code?: string }; paid_at?: string; metadata?: Record<string, unknown> } }
      return {
        event: payload.event ?? '',
        reference: payload.data?.reference ?? '',
        amountMinor: Number(payload.data?.amount ?? 0),
        currency: payload.data?.currency ?? 'GHS',
        status: payload.data?.status ?? '',
        customerCode: payload.data?.customer?.customer_code,
        paidAt: payload.data?.paid_at ? new Date(payload.data.paid_at) : undefined,
        metadata: payload.data?.metadata,
      }
    },
  }
}

export function createFakePaymentAdapter(env: Env): PaymentAdapter {
  return {
    mode: 'fake',
    async initialize(input) {
      const authorizationUrl = `${env.publicApiUrl}/api/billing/fake-checkout?reference=${encodeURIComponent(input.reference)}`
      return { authorizationUrl, reference: input.reference }
    },
    verifyWebhook(rawBody, signature) {
      return signatureMatches(rawBody, signature, localPaystackSecret(env))
    },
    parseWebhook: createPaystackAdapter({ ...env, paystackSecretKey: localPaystackSecret(env) }).parseWebhook,
  }
}

export function createDisabledPaymentAdapter(): PaymentAdapter {
  const fail = async (): Promise<never> => { throw serviceUnavailable('Payments are not configured on this server.', 'PAYMENT_NOT_CONFIGURED') }
  return {
    mode: 'disabled', initialize: fail,
    verifyWebhook: () => false,
    parseWebhook: () => { throw serviceUnavailable('Payments are not configured on this server.', 'PAYMENT_NOT_CONFIGURED') },
  }
}

export function signLocalWebhook(body: string | Buffer, env: Env): string {
  return signBody(Buffer.isBuffer(body) ? body : Buffer.from(body), localPaystackSecret(env))
}

// ---------- Email / SMS ----------

export function createFakeEmailAdapter(prisma: { outboxMessage: { create: (args: { data: { hotelId?: string; channel: 'EMAIL'; kind: string; recipient: string; subject?: string; body: string; provider: string } }) => Promise<unknown> } }, logger?: Logger): EmailAdapter {
  return {
    mode: 'fake',
    async send(input: MessageInput) {
      await prisma.outboxMessage.create({ data: { hotelId: input.hotelId, channel: 'EMAIL', kind: input.kind, recipient: input.to, subject: input.subject, body: input.body, provider: 'fake' } })
      logger?.info('Fake email recorded.', { kind: input.kind })
    },
  }
}

export function createResendEmailAdapter(env: Env): EmailAdapter {
  return {
    mode: 'resend',
    async send(input: MessageInput) {
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST', headers: { Authorization: `Bearer ${env.resendApiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from: env.emailFrom, to: [input.to], subject: input.subject ?? 'Revanta', text: input.body, html: input.html }),
      })
      if (!response.ok) throw new Error(`Email provider returned HTTP ${response.status}.`)
    },
  }
}

export function createSmtpEmailAdapter(env: Env): EmailAdapter {
  const transport = nodemailer.createTransport({
    host: env.smtpHost,
    port: env.smtpPort,
    secure: env.smtpSecure,
    auth: { user: env.smtpUser, pass: env.smtpPass },
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 20_000,
  })
  const from = env.smtpFrom?.trim() || env.emailFrom
  return {
    mode: 'smtp',
    async send(input: MessageInput) {
      try {
        await transport.sendMail({ from, to: input.to, subject: input.subject ?? 'Revanta', text: input.body, html: input.html })
      } catch (error) {
        const code = (error as { code?: string }).code
        throw new Error(`SMTP email send failed${code ? ` (${code})` : ''}.`)
      }
    },
  }
}

export function createDisabledEmailAdapter(): EmailAdapter {
  return { mode: 'disabled', async send() { throw new AppError(503, 'EMAIL_NOT_CONFIGURED', 'Email is not configured on this server.') } }
}

export function createFakeSmsAdapter(prisma: { outboxMessage: { create: (args: { data: { hotelId?: string; channel: 'SMS'; kind: string; recipient: string; body: string; provider: string } }) => Promise<unknown> } }, logger?: Logger): SmsAdapter {
  return {
    mode: 'fake',
    async send(input) {
      await prisma.outboxMessage.create({ data: { hotelId: input.hotelId, channel: 'SMS', kind: input.kind, recipient: input.to, body: input.body, provider: 'fake' } })
      logger?.info('Fake SMS recorded.', { kind: input.kind })
    },
  }
}

export function createTwilioSmsAdapter(env: Env): SmsAdapter {
  const sid = env.twilioAccountSid ?? ''
  return {
    mode: 'twilio',
    async send(input) {
      const params = new URLSearchParams({ From: env.twilioFromNumber ?? '', To: input.to, Body: input.body })
      const response = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`, {
        method: 'POST', headers: { Authorization: `Basic ${Buffer.from(`${sid}:${env.twilioAuthToken ?? ''}`).toString('base64')}`, 'Content-Type': 'application/x-www-form-urlencoded' },
        body: params.toString(),
      })
      if (!response.ok) throw new Error(`SMS provider returned HTTP ${response.status}.`)
    },
  }
}

export function createDisabledSmsAdapter(): SmsAdapter {
  return { mode: 'disabled', async send() { throw new AppError(503, 'SMS_NOT_CONFIGURED', 'SMS is not configured on this server.') } }
}

// ---------- AI summary ----------

export function localSummary(input: AiSummaryInput): string {
  const parts: string[] = []
  if (!input.totalReviews) return `No guest reviews were recorded in the last ${input.periodDays} days.`
  parts.push(`${input.totalReviews} ${input.totalReviews === 1 ? 'review' : 'reviews'} in the last ${input.periodDays} days with an average rating of ${input.averageRating?.toFixed(1) ?? '—'} / 5.`)
  if (input.openLowRatings > 0) parts.push(`${input.openLowRatings} low ${input.openLowRatings === 1 ? 'rating is' : 'ratings are'} still open (1–3 stars, not Resolved).`)
  else if (input.lowRatings > 0) parts.push(`All ${input.lowRatings} low ${input.lowRatings === 1 ? 'rating has' : 'ratings have'} been resolved.`)
  const topComplaint = input.complaints[0]
  if (topComplaint) parts.push(`Follow up on "${topComplaint.name}" (${topComplaint.count} mentions).`)
  const weakest = [...input.zones].filter(zone => zone.reviews > 0 && zone.low > 0).sort((a, b) => (b.low / b.reviews) - (a.low / a.reviews))[0]
  if (weakest) parts.push(`${weakest.name} has the highest share of low ratings (${weakest.low} of ${weakest.reviews}).`)
  const topPraise = input.praise[0]
  if (topPraise) parts.push(`Guests praised "${topPraise.name}" (${topPraise.count} mentions).`)
  return parts.join(' ')
}

export function createAiAdapter(env: Env): AiAdapter {
  const local: AiAdapter = { mode: 'local', async summarize(input) { return { text: localSummary(input), source: 'local' } } }
  if (!env.aiApiKey) return local
  return {
    mode: 'provider',
    async summarize(input) {
      const response = await fetch(`${env.aiBaseUrl}/chat/completions`, {
        method: 'POST', headers: { Authorization: `Bearer ${env.aiApiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: env.aiModel, temperature: 0.2, max_tokens: 220,
          messages: [
            { role: 'system', content: 'You write short, factual hotel guest feedback summaries. Use only the counts and topics given. Never invent numbers. Write 2 to 4 sentences that say what to follow up.' },
            { role: 'user', content: JSON.stringify(input) },
          ],
        }),
      })
      if (!response.ok) throw new Error(`AI provider returned HTTP ${response.status}.`)
      const data = await response.json() as { choices?: { message?: { content?: string } }[] }
      const text = data.choices?.[0]?.message?.content?.trim()
      if (!text) throw new Error('AI provider returned an empty summary.')
      return { text, source: 'ai' }
    },
  }
}

