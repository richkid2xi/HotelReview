import test from 'node:test'
import assert from 'node:assert/strict'
import request from 'supertest'
import express from 'express'
import { createErrorHandler } from '../src/middleware/errors.js'
import { can, canAccessZone, requirePermission, requireRole, requireZoneScope } from '../src/middleware/permissions.js'
import type { AuthMember, Role } from '../src/middleware/auth.js'
import { silentLogger } from '../src/lib/logger.js'

const people: Record<Role, AuthMember> = {
  OWNER: { id: 'u-owner', hotelId: 'h1', authUserId: 'a1', role: 'OWNER', status: 'ACTIVE', name: 'Owner', email: 'o@example.com', zoneIds: [] },
  MANAGER: { id: 'u-manager', hotelId: 'h1', authUserId: 'a2', role: 'MANAGER', status: 'ACTIVE', name: 'Manager', email: 'm@example.com', zoneIds: ['zone-a'] },
  STAFF: { id: 'u-staff', hotelId: 'h1', authUserId: 'a3', role: 'STAFF', status: 'ACTIVE', name: 'Staff', email: 's@example.com', zoneIds: ['zone-a'] },
}

function testApp() {
  const app = express()
  app.use((req, _res, next) => {
    const role = req.header('x-test-role') as Role | undefined
    if (role && people[role]) req.member = people[role]
    next()
  })
  const ok = (_req: express.Request, res: express.Response) => { res.json({ ok: true }) }
  app.get('/reviews', requirePermission('reviews'), ok)
  app.get('/spots', requirePermission('spots'), ok)
  app.get('/team', requirePermission('team'), ok)
  app.get('/billing', requirePermission('billing'), ok)
  app.get('/audit', requirePermission('audit'), ok)
  app.get('/owner', requireRole('OWNER'), ok)
  app.get('/zones/:zoneId/reviews', requireZoneScope(req => req.params.zoneId), ok)
  app.use(createErrorHandler(silentLogger))
  return app
}

test('role permission matrix', () => {
  assert.equal(can('OWNER', 'billing'), true)
  assert.equal(can('OWNER', 'spots'), true)
  assert.equal(can('OWNER', 'audit'), true)
  assert.equal(can('MANAGER', 'reviews'), true)
  assert.equal(can('MANAGER', 'spots'), true)
  assert.equal(can('MANAGER', 'questions'), true)
  assert.equal(can('MANAGER', 'team'), true)
  assert.equal(can('MANAGER', 'billing'), false)
  assert.equal(can('MANAGER', 'settings'), false)
  assert.equal(can('MANAGER', 'audit'), false)
  assert.equal(can('STAFF', 'reviews'), true)
  assert.equal(can('STAFF', 'spots'), false)
  assert.equal(can('STAFF', 'analytics'), false)
  assert.equal(can('STAFF', 'billing'), false)
})

test('zone access: owner covers all, manager and staff only assigned zones', () => {
  assert.equal(canAccessZone(people.OWNER, 'zone-any'), true)
  assert.equal(canAccessZone(people.MANAGER, 'zone-a'), true)
  assert.equal(canAccessZone(people.MANAGER, 'zone-b'), false)
  assert.equal(canAccessZone(people.STAFF, 'zone-a'), true)
  assert.equal(canAccessZone(people.STAFF, 'zone-b'), false)
})

test('requirePermission allows and blocks by role', async () => {
  const app = testApp()
  assert.equal((await request(app).get('/spots').set('x-test-role', 'OWNER')).status, 200)
  assert.equal((await request(app).get('/spots').set('x-test-role', 'MANAGER')).status, 200)
  const staffSpots = await request(app).get('/spots').set('x-test-role', 'STAFF')
  assert.equal(staffSpots.status, 403)
  assert.equal(staffSpots.body.error.code, 'FORBIDDEN')
  const managerBilling = await request(app).get('/billing').set('x-test-role', 'MANAGER')
  assert.equal(managerBilling.status, 403)
  assert.equal((await request(app).get('/billing').set('x-test-role', 'OWNER')).status, 200)
  const managerAudit = await request(app).get('/audit').set('x-test-role', 'MANAGER')
  assert.equal(managerAudit.status, 403)
  assert.equal((await request(app).get('/reviews').set('x-test-role', 'STAFF')).status, 200)
  assert.equal((await request(app).get('/team').set('x-test-role', 'STAFF')).status, 403)
})

test('missing member is rejected with 401', async () => {
  const response = await request(testApp()).get('/reviews')
  assert.equal(response.status, 401)
  assert.equal(response.body.error.code, 'UNAUTHENTICATED')
})

test('requireRole allows only listed roles', async () => {
  const app = testApp()
  assert.equal((await request(app).get('/owner').set('x-test-role', 'OWNER')).status, 200)
  assert.equal((await request(app).get('/owner').set('x-test-role', 'MANAGER')).status, 403)
})

test('requireZoneScope checks zone membership', async () => {
  const app = testApp()
  assert.equal((await request(app).get('/zones/zone-b/reviews').set('x-test-role', 'OWNER')).status, 200)
  assert.equal((await request(app).get('/zones/zone-a/reviews').set('x-test-role', 'MANAGER')).status, 200)
  const denied = await request(app).get('/zones/zone-b/reviews').set('x-test-role', 'MANAGER')
  assert.equal(denied.status, 403)
  assert.equal(denied.body.error.code, 'FORBIDDEN')
  const missing = await request(app).get('/zones//reviews').set('x-test-role', 'MANAGER')
  assert.ok([400, 404].includes(missing.status))
})
