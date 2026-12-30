import dotenv from 'dotenv'
import { z } from 'zod'

// Load server/.env first, then the repo root .env. Shell variables win.
dotenv.config()
dotenv.config({ path: '../.env' })

const emptyAsUndefined = (value: unknown) => (typeof value === 'string' && value.trim() === '' ? undefined : value)
const optionalText = z.preprocess(emptyAsUndefined, z.string().optional())
const pgUrl = z.string().refine(value => /^postgres(ql)?:\/\//.test(value), 'Must be a PostgreSQL connection URL.')
const optionalPgUrl = z.preprocess(emptyAsUndefined, pgUrl.optional())
const optionalHttpUrl = z.preprocess(emptyAsUndefined, z.string().url().optional())

const rawSchema = z.object({
  NODE_ENV: z.preprocess(emptyAsUndefined, z.enum(['development', 'test', 'production']).default('development')),
  PORT: z.preprocess(emptyAsUndefined, z.coerce.number().int().min(0).max(65535).default(3001)),
  DATABASE_URL: optionalPgUrl,
  DIRECT_URL: optionalPgUrl,
  SUPABASE_URL: optionalHttpUrl,
  SUPABASE_ANON_KEY: optionalText,
  SUPABASE_SERVICE_ROLE_KEY: optionalText,
  PAYSTACK_SECRET_KEY: optionalText,
  CORS_ORIGIN: z.preprocess(emptyAsUndefined, z.string().default('http://localhost:8443')),
  LOG_LEVEL: z.preprocess(emptyAsUndefined, z.enum(['debug', 'info', 'warn', 'error']).default('info')),
  APP_URL: z.preprocess(emptyAsUndefined, z.string().url().default('http://localhost:8443')),
  PUBLIC_API_URL: z.preprocess(emptyAsUndefined, z.string().url().optional()),
  RESEND_API_KEY: optionalText,
  EMAIL_FROM: z.preprocess(emptyAsUndefined, z.string().default('Revanta <noreply@revanta.example>')),
  SMTP_HOST: optionalText,
  SMTP_PORT: z.preprocess(emptyAsUndefined, z.coerce.number().int().min(1).max(65535).default(587)),
  SMTP_SECURE: z.preprocess(value => {
    if (typeof value === 'boolean') return value
    if (typeof value !== 'string' || value.trim() === '') return undefined
    const clean = value.trim().toLowerCase()
    if (['true', '1', 'yes'].includes(clean)) return true
    if (['false', '0', 'no'].includes(clean)) return false
    return value
  }, z.boolean().default(false)),
  SMTP_USER: optionalText,
  SMTP_PASS: optionalText,
  SMTP_FROM: optionalText,
  ADMIN_MFA_REQUIRED: z.preprocess(value => {
    if (typeof value === 'boolean') return value
    if (typeof value !== 'string' || value.trim() === '') return undefined
    const clean = value.trim().toLowerCase()
    if (['true', '1', 'yes'].includes(clean)) return true
    if (['false', '0', 'no'].includes(clean)) return false
    return value
  }, z.boolean().default(true)),
  TWILIO_ACCOUNT_SID: optionalText,
  TWILIO_AUTH_TOKEN: optionalText,
  TWILIO_FROM_NUMBER: optionalText,
  AI_API_KEY: optionalText,
  AI_BASE_URL: z.preprocess(emptyAsUndefined, z.string().url().default('https://api.openai.com/v1')),
  AI_MODEL: z.preprocess(emptyAsUndefined, z.string().default('gpt-4o-mini')),
  LOCAL_AUTH_SECRET: optionalText,
  JOB_RUNNER_TOKEN: optionalText,
  CACHE_TTL_SECONDS: z.preprocess(emptyAsUndefined, z.coerce.number().int().min(0).max(86_400).default(300)),
})

export type LogLevel = 'debug' | 'info' | 'warn' | 'error'
export type AdapterMode = 'local' | 'provider' | 'disabled'

export type Env = {
  nodeEnv: 'development' | 'test' | 'production'
  isProduction: boolean
  port: number
  databaseUrl?: string
  directUrl?: string
  supabaseUrl?: string
  supabaseAnonKey?: string
  supabaseServiceRoleKey?: string
  paystackSecretKey?: string
  corsOrigins: string[]
  logLevel: LogLevel
  appUrl: string
  publicApiUrl: string
  resendApiKey?: string
  emailFrom: string
  smtpHost?: string
  smtpPort: number
  smtpSecure: boolean
  smtpUser?: string
  smtpPass?: string
  smtpFrom?: string
  adminMfaRequired: boolean
  emailProvider: 'smtp' | 'resend' | null
  twilioAccountSid?: string
  twilioAuthToken?: string
  twilioFromNumber?: string
  aiApiKey?: string
  aiBaseUrl: string
  aiModel: string
  localAuthSecret?: string
  jobRunnerToken?: string
  cacheTtlSeconds: number
  modes: { auth: AdapterMode; payment: AdapterMode; email: AdapterMode; sms: AdapterMode; ai: 'provider' | 'local' }
}

/** Validate a source object and return typed config. Throws on invalid values. */
export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = rawSchema.safeParse(source)
  if (!parsed.success) {
    const issues = parsed.error.issues.map(issue => `${issue.path.join('.')}: ${issue.message}`).join('; ')
    throw new Error(`Invalid environment configuration: ${issues}`)
  }
  const data = parsed.data
  if (data.NODE_ENV === 'production') {
    const missing = (['DATABASE_URL', 'SUPABASE_URL', 'SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY'] as const).filter(key => !data[key])
    if (missing.length) throw new Error(`Invalid environment configuration: missing ${missing.join(', ')} in production.`)
  }
  const corsOrigins = data.CORS_ORIGIN.split(',').map(value => value.trim()).filter(Boolean)
  for (const origin of corsOrigins) {
    if (origin !== '*' && !/^https?:\/\//.test(origin)) throw new Error(`Invalid environment configuration: CORS_ORIGIN entry "${origin}" must be an http(s) origin.`)
  }
  if (!corsOrigins.length) throw new Error('Invalid environment configuration: CORS_ORIGIN needs at least one origin.')
  const production = data.NODE_ENV === 'production'
  const authProvider = Boolean(data.SUPABASE_URL && data.SUPABASE_ANON_KEY && data.SUPABASE_SERVICE_ROLE_KEY)
  const paymentProvider = Boolean(data.PAYSTACK_SECRET_KEY)
  // SMTP is used first when fully configured. Resend is the fallback.
  const emailProvider: 'smtp' | 'resend' | null = data.SMTP_HOST && data.SMTP_USER && data.SMTP_PASS ? 'smtp' : data.RESEND_API_KEY ? 'resend' : null
  const smsProvider = Boolean(data.TWILIO_ACCOUNT_SID && data.TWILIO_AUTH_TOKEN && data.TWILIO_FROM_NUMBER)
  return {
    nodeEnv: data.NODE_ENV,
    isProduction: production,
    port: data.PORT,
    databaseUrl: data.DATABASE_URL,
    directUrl: data.DIRECT_URL,
    supabaseUrl: data.SUPABASE_URL,
    supabaseAnonKey: data.SUPABASE_ANON_KEY,
    supabaseServiceRoleKey: data.SUPABASE_SERVICE_ROLE_KEY,
    paystackSecretKey: data.PAYSTACK_SECRET_KEY,
    corsOrigins,
    logLevel: data.LOG_LEVEL,
    appUrl: data.APP_URL.replace(/\/$/, ''),
    publicApiUrl: (data.PUBLIC_API_URL ?? `http://localhost:${data.PORT || 3001}`).replace(/\/$/, ''),
    resendApiKey: data.RESEND_API_KEY,
    emailFrom: data.EMAIL_FROM,
    smtpHost: data.SMTP_HOST,
    smtpPort: data.SMTP_PORT,
    smtpSecure: data.SMTP_SECURE,
    smtpUser: data.SMTP_USER,
    smtpPass: data.SMTP_PASS,
    smtpFrom: data.SMTP_FROM,
    adminMfaRequired: data.ADMIN_MFA_REQUIRED,
    emailProvider,
    twilioAccountSid: data.TWILIO_ACCOUNT_SID,
    twilioAuthToken: data.TWILIO_AUTH_TOKEN,
    twilioFromNumber: data.TWILIO_FROM_NUMBER,
    aiApiKey: data.AI_API_KEY,
    aiBaseUrl: data.AI_BASE_URL.replace(/\/$/, ''),
    aiModel: data.AI_MODEL,
    localAuthSecret: data.LOCAL_AUTH_SECRET ?? (production ? undefined : 'revanta-local-dev-secret-change-me'),
    jobRunnerToken: data.JOB_RUNNER_TOKEN,
    cacheTtlSeconds: data.CACHE_TTL_SECONDS,
    // Local fakes are only used outside production. With real keys, the provider adapter is used.
    modes: {
      auth: authProvider ? 'provider' : production ? 'disabled' : 'local',
      payment: paymentProvider ? 'provider' : production ? 'disabled' : 'local',
      email: emailProvider ? 'provider' : production ? 'disabled' : 'local',
      sms: smsProvider ? 'provider' : production ? 'disabled' : 'local',
      ai: data.AI_API_KEY ? 'provider' : 'local',
    },
  }
}

export const env: Env = loadEnv()
