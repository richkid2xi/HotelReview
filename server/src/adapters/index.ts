import type { PrismaClient } from '@prisma/client'
import type { Env } from '../config/env.js'
import type { Logger } from '../lib/logger.js'
import { createLocalAuthAdapter } from './auth-fake.js'
import {
  createAiAdapter, createDisabledAuthAdapter, createDisabledEmailAdapter, createDisabledPaymentAdapter, createDisabledSmsAdapter,
  createFakeEmailAdapter, createFakePaymentAdapter, createFakeSmsAdapter, createPaystackAdapter, createResendEmailAdapter,
  createSmtpEmailAdapter, createSupabaseAuthAdapter, createTwilioSmsAdapter,
} from './other.js'
import type { Adapters } from './types.js'

/** Build adapters from env. Real provider when keys exist; local fakes only outside production. */
export function buildAdapters(env: Env, prisma: PrismaClient | null, logger?: Logger): Adapters {
  const auth = env.modes.auth === 'provider'
    ? createSupabaseAuthAdapter(env)
    : env.modes.auth === 'local' && prisma
      ? createLocalAuthAdapter(prisma, env.localAuthSecret ?? 'revanta-local-dev-secret-change-me', logger)
      : createDisabledAuthAdapter()
  const payment = env.modes.payment === 'provider' ? createPaystackAdapter(env) : env.modes.payment === 'local' ? createFakePaymentAdapter(env) : createDisabledPaymentAdapter()
  const email = env.modes.email !== 'provider' ? (env.modes.email === 'local' && prisma ? createFakeEmailAdapter(prisma, logger) : createDisabledEmailAdapter())
    : env.emailProvider === 'smtp' ? createSmtpEmailAdapter(env) : createResendEmailAdapter(env)
  const sms = env.modes.sms === 'provider' ? createTwilioSmsAdapter(env) : env.modes.sms === 'local' && prisma ? createFakeSmsAdapter(prisma, logger) : createDisabledSmsAdapter()
  return { auth, payment, email, sms, ai: createAiAdapter(env) }
}
