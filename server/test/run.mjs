import EmbeddedPostgres from 'embedded-postgres'
import { spawn } from 'node:child_process'
import { readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

const port = 55432
const dir = path.join(tmpdir(), `revanta-test-pg-${Date.now()}`)
const pg = new EmbeddedPostgres({ databaseDir: dir, port, user: 'postgres', password: 'postgres', persistent: false, onLog: () => {}, onError: e => console.error(e) })
console.log('Starting local Postgres for tests...')
await pg.initialise()
await pg.start()
let code = 1
try {
  await pg.createDatabase('revanta_test')
  const client = pg.getPgClient('revanta_test')
  await client.connect()
  const migrationsDir = path.resolve('prisma/migrations')
  const entries = (await readdir(migrationsDir)).filter(name => /^\d+_/.test(name)).sort()
  for (const entry of entries) {
    const sql = await readFile(path.join(migrationsDir, entry, 'migration.sql'), 'utf8')
    await client.query(sql)
  }
  await client.end()
  console.log(`Applied ${entries.length} migrations. Running tests...`)
  const url = `postgresql://postgres:postgres@127.0.0.1:${port}/revanta_test`
  code = await new Promise(resolve => {
    const child = spawn(process.execPath, ['--import', 'tsx', '--test', '--test-concurrency=1', ...process.argv.slice(2), 'test/app.test.ts', 'test/auth.test.ts', 'test/env.test.ts', 'test/permissions.test.ts', 'test/integration.test.ts', 'test/admin-platform.test.ts'], {
      stdio: 'inherit',
      env: {
        ...process.env,
        NODE_ENV: 'test',
        LOG_LEVEL: 'error',
        DATABASE_URL: url,
        DIRECT_URL: url,
        APP_URL: 'http://localhost:8443',
        PUBLIC_API_URL: 'http://localhost:3001',
        CORS_ORIGIN: 'http://localhost:8443',
        LOCAL_AUTH_SECRET: 'test-local-secret-0123456789',
        PAYSTACK_SECRET_KEY: '',
        // Force local fakes in tests so no real provider (Supabase, Resend, SMTP, Twilio, AI) is ever called.
        SUPABASE_URL: '',
        SUPABASE_ANON_KEY: '',
        SUPABASE_SERVICE_ROLE_KEY: '',
        RESEND_API_KEY: '',
        SMTP_HOST: '',
        SMTP_PORT: '',
        SMTP_SECURE: '',
        SMTP_USER: '',
        SMTP_PASS: '',
        SMTP_FROM: '',
        TWILIO_ACCOUNT_SID: '',
        TWILIO_AUTH_TOKEN: '',
        TWILIO_FROM_NUMBER: '',
        AI_API_KEY: '',
      },
    })
    child.on('exit', resultCode => resolve(resultCode ?? 1))
    child.on('error', error => { console.error(error); resolve(1) })
  })
} catch (error) {
  console.error('Test runner failed:', error)
  code = 1
} finally {
  await pg.stop().catch(() => {})
  await rm(dir, { recursive: true, force: true }).catch(() => {})
}
process.exit(code)
