import test from 'node:test'
import assert from 'node:assert/strict'
import request from 'supertest'
import { createApp } from '../src/app.js'
import { loadEnv } from '../src/config/env.js'

const testEnv = (extra: Record<string, string> = {}) => loadEnv({
  NODE_ENV: 'test', LOG_LEVEL: 'error', CORS_ORIGIN: 'http://localhost:8443', ...extra,
})

test('GET /health reports ok and database not connected without a database', async () => {
  const app = createApp({ env: testEnv(), prisma: null })
  const response = await request(app).get('/health')
  assert.equal(response.status, 200)
  assert.equal(response.body.status, 'ok')
  assert.equal(response.body.service, 'revanta-api')
  assert.equal(response.body.database, 'not connected')
  assert.equal(typeof response.body.uptimeSeconds, 'number')
  assert.match(response.body.time, /^\d{4}-\d{2}-\d{2}T/)
  assert.equal(response.headers['x-powered-by'], undefined)
  assert.equal(response.headers['x-content-type-options'], 'nosniff')
  assert.ok(response.headers['x-request-id'])
})

test('GET /api/health also works without a database URL', async () => {
  const app = createApp({ env: testEnv(), prisma: null })
  const response = await request(app).get('/api/health')
  assert.equal(response.status, 200)
  assert.equal(response.body.database, 'not connected')
})

test('unknown routes return the 404 error envelope', async () => {
  const app = createApp({ env: testEnv(), prisma: null })
  const response = await request(app).get('/api/does-not-exist')
  assert.equal(response.status, 404)
  assert.deepEqual(response.body, { error: { code: 'NOT_FOUND', message: 'Route not found.' } })
})

test('invalid JSON returns a 400 envelope', async () => {
  const app = createApp({ env: testEnv(), prisma: null })
  const response = await request(app).post('/api/me').set('Content-Type', 'application/json').send('{ broken')
  assert.equal(response.status, 400)
  assert.equal(response.body.error.code, 'INVALID_JSON')
})

test('CORS allows the configured origin and hides it for other origins', async () => {
  const app = createApp({ env: testEnv(), prisma: null })
  const allowed = await request(app).get('/api').set('Origin', 'http://localhost:8443')
  assert.equal(allowed.status, 200)
  assert.equal(allowed.headers['access-control-allow-origin'], 'http://localhost:8443')
  const other = await request(app).get('/api').set('Origin', 'https://evil.example')
  assert.equal(other.status, 200)
  assert.equal(other.headers['access-control-allow-origin'], undefined)
})

test('general rate limit headers are present on API responses', async () => {
  const app = createApp({ env: testEnv(), prisma: null })
  const response = await request(app).get('/api')
  assert.ok(response.headers['ratelimit-limit'] || response.headers['ratelimit'])
})
