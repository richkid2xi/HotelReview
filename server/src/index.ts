import { env } from './config/env.js'
import { createApp } from './app.js'
import { createLogger } from './lib/logger.js'
import { getPrisma, disconnectPrisma } from './lib/prisma.js'

const logger = createLogger(env.logLevel)
const prisma = getPrisma(env)
const app = createApp({ env, prisma })
// Bind to all interfaces so container hosts such as Railway can reach the API.
const server = app.listen(env.port, '0.0.0.0', () => {
  logger.info('Revanta API is listening.', {
    port: env.port, env: env.nodeEnv,
    database: prisma ? 'configured' : 'not connected',
    adapters: { auth: env.modes.auth, payment: env.modes.payment, email: env.modes.email, sms: env.modes.sms, ai: env.modes.ai },
  })
})

const shutdown = (signal: string) => {
  logger.info('Shutting down.', { signal })
  server.close(() => {
    void disconnectPrisma().finally(() => process.exit(0))
  })
  setTimeout(() => process.exit(1), 5000).unref()
}
process.on('SIGINT', () => shutdown('SIGINT'))
process.on('SIGTERM', () => shutdown('SIGTERM'))

export default app
