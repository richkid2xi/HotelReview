import test from 'node:test'
import assert from 'node:assert/strict'
import request from 'supertest'
import { createApp } from '../src/app.js'
import { loadEnv } from '../src/config/env.js'
import type { AuthMember, MemberLoader, TokenVerifier } from '../src/middleware/auth.js'

const HOTEL_ID = '11111111-1111-4111-8111-111111111111'
const member: AuthMember = {
  id: '22222222-2222-4222-8222-222222222222', hotelId: HOTEL_ID, authUserId: 'auth-user-1',
  role: 'MANAGER', status: 'ACTIVE', name: 'Kofi Addo', email: 'kofi@example.com', zoneIds: ['zone-1'],
}
const verifyToken: TokenVerifier = async token => token === 'valid-token' ? { id: 'auth-user-1' } : null
let lastHotelHeader: string | undefined
const loadMember: MemberLoader = async (authUserId, hotelId) => {
  lastHotelHeader = hotelId
  if (authUserId !== 'auth-user-1') return null
  if (hotelId && hotelId !== HOTEL_ID) return null
  return member
}
const env = loadEnv({ NODE_ENV: 'test', LOG_LEVEL: 'error' })
const app = () => createApp({ env, prisma: null, verifyToken, loadMember })

test('missing Authorization header returns 401', async () => {
  const response = await request(app()).get('/api/me')
  assert.equal(response.status, 401)
  assert.equal(response.body.error.code, 'UNAUTHENTICATED')
})

test('malformed or invalid token returns 401', async () => {
  const malformed = await request(app()).get('/api/me').set('Authorization', 'Basic abc')
  assert.equal(malformed.status, 401)
  const invalid = await request(app()).get('/api/me').set('Authorization', 'Bearer nope')
  assert.equal(invalid.status, 401)
  assert.equal(invalid.body.error.code, 'UNAUTHENTICATED')
})

test('valid token without an active membership returns 403', async () => {
  const appNoMember = createApp({ env, prisma: null, verifyToken, loadMember: async () => null })
  const response = await request(appNoMember).get('/api/me').set('Authorization', 'Bearer valid-token')
  assert.equal(response.status, 403)
  assert.equal(response.body.error.code, 'FORBIDDEN')
})

test('valid token and active membership returns the member', async () => {
  const response = await request(app()).get('/api/me').set('Authorization', 'Bearer valid-token')
  assert.equal(response.status, 200)
  assert.deepEqual(response.body.member, member)
})

test('x-hotel-id header is passed to the membership loader and validated', async () => {
  lastHotelHeader = undefined
  const ok = await request(app()).get('/api/me').set('Authorization', 'Bearer valid-token').set('x-hotel-id', HOTEL_ID)
  assert.equal(ok.status, 200)
  assert.equal(lastHotelHeader, HOTEL_ID)
  const wrong = await request(app()).get('/api/me').set('Authorization', 'Bearer valid-token').set('x-hotel-id', '33333333-3333-4333-8333-333333333333')
  assert.equal(wrong.status, 403)
  const bad = await request(app()).get('/api/me').set('Authorization', 'Bearer valid-token').set('x-hotel-id', 'not-a-uuid')
  assert.equal(bad.status, 400)
  assert.equal(bad.body.error.code, 'INVALID_HOTEL_HEADER')
})
