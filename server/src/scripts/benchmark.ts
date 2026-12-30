/**
 * Speed check for the main API routes. Measures p50 and p95 latency in milliseconds.
 * Usage: pnpm --dir server bench   (needs DATABASE_URL pointing at a migrated database)
 * Target: p95 < 300 ms on every measured route.
 */
import request from 'supertest'
import { env } from '../config/env.js'
import { createApp } from '../app.js'
import { getPrisma, disconnectPrisma } from '../lib/prisma.js'

const ITERATIONS = Number(process.env.BENCH_ITERATIONS) || 120
const WARMUP = 10
const TARGET_P95 = 300

function percentile(sorted: number[], p: number) {
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))
  return sorted[index]
}

async function main() {
  const prisma = getPrisma(env)
  if (!prisma) throw new Error('DATABASE_URL is required for the benchmark.')
  // autoRunJobs: false keeps background jobs out of the measured request time (they run after the response in production).
  // Rate limits are raised for the run only: they are a separate security control and would return 429 during a tight loop.
  const app = createApp({ env, prisma, autoRunJobs: false, rateLimits: { general: 1_000_000, auth: 1_000_000, guest: 1_000_000, lookup: 1_000_000 } })

  const email = `bench-${Date.now()}@example.com`
  const password = 'BenchPass123!'
  const trial = await request(app).post('/api/auth/trial').send({
    hotel: 'Benchmark Hotel', ownerName: 'Bench Owner', email, password, phone: '+233240000001', city: 'Accra',
    rooms: 4, areas: ['Lobby', 'Restaurant', 'Poolside'], plan: 'Growth', cycle: 'Monthly', policyVersion: 'v1',
  })
  if (trial.status !== 201) throw new Error(`Trial failed (${trial.status}): ${JSON.stringify(trial.body)}`)
  const token = trial.body.token as string
  const auth = { Authorization: `Bearer ${token}` }
  const workspace = await request(app).get('/api/workspace').set(auth)
  if (workspace.status !== 200) throw new Error(`Workspace failed (${workspace.status}).`)
  const spot = workspace.body.spots[0] as { publicToken?: string; id: string }
  const publicToken = spot.publicToken ?? spot.id

  const references: string[] = []
  for (let i = 0; i < 30; i++) {
    const submitted = await request(app).post(`/api/guest/${publicToken}/reviews`).set('x-device-id', `bench-device-${i}`).send({
      rating: 4, comment: `Benchmark guest comment ${i}`, contact: `guest-${i}@example.com`,
      answers: [],
    })
    if (submitted.status === 201) references.push(submitted.body.reference)
  }
  const reference = references[0]

  const routes: { name: string; run: () => request.Test }[] = [
    { name: 'GET /api/workspace', run: () => request(app).get('/api/workspace').set(auth) },
    { name: 'GET /api/reviews', run: () => request(app).get('/api/reviews?limit=25').set(auth) },
    { name: 'GET /api/analytics', run: () => request(app).get('/api/analytics').set(auth) },
    { name: 'GET /api/settings', run: () => request(app).get('/api/settings').set(auth) },
    { name: 'GET /api/status/:reference', run: () => request(app).get(`/api/status/${encodeURIComponent(reference)}`) },
  ]

  let failed = false
  console.log(`Revanta API speed check · ${ITERATIONS} requests per route · target p95 < ${TARGET_P95} ms`)
  console.log('Route'.padEnd(32), 'p50'.padStart(8), 'p95'.padStart(8), 'max'.padStart(8), 'status')
  for (const route of routes) {
    for (let i = 0; i < WARMUP; i++) await route.run()
    const times: number[] = []
    let badStatus = 0
    for (let i = 0; i < ITERATIONS; i++) {
      const start = performance.now()
      const response = await route.run()
      times.push(performance.now() - start)
      if (response.status >= 400) badStatus++
    }
    times.sort((a, b) => a - b)
    const p50 = percentile(times, 50)
    const p95 = percentile(times, 95)
    const max = times[times.length - 1]
    const ok = p95 < TARGET_P95 && badStatus === 0
    if (!ok) failed = true
    console.log(route.name.padEnd(32), p50.toFixed(1).padStart(8), p95.toFixed(1).padStart(8), max.toFixed(1).padStart(8), ok ? 'PASS' : badStatus ? `FAIL (${badStatus} errors)` : 'FAIL')
  }
  console.log(failed ? 'Result: FAIL' : 'Result: PASS')
  process.exitCode = failed ? 1 : 0
}

main()
  .catch(error => { console.error(error instanceof Error ? error.message : error); process.exitCode = 1 })
  .finally(() => disconnectPrisma())
