import test from 'node:test'
import assert from 'node:assert/strict'
import { loadEnv } from '../src/config/env.js'

test('loadEnv uses safe defaults without secrets', () => {
  const env = loadEnv({})
  assert.equal(env.nodeEnv, 'development')
  assert.equal(env.port, 3001)
  assert.equal(env.databaseUrl, undefined)
  assert.deepEqual(env.corsOrigins, ['http://localhost:8443'])
  assert.equal(env.isProduction, false)
})

test('loadEnv parses valid values and trims CORS origins', () => {
  const env = loadEnv({
    NODE_ENV: 'test',
    PORT: '4000',
    DATABASE_URL: 'postgresql://app:secret@db.example.com:6543/postgres?pgbouncer=true',
    DIRECT_URL: 'postgresql://app:secret@db.example.com:5432/postgres',
    CORS_ORIGIN: 'https://app.example.com, https://staging.example.com',
    LOG_LEVEL: 'warn',
  })
  assert.equal(env.nodeEnv, 'test')
  assert.equal(env.port, 4000)
  assert.match(env.databaseUrl ?? '', /^postgresql:/)
  assert.deepEqual(env.corsOrigins, ['https://app.example.com', 'https://staging.example.com'])
  assert.equal(env.logLevel, 'warn')
})

test('loadEnv rejects a non-Postgres DATABASE_URL', () => {
  assert.throws(() => loadEnv({ DATABASE_URL: 'mysql://user:pass@localhost/db' }), /DATABASE_URL/)
})

test('loadEnv rejects an invalid port and bad CORS origin', () => {
  assert.throws(() => loadEnv({ PORT: '99999' }), /PORT/)
  assert.throws(() => loadEnv({ CORS_ORIGIN: 'not-a-url' }), /CORS_ORIGIN/)
})

test('loadEnv requires database and Supabase values in production', () => {
  assert.throws(() => loadEnv({ NODE_ENV: 'production' }), /missing DATABASE_URL, SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY/)
  const env = loadEnv({
    NODE_ENV: 'production', DATABASE_URL: 'postgresql://u:p@h:6543/db', SUPABASE_URL: 'https://example.supabase.co', SUPABASE_ANON_KEY: 'anon-placeholder', SUPABASE_SERVICE_ROLE_KEY: 'service-placeholder',
  })
  assert.equal(env.isProduction, true)
  assert.equal(env.modes.auth, 'provider')
  // Blank Paystack/email/SMS keys in production select disabled adapters, never local fakes.
  assert.equal(env.modes.payment, 'disabled')
  assert.equal(env.modes.email, 'disabled')
  assert.equal(env.modes.sms, 'disabled')
})

test('loadEnv prefers SMTP when configured and falls back to Resend', () => {
  const smtp = loadEnv({ SMTP_HOST: 'smtp.gmail.com', SMTP_USER: 'owner@gmail.com', SMTP_PASS: 'app-password', RESEND_API_KEY: 'resend-placeholder' })
  assert.equal(smtp.emailProvider, 'smtp')
  assert.equal(smtp.modes.email, 'provider')
  assert.equal(smtp.smtpPort, 587)
  assert.equal(smtp.smtpSecure, false)
  const resend = loadEnv({ SMTP_HOST: 'smtp.gmail.com', SMTP_USER: 'owner@gmail.com', SMTP_PASS: '', RESEND_API_KEY: 'resend-placeholder' })
  assert.equal(resend.emailProvider, 'resend')
  const none = loadEnv({})
  assert.equal(none.emailProvider, null)
})

test('loadEnv treats blank optional values as undefined', () => {
  const env = loadEnv({ DATABASE_URL: '', SUPABASE_ANON_KEY: '', PAYSTACK_SECRET_KEY: '' })
  assert.equal(env.databaseUrl, undefined)
  assert.equal(env.supabaseAnonKey, undefined)
  assert.equal(env.paystackSecretKey, undefined)
})
