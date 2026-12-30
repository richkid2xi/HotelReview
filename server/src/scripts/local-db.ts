/**
 * Start a local Postgres for development, apply all migrations, and keep it running.
 * Usage: pnpm --dir server db:local
 * Data stays in server/.local-pg between runs. Delete that folder to start clean.
 * Set LOCAL_DB_PORT to change the port (default 55433).
 *
 * If Postgres is already running on the target port (for example from a
 * previous invocation), this script prints the connection details and waits
 * instead of failing.
 */
import EmbeddedPostgres from 'embedded-postgres'
import { readFile, readdir } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import net from 'node:net'
import path from 'node:path'

const port = Number(process.env.LOCAL_DB_PORT) || 55433
const dir = path.resolve('.local-pg')
const database = 'revanta_dev'
const url = `postgresql://postgres:postgres@127.0.0.1:${port}/${database}`

const pg = new EmbeddedPostgres({
  databaseDir: dir, port, user: 'postgres', password: 'postgres',
  persistent: true, onLog: () => {}, onError: error => console.error(error),
})

function portOpen(host: string, p: number, timeout = 1500): Promise<boolean> {
  return new Promise(resolve => {
    const socket = new net.Socket()
    let done = false
    const finish = (value: boolean) => {
      if (done) return
      done = true
      socket.destroy()
      resolve(value)
    }
    socket.setTimeout(timeout)
    socket.once('connect', () => finish(true))
    socket.once('timeout', () => finish(false))
    socket.once('error', () => finish(false))
    socket.connect(p, host)
  })
}

async function main() {
  // If something is already listening on the port, assume Postgres is running
  // and just report the connection details.
  if (await portOpen('127.0.0.1', port)) {
    console.log(`Postgres is already running on port ${port}.`)
    console.log('Use this in your .env files:')
    console.log(`DATABASE_URL=${url}`)
    console.log(`DIRECT_URL=${url}`)
    console.log('Press Ctrl+C to exit (the database keeps running).')
    return
  }

  const fresh = !existsSync(dir)
  if (fresh) {
    console.log('Initialising local Postgres data folder...')
    await pg.initialise()
  }
  await pg.start()
  if (fresh) await pg.createDatabase(database)
  const client = pg.getPgClient(database)
  await client.connect()
  try {
    const migrationsDir = path.resolve('prisma/migrations')
    const entries = (await readdir(migrationsDir)).filter(name => /^\d+_/.test(name)).sort()
    for (const entry of entries) {
      const sql = await readFile(path.join(migrationsDir, entry, 'migration.sql'), 'utf8')
      try { await client.query(sql) } catch (error) {
        // Migrations use IF NOT EXISTS for new objects; ignore only "already exists" errors on re-run.
        const code = (error as { code?: string }).code
        if (code !== '42P07' && code !== '42710' && code !== '42701') throw error
      }
    }
  } finally {
    await client.end()
  }
  console.log('Local Postgres is running. Use this in your .env files:')
  console.log(`DATABASE_URL=${url}`)
  console.log(`DIRECT_URL=${url}`)
  console.log('Press Ctrl+C to stop.')
}

main().catch(error => {
  console.error(error)
  process.exitCode = 1
})

const stop = async () => {
  await pg.stop().catch(() => {})
  process.exit(0)
}
process.on('SIGINT', stop)
process.on('SIGTERM', stop)