export type AuthUser = { id: string; email: string; mfa: boolean; iat?: number }
export type SignInResult = { authUserId: string; token: string; mfa: boolean }

export type AuthAdapter = {
  mode: 'local' | 'supabase' | 'disabled'
  signUp(input: { email: string; name: string; password: string }): Promise<{ authUserId: string; token: string }>
  signIn(input: { email: string; password: string }): Promise<SignInResult | null>
  verifyToken(token: string): Promise<AuthUser | null>
  createUser(input: { email: string; name: string; password: string }): Promise<{ authUserId: string }>
  setPassword(authUserId: string, password: string): Promise<void>
  updateEmail(authUserId: string, email: string): Promise<void>
  requestPasswordReset(email: string): Promise<{ link?: string; temporaryPassword?: string } | null>
  resendVerification(email: string): Promise<{ sent: boolean }>
  ban(authUserId: string): Promise<void>
  unban(authUserId: string): Promise<void>
}

export type PaymentInitInput = {
  email: string
  amountMinor: number
  currency: string
  reference: string
  metadata: Record<string, string>
  callbackUrl: string
}
export type PaymentWebhook = {
  event: string
  reference: string
  amountMinor: number
  currency: string
  status: string
  customerCode?: string
  paidAt?: Date
  metadata?: Record<string, unknown>
}
export type PaymentAdapter = {
  mode: 'fake' | 'paystack' | 'disabled'
  initialize(input: PaymentInitInput): Promise<{ authorizationUrl: string; reference: string }>
  verifyWebhook(rawBody: Buffer, signature: string | undefined): boolean
  parseWebhook(rawBody: Buffer): PaymentWebhook
}

export type MessageInput = { to: string; subject?: string; body: string; html?: string; kind: string; hotelId?: string }
export type EmailAdapter = {
  mode: 'fake' | 'smtp' | 'resend' | 'disabled'
  send(input: MessageInput): Promise<void>
}
export type SmsAdapter = {
  mode: 'fake' | 'twilio' | 'disabled'
  send(input: Omit<MessageInput, 'subject'>): Promise<void>
}

export type AiSummaryInput = {
  hotelName: string
  periodDays: number
  totalReviews: number
  averageRating: number | null
  lowRatings: number
  openLowRatings: number
  complaints: { name: string; count: number }[]
  praise: { name: string; count: number }[]
  zones: { name: string; reviews: number; average: number | null; low: number }[]
}
export type AiAdapter = {
  mode: 'provider' | 'local'
  summarize(input: AiSummaryInput): Promise<{ text: string; source: 'ai' | 'local' }>
}

export type Adapters = {
  auth: AuthAdapter
  payment: PaymentAdapter
  email: EmailAdapter
  sms: SmsAdapter
  ai: AiAdapter
}
