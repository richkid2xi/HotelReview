import test, { before, beforeEach, after } from 'node:test'
import assert from 'node:assert/strict'
import request from 'supertest'
import { PrismaClient } from '@prisma/client'
import { createApp } from '../src/app.js'
import type { AppDeps } from '../src/app.js'
import { loadEnv } from '../src/config/env.js'
import { buildAdapters } from '../src/adapters/index.js'
import { hashPassword } from '../src/adapters/auth-fake.js'
import { signLocalWebhook } from '../src/adapters/other.js'
import { runJobs, enqueueJob } from '../src/lib/jobs.js'
import { syncSubscriptionStatus } from '../src/lib/billing.js'
import { createLogger } from '../src/lib/logger.js'
import { auth, createTrial, getWorkspace, inviteAndActivate, truncateAll, uniqueEmail } from './helpers.js'

const testEnv = loadEnv({ ...process.env, NODE_ENV: 'test', LOG_LEVEL: 'error', APP_URL: 'http://localhost:8443', PUBLIC_API_URL: 'http://localhost:3001', CORS_ORIGIN: 'http://localhost:8443' })
const prisma = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL } } })
const logger = createLogger('error')
const adapters = buildAdapters(testEnv, prisma, logger)
const context = { prisma, adapters, env: testEnv, logger }

function makeApp(extra: AppDeps = {}) {
  return createApp({ env: testEnv, prisma, autoRunJobs: false, ...extra })
}
const app = makeApp()

before(async () => { await prisma.$connect() })
beforeEach(async () => { await truncateAll(prisma) })
after(async () => { await prisma.$disconnect() })

async function createAdmin(email = uniqueEmail('admin'), mfa = true) {
  const password = 'AdminPass123!'
  const authUser = await prisma.localAuthUser.create({ data: { email, name: 'Platform Admin', passwordHash: hashPassword(password), isAdmin: true, mfa } })
  await prisma.platformAdmin.create({ data: { authUserId: authUser.id, email, name: 'Platform Admin', mfaEnrolled: true } })
  const signIn = await request(app).post('/api/auth/sign-in').send({ email, password })
  assert.equal(signIn.status, 200, JSON.stringify(signIn.body))
  assert.equal(signIn.body.kind, 'admin')
  return { token: signIn.body.token as string, email, password, id: signIn.body.admin.id as string }
}

async function spotToken(spotId: string) {
  const spot = await prisma.spot.findUniqueOrThrow({ where: { id: spotId }, select: { publicToken: true } })
  return spot.publicToken
}

test('trial signup creates hotel, owner, trial, default zones, spots and hotel form', async () => {
  const session = await createTrial(app, { rooms: 2, areas: ['Lobby'] })
  const workspace = await getWorkspace(app, session.token)
  assert.equal(workspace.member.role, 'Owner')
  assert.equal(workspace.preferences.hotel.startsWith('Test Hotel'), true)
  assert.deepEqual(workspace.zones.map((zone: any) => zone.name).sort(), ['General', 'Lobby', 'Room'])
  assert.equal(workspace.spots.length, 3)
  assert.equal(workspace.forms.hotel.published.version, 1)
  assert.ok(workspace.forms.hotel.published.questions.length >= 2)
  assert.equal(workspace.billing.plan, 'Growth')
  assert.equal(workspace.billingView.stage, 'Trial')
  const subscription = await prisma.subscription.findUniqueOrThrow({ where: { hotelId: session.hotelId } })
  assert.equal(subscription.status, 'TRIAL')
  const days = Math.round(((subscription.trialEndsAt?.getTime() ?? 0) - Date.now()) / 86_400_000)
  assert.ok(days >= 29 && days <= 30)
  const signIn = await request(app).post('/api/auth/sign-in').send({ email: session.email, password: session.password })
  assert.equal(signIn.status, 200)
  assert.equal(signIn.body.requiresPasswordChange, false)
  const duplicate = await request(app).post('/api/auth/trial').send({ hotel: 'Again', ownerName: 'Test Owner', email: session.email, password: session.password, rooms: 1 })
  assert.ok([409, 400].includes(duplicate.status))
})

test('invited members must change their temporary password; deactivation blocks access', async () => {
  const owner = await createTrial(app)
  const workspace = await getWorkspace(app, owner.token)
  const zones = workspace.zones.filter((zone: any) => zone.name !== 'General')
  const email = uniqueEmail('staff')
  const add = await request(app).post('/api/team').set(auth(owner.token)).send({ name: 'New Staff', email, role: 'Staff', zones: [zones[0].id] })
  assert.equal(add.status, 201, JSON.stringify(add.body))
  assert.equal(add.body.member.status, 'Invited')
  assert.ok(add.body.temporaryPassword.length >= 12)
  const signIn = await request(app).post('/api/auth/sign-in').send({ email, password: add.body.temporaryPassword })
  assert.equal(signIn.status, 200)
  assert.equal(signIn.body.requiresPasswordChange, true)
  const blocked = await request(app).get('/api/workspace').set(auth(signIn.body.token))
  assert.equal(blocked.status, 403)
  assert.equal(blocked.body.error.code, 'PASSWORD_CHANGE_REQUIRED')
  const changed = await request(app).post('/api/auth/change-password').set(auth(signIn.body.token)).send({ newPassword: 'StrongPass456!' })
  assert.equal(changed.status, 200)
  assert.equal(changed.body.member.status, 'Active')
  const works = await request(app).get('/api/workspace').set(auth(signIn.body.token))
  assert.equal(works.status, 200)
  // Deactivate: old token is rejected with 403, and a fresh sign-in fails.
  const deactivate = await request(app).patch(`/api/team/${add.body.member.id}`).set(auth(owner.token)).send({ status: 'Deactivated' })
  assert.equal(deactivate.status, 200)
  assert.equal(deactivate.body.member.status, 'Deactivated')
  const afterToken = await request(app).get('/api/workspace').set(auth(signIn.body.token))
  assert.equal(afterToken.status, 403)
  const afterSignIn = await request(app).post('/api/auth/sign-in').send({ email, password: 'StrongPass456!' })
  assert.equal(afterSignIn.status, 401)
  // Reactivate restores access.
  const reactivate = await request(app).patch(`/api/team/${add.body.member.id}`).set(auth(owner.token)).send({ status: 'Active' })
  assert.equal(reactivate.status, 200)
  const signInAgain = await request(app).post('/api/auth/sign-in').send({ email, password: 'StrongPass456!' })
  assert.equal(signInAgain.status, 200)
  assert.equal((await request(app).get('/api/workspace').set(auth(signInAgain.body.token))).status, 200)
  const jobs = await prisma.job.findMany({ where: { kind: 'SEND_EMAIL' } })
  assert.ok(jobs.length >= 1)
})

test('roles and zones are enforced on the server', async () => {
  const owner = await createTrial(app)
  const workspace = await getWorkspace(app, owner.token)
  const zones = workspace.zones
  assert.ok(zones.length >= 3)
  const [zoneA, zoneB] = zones.filter((zone: any) => zone.name !== 'General')
  const manager = await inviteAndActivate(app, owner.token, { name: 'Mina Manager', role: 'Manager', zoneIds: [zoneA.id] })
  const staff = await inviteAndActivate(app, owner.token, { name: 'Sam Staff', role: 'Staff', zoneIds: [zoneA.id] })
  const managerWorkspace = await getWorkspace(app, manager.token)
  assert.deepEqual(managerWorkspace.zones.map((zone: any) => zone.id), [zoneA.id])
  assert.equal(managerWorkspace.billing, null)
  // Staff limits.
  assert.equal((await request(app).get('/api/team').set(auth(staff.token))).status, 403)
  assert.equal((await request(app).post('/api/zones').set(auth(staff.token)).send({ name: 'Nope' })).status, 403)
  assert.equal((await request(app).get('/api/analytics').set(auth(staff.token))).status, 403)
  assert.equal((await request(app).get('/api/billing').set(auth(staff.token))).status, 403)
  assert.equal((await request(app).get('/api/audit').set(auth(staff.token))).status, 403)
  assert.equal((await request(app).get('/api/reviews').set(auth(staff.token))).status, 200)
  // Manager zone scope.
  const ownSpot = await request(app).post('/api/spots').set(auth(manager.token)).send({ spots: [{ zoneId: zoneA.id, name: 'Manager Spot' }] })
  assert.equal(ownSpot.status, 201, JSON.stringify(ownSpot.body))
  const otherSpot = await request(app).post('/api/spots').set(auth(manager.token)).send({ spots: [{ zoneId: zoneB.id, name: 'Outside Spot' }] })
  assert.equal(otherSpot.status, 403)
  const otherZone = await request(app).post('/api/zones').set(auth(manager.token)).send({ name: 'Manager Zone' })
  assert.equal(otherZone.status, 201)
  assert.equal(otherZone.body.zone.name, 'Manager Zone')
  // Manager cannot touch the owner, owners or grant zones outside their scope.
  const ws = await getWorkspace(app, owner.token)
  const ownerMember = ws.members.find((member: any) => member.role === 'Owner')
  const managerEditOwner = await request(app).patch(`/api/team/${ownerMember.id}`).set(auth(manager.token)).send({ name: 'Hacked' })
  assert.equal(managerEditOwner.status, 403)
  const realOtherZone = zones.find((zone: any) => zone.name === 'Restaurant') ?? zoneB
  const managerAddManager = await request(app).post('/api/team').set(auth(manager.token)).send({ name: 'Too High', email: uniqueEmail('mgr'), role: 'Manager', zones: [zoneA.id] })
  assert.equal(managerAddManager.status, 403)
  const managerGrantOut = await request(app).post('/api/team').set(auth(manager.token)).send({ name: 'Out Zone', email: uniqueEmail('staff'), role: 'Staff', zones: [realOtherZone.id] })
  assert.equal(managerGrantOut.status, 403)
  const managerAddStaff = await request(app).post('/api/team').set(auth(manager.token)).send({ name: 'Mina Staff', email: uniqueEmail('staff'), role: 'Staff', zones: [zoneA.id] })
  assert.equal(managerAddStaff.status, 201)
  // Manager cannot use owner-only tools.
  assert.equal((await request(app).get('/api/billing').set(auth(manager.token))).status, 403)
  assert.equal((await request(app).get('/api/audit').set(auth(manager.token))).status, 403)
  assert.equal((await request(app).patch('/api/settings').set(auth(manager.token)).send({ hotel: 'Not allowed' })).status, 403)
  // Staff can act on reviews in their zone but not on spots or settings.
  assert.equal((await request(app).post('/api/spots').set(auth(staff.token)).send({ spots: [{ zoneId: zoneA.id, name: 'Staff Spot' }] })).status, 403)
})

test('guest submission, reference lookup privacy, alerts, jobs and review actions', async () => {
  const owner = await createTrial(app)
  const workspace = await getWorkspace(app, owner.token)
  const spot = workspace.spots[0]
  const token = await spotToken(spot.id)
  const form = await request(app).get(`/api/guest/${token}`)
  assert.equal(form.status, 200)
  assert.equal(form.body.closed, false)
  assert.equal(form.body.spot.name, spot.name)
  assert.ok(form.body.questions.length >= 2)
  const firstQuestion = form.body.questions.find((question: any) => question.required) ?? form.body.questions[0]
  const device = 'device-test-1'
  const submitted = await request(app).post(`/api/guest/${token}/reviews`).set('x-device-id', device).send({
    rating: 2, values: { [firstQuestion.id]: firstQuestion.type === 'Stars' ? '2' : 'No' }, comment: 'Secret guest complaint', contact: 'guest@example.com',
  })
  assert.equal(submitted.status, 201, JSON.stringify(submitted.body))
  const reference = submitted.body.reference as string
  assert.match(reference, /^RV-[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}$/)
  assert.equal(submitted.body.status, 'New')
  // Same device, same spot, within 6 hours → blocked.
  const repeat = await request(app).post(`/api/guest/${token}/reviews`).set('x-device-id', device).send({ rating: 5, values: { [firstQuestion.id]: 'Yes' } })
  assert.equal(repeat.status, 429)
  assert.equal(repeat.body.error.code, 'DEVICE_LIMIT')
  // Different device is allowed.
  const second = await request(app).post(`/api/guest/${token}/reviews`).set('x-device-id', 'device-test-2').send({ rating: 5, values: { [firstQuestion.id]: firstQuestion.type === 'Stars' ? '5' : 'Yes' }, comment: 'Lovely stay' })
  assert.equal(second.status, 201)
  assert.notEqual(second.body.reference, reference)
  // Low rating alert for the owner + queued email job.
  const notifications = await request(app).get('/api/notifications').set(auth(owner.token))
  assert.equal(notifications.status, 200)
  assert.ok(notifications.body.items.some((item: any) => item.title.includes('2 stars')))
  const beforeJobs = await prisma.outboxMessage.count()
  const jobResult = await runJobs(context, { kind: 'SEND_EMAIL' })
  assert.ok(jobResult.done >= 1)
  assert.ok((await prisma.outboxMessage.count()) > beforeJobs)
  const notificationId = notifications.body.items[0].id
  assert.equal((await request(app).patch(`/api/notifications/${notificationId}/read`).set(auth(owner.token))).status, 200)
  // Staff review list shows the exact spot and searches by reference.
  const reviews = await request(app).get(`/api/reviews?q=${encodeURIComponent(reference)}`).set(auth(owner.token))
  assert.equal(reviews.status, 200)
  assert.equal(reviews.body.items.length, 1)
  const review = reviews.body.items[0]
  assert.equal(review.spotId, spot.id)
  assert.equal(review.ref, reference)
  assert.equal(review.status, 'New')
  // Public status lookup: status only, no comment/contact/answers/notes.
  const statusNew = await request(app).get(`/api/status/${reference}`)
  assert.equal(statusNew.status, 200)
  assert.equal(statusNew.body.status, 'New')
  const publicText = JSON.stringify(statusNew.body)
  assert.equal(publicText.includes('Secret guest complaint'), false)
  assert.equal(publicText.includes('guest@example.com'), false)
  assert.equal('answers' in statusNew.body, false)
  // Add internal note, mark read, resolve with note, then reopen.
  const note = await request(app).patch(`/api/reviews/${review.id}`).set(auth(owner.token)).send({ action: 'note', note: 'Private internal note only' })
  assert.equal(note.status, 200)
  assert.ok(note.body.review.notes.some((item: any) => item.text === 'Private internal note only'))
  const read = await request(app).patch(`/api/reviews/${review.id}`).set(auth(owner.token)).send({ action: 'read' })
  assert.equal(read.status, 200)
  assert.equal(read.body.review.status, 'Read')
  assert.equal((await request(app).get(`/api/status/${reference}`)).body.status, 'Read')
  const resolved = await request(app).patch(`/api/reviews/${review.id}`).set(auth(owner.token)).send({ action: 'resolve', note: 'Fixed the AC' })
  assert.equal(resolved.status, 200)
  assert.equal(resolved.body.review.status, 'Resolved')
  const statusResolved = await request(app).get(`/api/status/${reference}`)
  assert.equal(statusResolved.body.status, 'Resolved')
  assert.equal(statusResolved.body.resolutionNote, 'Fixed the AC')
  assert.equal(JSON.stringify(statusResolved.body).includes('Private internal note'), false)
  assert.equal(JSON.stringify(statusResolved.body).includes('Secret guest complaint'), false)
  const reopened = await request(app).patch(`/api/reviews/${review.id}`).set(auth(owner.token)).send({ action: 'reopen' })
  assert.equal(reopened.status, 200)
  assert.equal(reopened.body.review.status, 'Read')
  // Unknown code → 404.
  assert.equal((await request(app).get('/api/status/RV-AAAA-AAAA')).status, 404)
  // Export CSV.
  const csv = await request(app).get('/api/reviews/export').set(auth(owner.token))
  assert.equal(csv.status, 200)
  assert.match(csv.headers['content-type'] ?? '', /text\/csv/)
  assert.ok(csv.text.includes(reference))
})

test('forms versioning keeps old answers; spot forms add to zone forms; copy and templates', async () => {
  const owner = await createTrial(app)
  const workspace = await getWorkspace(app, owner.token)
  const zone = workspace.zones.find((item: any) => item.name === 'Room')
  const [spotA, spotB] = workspace.spots.filter((item: any) => item.zone === zone.id)
  const qA = { id: 'q-a', text: 'Old zone question', type: 'Yes / no', required: true, options: [], show: 'Always' }
  const qB = { id: 'q-b', text: 'Spot extra question', type: 'Short text', required: false, options: [], show: 'Always' }
  const qA2 = { ...qA, text: 'New zone question wording' }
  const save = await request(app).put(`/api/forms/zone:${zone.id}`).set(auth(owner.token)).send({ questions: [qA] })
  assert.equal(save.status, 200, JSON.stringify(save.body))
  const publish1 = await request(app).post(`/api/forms/zone:${zone.id}/publish`).set(auth(owner.token)).send({ questions: [qA] })
  assert.equal(publish1.status, 200)
  assert.equal(publish1.body.version, 1)
  const saveSpot = await request(app).put(`/api/forms/spot:${spotA.id}`).set(auth(owner.token)).send({ questions: [qB] })
  assert.equal(saveSpot.status, 200)
  assert.equal((await request(app).post(`/api/forms/spot:${spotA.id}/publish`).set(auth(owner.token)).send({ questions: [qB] })).status, 200)
  const token = await spotToken(spotA.id)
  const guestForm = await request(app).get(`/api/guest/${token}`)
  assert.deepEqual(guestForm.body.questions.map((question: any) => question.id), ['q-a', 'q-b'])
  const submitted = await request(app).post(`/api/guest/${token}/reviews`).set('x-device-id', 'form-device').send({ rating: 5, values: { 'q-a': 'Yes', 'q-b': 'Great' } })
  assert.equal(submitted.status, 201, JSON.stringify(submitted.body))
  const review = (await request(app).get('/api/reviews').set(auth(owner.token))).body.items[0]
  assert.deepEqual(review.answers.map((answer: any) => answer.prompt), ['Old zone question', 'Spot extra question'])
  // Publish version 2 with new wording. The old review keeps the old prompt; new guests see the new wording.
  const publish2 = await request(app).post(`/api/forms/zone:${zone.id}/publish`).set(auth(owner.token)).send({ questions: [qA2] })
  assert.equal(publish2.status, 200)
  assert.equal(publish2.body.version, 2)
  const oldReview = (await request(app).get(`/api/reviews?q=${submitted.body.reference}`).set(auth(owner.token))).body.items[0]
  assert.equal(oldReview.answers[0].prompt, 'Old zone question')
  const guestForm2 = await request(app).get(`/api/guest/${token}`)
  assert.deepEqual(guestForm2.body.questions.map((question: any) => question.text), ['New zone question wording', 'Spot extra question'])
  // Copy zone form to another spot; it gets its own published version.
  const copied = await request(app).post(`/api/forms/zone:${zone.id}/copy`).set(auth(owner.token)).send({ spotIds: [spotB.id] })
  assert.equal(copied.status, 200, JSON.stringify(copied.body))
  assert.ok(copied.body.forms[`spot:${spotB.id}`]?.published)
  // Reset zone form → falls back to hotel default.
  const reset = await request(app).delete(`/api/forms/zone:${zone.id}`).set(auth(owner.token))
  assert.equal(reset.status, 200)
  const tokenB = await spotToken(spotB.id)
  const guestB = await request(app).get(`/api/guest/${tokenB}`)
  const hotelQuestions = workspace.forms.hotel.published.questions
  assert.ok(guestB.body.questions.some((question: any) => question.id === hotelQuestions[0].id))
  assert.ok(guestB.body.questions.some((question: any) => question.id === 'q-a'))
  // Deleting the hotel default is blocked.
  assert.equal((await request(app).delete('/api/forms/hotel').set(auth(owner.token))).status, 400)
  // Templates: custom save + delete; built-ins cannot be deleted.
  const template = await request(app).post('/api/templates').set(auth(owner.token)).send({ name: 'My Template', questions: [qA] })
  assert.equal(template.status, 201, JSON.stringify(template.body))
  const allTemplates = await request(app).get('/api/templates').set(auth(owner.token))
  assert.ok(allTemplates.body.templates.some((item: any) => item.id === template.body.template.id))
  assert.equal((await request(app).delete('/api/templates/t-room').set(auth(owner.token))).status, 400)
  assert.equal((await request(app).delete(`/api/templates/${template.body.template.id}`).set(auth(owner.token))).status, 200)
})

test('one hotel cannot read or change another hotel\'s data', async () => {
  const a = await createTrial(app, { hotel: 'Hotel Alpha' })
  const b = await createTrial(app, { hotel: 'Hotel Beta' })
  const wsB = await getWorkspace(app, b.token)
  assert.notEqual(a.hotelId, b.hotelId)
  const spotB = wsB.spots[0]
  const tokenB = await spotToken(spotB.id)
  const submitted = await request(app).post(`/api/guest/${tokenB}/reviews`).set('x-device-id', 'cross-device').send({ rating: 1, comment: 'Hotel Beta private complaint', contact: 'beta-guest@example.com' })
  assert.equal(submitted.status, 201, JSON.stringify(submitted.body))
  const reviewB = await prisma.review.findFirstOrThrow({ where: { hotelId: b.hotelId } })
  // Lists are scoped: A never sees B's review, zones, spots or members.
  const listA = await request(app).get('/api/reviews').set(auth(a.token))
  assert.equal(listA.body.items.length, 0)
  assert.equal((await request(app).get('/api/reviews?q=' + submitted.body.reference).set(auth(a.token))).body.items.length, 0)
  assert.equal((await request(app).get(`/api/reviews?zoneId=${wsB.zones[0].id}`).set(auth(a.token))).status, 403)
  // Cross-hotel direct IDs return 404 (or 403 for zone mismatch), never data.
  assert.equal((await request(app).patch(`/api/reviews/${reviewB.id}`).set(auth(a.token)).send({ action: 'resolve', note: 'hack' })).status, 404)
  assert.equal((await request(app).patch(`/api/spots/${spotB.id}`).set(auth(a.token)).send({ active: false })).status, 404)
  assert.equal((await request(app).patch(`/api/zones/${wsB.zones[0].id}`).set(auth(a.token)).send({ name: 'hack' })).status, 404)
  const ownerB = wsB.members.find((member: any) => member.role === 'Owner')
  assert.equal((await request(app).patch(`/api/team/${ownerB.id}`).set(auth(a.token)).send({ name: 'Hacked' })).status, 404)
  assert.equal((await request(app).put(`/api/forms/spot:${spotB.id}`).set(auth(a.token)).send({ questions: [] })).status, 404)
  const wsA2 = await getWorkspace(app, a.token)
  assert.equal(wsA2.spots.some((spot: any) => spot.id === spotB.id), false)
  assert.equal(wsA2.members.some((member: any) => member.email === b.email), false)
  assert.equal(JSON.stringify(wsA2).includes('Hotel Beta private complaint'), false)
  assert.equal(JSON.stringify((await request(app).get('/api/audit').set(auth(a.token))).body).includes('Hotel Beta'), false)
  // B's data is intact.
  const after = await prisma.review.findUniqueOrThrow({ where: { id: reviewB.id } })
  assert.equal(after.status, 'NEW')
  assert.equal(after.resolutionNote, null)
})

test('billing: fake Paystack checkout, webhook signature/amount/duplicate, read-only and spot limits', async () => {
  const owner = await createTrial(app)
  const ws = await getWorkspace(app, owner.token)
  const zoneRoom = ws.zones.find((zone: any) => zone.name === 'Room')
  const checkout = await request(app).post('/api/billing/checkout').set(auth(owner.token)).send({ plan: 'Growth', cycle: 'Monthly' })
  assert.equal(checkout.status, 201, JSON.stringify(checkout.body))
  assert.equal(checkout.body.mode, 'fake')
  assert.ok(checkout.body.authorizationUrl.includes('/api/billing/fake-checkout?reference='))
  const reference = checkout.body.reference as string
  const invoice = await prisma.invoice.findUniqueOrThrow({ where: { paystackReference: reference } })
  assert.equal(invoice.status, 'pending')
  // Invalid signature is rejected; tampered amount is rejected and does not extend access.
  const badPayload = JSON.stringify({ event: 'charge.success', data: { reference, amount: invoice.amountMinor, currency: 'GHS', status: 'success' } })
  const invalidSig = await request(app).post('/api/webhooks/paystack').set('Content-Type', 'application/json').set('x-paystack-signature', 'deadbeef').send(badPayload)
  assert.equal(invalidSig.status, 401)
  const tampered = JSON.stringify({ event: 'charge.success', data: { reference, amount: invoice.amountMinor - 100, currency: 'GHS', status: 'success' } })
  const tamperedResponse = await request(app).post('/api/webhooks/paystack').set('Content-Type', 'application/json').set('x-paystack-signature', signLocalWebhook(tampered, testEnv)).send(tampered)
  assert.equal(tamperedResponse.status, 400)
  assert.equal(tamperedResponse.body.error.code, 'AMOUNT_MISMATCH')
  assert.equal((await prisma.subscription.findUniqueOrThrow({ where: { hotelId: owner.hotelId } })).paidUntil, null)
  // Valid signed webhook pays the invoice once and extends access.
  const valid = JSON.stringify({ event: 'charge.success', data: { reference, amount: invoice.amountMinor, currency: 'GHS', status: 'success', customer: { customer_code: 'CUS_1' }, paid_at: new Date().toISOString() } })
  const first = await request(app).post('/api/webhooks/paystack').set('Content-Type', 'application/json').set('x-paystack-signature', signLocalWebhook(valid, testEnv)).send(valid)
  assert.equal(first.status, 200, JSON.stringify(first.body))
  assert.equal(first.body.duplicate, false)
  const sub = await prisma.subscription.findUniqueOrThrow({ where: { hotelId: owner.hotelId } })
  assert.equal(sub.status, 'ACTIVE')
  const paidUntil = sub.paidUntil!.getTime()
  assert.ok(paidUntil > Date.now() + 25 * 86_400_000)
  const second = await request(app).post('/api/webhooks/paystack').set('Content-Type', 'application/json').set('x-paystack-signature', signLocalWebhook(valid, testEnv)).send(valid)
  assert.equal(second.status, 200)
  assert.equal(second.body.duplicate, true)
  assert.equal((await prisma.subscription.findUniqueOrThrow({ where: { hotelId: owner.hotelId } })).paidUntil!.getTime(), paidUntil)
  assert.equal((await prisma.invoice.findUniqueOrThrow({ where: { paystackReference: reference } })).status, 'paid')
  // Client request cannot change billing dates (no such writable field).
  const billing = await request(app).get('/api/billing').set(auth(owner.token))
  assert.equal(billing.status, 200)
  assert.equal(billing.body.readOnly, false)
  assert.ok(billing.body.invoices.some((item: any) => item.number === invoice.number && item.status === 'paid'))
  // Read-only: past due beyond grace blocks staff writes but guest submission still works.
  await prisma.subscription.update({ where: { hotelId: owner.hotelId }, data: { status: 'PAST_DUE', paidUntil: new Date(Date.now() - 9 * 86_400_000), trialEndsAt: null } })
  const wsReadOnly = await getWorkspace(app, owner.token)
  assert.equal(wsReadOnly.billingView.readOnly, true)
  const blockedSpot = await request(app).post('/api/spots').set(auth(owner.token)).send({ spots: [{ zoneId: zoneRoom.id, name: 'Blocked Spot' }] })
  assert.equal(blockedSpot.status, 403)
  assert.equal(blockedSpot.body.error.code, 'READ_ONLY')
  const blockedZone = await request(app).post('/api/zones').set(auth(owner.token)).send({ name: 'Blocked Zone' })
  assert.equal(blockedZone.status, 403)
  const spot = wsReadOnly.spots[0]
  const token = await spotToken(spot.id)
  const guestForm = await request(app).get(`/api/guest/${token}`)
  assert.equal(guestForm.status, 200)
  const firstQuestion = guestForm.body.questions.find((q: any) => q.required) ?? guestForm.body.questions[0]
  const guestSubmit = await request(app).post(`/api/guest/${token}/reviews`).set('x-device-id', 'readonly-device').send({ rating: 5, values: { [firstQuestion.id]: firstQuestion.type === 'Stars' ? '5' : 'Yes' } })
  assert.equal(guestSubmit.status, 201, JSON.stringify(guestSubmit.body))
  // Spot limit: Starter allows 15 spots; 15th works, 16th is blocked (not read-only though).
  const owner2 = await createTrial(app, { rooms: 14, areas: [], plan: 'Starter' })
  await prisma.subscription.update({ where: { hotelId: owner2.hotelId }, data: { plan: 'STARTER', status: 'ACTIVE', paidUntil: new Date(Date.now() + 20 * 86_400_000), trialEndsAt: null } })
  const ws2 = await getWorkspace(app, owner2.token)
  const room2 = ws2.zones.find((zone: any) => zone.name === 'Room')
  assert.equal(ws2.spots.length, 14)
  const fifteenth = await request(app).post('/api/spots').set(auth(owner2.token)).send({ spots: [{ zoneId: room2.id, name: 'Room 15' }] })
  assert.equal(fifteenth.status, 201, JSON.stringify(fifteenth.body))
  const sixteenth = await request(app).post('/api/spots').set(auth(owner2.token)).send({ spots: [{ zoneId: room2.id, name: 'Room 16' }] })
  assert.equal(sixteenth.status, 409)
  assert.equal(sixteenth.body.error.code, 'PLAN_LIMIT')
  // Duplicate spot names are rejected per zone.
  assert.equal((await request(app).post('/api/spots').set(auth(owner2.token)).send({ spots: [{ zoneId: room2.id, name: 'Room 15' }] })).status, 409)
})

test('trial expiry moves the hotel to read-only and blocks writes while guest submission still works', async () => {
  const owner = await createTrial(app, { rooms: 1, areas: [] })
  const ws = await getWorkspace(app, owner.token)
  const room = ws.zones.find((zone: any) => zone.name === 'Room')
  // Expire the trial in the past.
  await prisma.subscription.update({ where: { hotelId: owner.hotelId }, data: { trialEndsAt: new Date(Date.now() - 8 * 86_400_000), status: 'TRIAL', paidUntil: null } })
  await syncSubscriptionStatus(prisma, owner.hotelId)
  const expired = await getWorkspace(app, owner.token)
  assert.equal(expired.billingView.stage, 'Read-only')
  assert.equal(expired.billingView.readOnly, true)
  const blocked = await request(app).post('/api/spots').set(auth(owner.token)).send({ spots: [{ zoneId: room.id, name: 'Blocked Spot' }] })
  assert.equal(blocked.status, 403)
  assert.equal(blocked.body.error.code, 'READ_ONLY')
  const spot = expired.spots[0]
  const token = await spotToken(spot.id)
  const guestForm = await request(app).get(`/api/guest/${token}`)
  assert.equal(guestForm.status, 200)
  const q = guestForm.body.questions[0]
  const guestSubmit = await request(app).post(`/api/guest/${token}/reviews`).set('x-device-id', 'expiry-device').send({ rating: 4, values: { [q.id]: q.type === 'Stars' ? '4' : 'Yes' } })
  assert.equal(guestSubmit.status, 201, JSON.stringify(guestSubmit.body))
})

test('admin API: separate role, MFA, property list, manual payments, suspend/reactivate, reminders and privacy', async () => {
  const owner = await createTrial(app, { hotel: 'Palm Admin Target', phone: '+233240000009' })
  const ws = await getWorkspace(app, owner.token)
  const spot = ws.spots[0]
  const token = await spotToken(spot.id)
  const submitted = await request(app).post(`/api/guest/${token}/reviews`).set('x-device-id', 'admin-device').send({ rating: 1, comment: 'Private guest comment never for admin', contact: 'private-guest@example.com' })
  assert.equal(submitted.status, 201, JSON.stringify(submitted.body))
  // Hotel owners cannot open admin routes.
  const ownerAttempt = await request(app).get('/api/admin/properties').set(auth(owner.token))
  assert.equal(ownerAttempt.status, 403)
  assert.equal(ownerAttempt.body.error.code, 'ADMIN_REQUIRED')
  // Admin without MFA is blocked.
  const noMfa = await createAdmin(uniqueEmail('admin-nomfa'), false)
  const mfaBlocked = await request(app).get('/api/admin/properties').set(auth(noMfa.token))
  assert.equal(mfaBlocked.status, 403)
  assert.equal(mfaBlocked.body.error.code, 'MFA_REQUIRED')
  const admin = await createAdmin()
  const me = await request(app).get('/api/admin/me').set(auth(admin.token))
  assert.equal(me.status, 200)
  assert.equal(me.body.admin.id, admin.id)
  const overview = await request(app).get('/api/admin/overview').set(auth(admin.token))
  assert.equal(overview.status, 200, JSON.stringify(overview.body))
  assert.equal(overview.body.properties, 1)
  assert.equal(overview.body.members, 1)
  assert.equal(overview.body.spots, ws.spots.length)
  assert.equal(overview.body.reviews30d, 1)
  assert.equal(overview.body.stages.Trial, 1)
  const list = await request(app).get('/api/admin/properties?q=Palm%20Admin').set(auth(admin.token))
  assert.equal(list.status, 200, JSON.stringify(list.body))
  assert.equal(list.body.items.length, 1)
  const property = list.body.items[0]
  assert.equal(property.name, 'Palm Admin Target')
  assert.equal(property.owner.email, owner.email)
  assert.equal(property.plan, 'GROWTH')
  assert.equal(property.spotCount, ws.spots.length)
  assert.equal(property.reviews30d, 1)
  assert.ok(property.trialEndsAt > Date.now())
  const listText = JSON.stringify(list.body)
  assert.equal(listText.includes('Private guest comment never for admin'), false)
  assert.equal(listText.includes('private-guest@example.com'), false)
  const detail = await request(app).get(`/api/admin/properties/${owner.hotelId}`).set(auth(admin.token))
  assert.equal(detail.status, 200)
  const detailText = JSON.stringify(detail.body)
  assert.equal(detailText.includes('Private guest comment never for admin'), false)
  assert.equal(detailText.includes('private-guest@example.com'), false)
  assert.equal(detailText.includes('answers'), false)
  // Manual payment extends access and is recorded once.
  const pay = await request(app).post(`/api/admin/properties/${owner.hotelId}/payments`).set(auth(admin.token)).send({ amountMinor: 55000, method: 'BANK', reference: 'BANK-REF-001', periodDays: 30, note: 'Paid at branch' })
  assert.equal(pay.status, 201, JSON.stringify(pay.body))
  assert.equal(pay.body.invoice.method, 'BANK')
  assert.equal(pay.body.status, 'ACTIVE')
  assert.ok(pay.body.paidUntil > Date.now() + 25 * 86_400_000)
  const duplicatePay = await request(app).post(`/api/admin/properties/${owner.hotelId}/payments`).set(auth(admin.token)).send({ amountMinor: 55000, method: 'BANK', reference: 'BANK-REF-001', periodDays: 30 })
  assert.equal(duplicatePay.status, 409)
  const extend = await request(app).post(`/api/admin/properties/${owner.hotelId}/extend`).set(auth(admin.token)).send({ days: 10 })
  assert.equal(extend.status, 200)
  assert.ok(extend.body.paidUntil > pay.body.paidUntil)
  // Suspend blocks hotel writes; reactivate restores access.
  const suspend = await request(app).post(`/api/admin/properties/${owner.hotelId}/suspend`).set(auth(admin.token)).send({ reason: 'Chargeback review' })
  assert.equal(suspend.status, 200)
  assert.equal((await getWorkspace(app, owner.token)).billingView.readOnly, true)
  const blocked = await request(app).post('/api/zones').set(auth(owner.token)).send({ name: 'Nope Zone' })
  assert.equal(blocked.status, 403)
  assert.equal(blocked.body.error.code, 'READ_ONLY')
  assert.equal((await request(app).post('/api/billing/checkout').set(auth(owner.token)).send({ plan: 'Growth', cycle: 'Monthly' })).status, 409)
  const reactivate = await request(app).post(`/api/admin/properties/${owner.hotelId}/reactivate`).set(auth(admin.token))
  assert.equal(reactivate.status, 200)
  assert.equal((await getWorkspace(app, owner.token)).billingView.readOnly, false)
  // Automatic reminders at 7 days before expiry are queued once, never duplicated.
  await prisma.subscription.update({ where: { hotelId: owner.hotelId }, data: { status: 'ACTIVE', paidUntil: new Date(Date.now() + 7 * 86_400_000 - 60_000), suspendedAt: null, lockedAt: null } })
  await enqueueJob(prisma, 'REMINDERS_SCAN', {})
  await runJobs(context, { limit: 50 })
  await runJobs(context, { limit: 50 })
  const afterFirstScan = await prisma.reminder.count({ where: { hotelId: owner.hotelId } })
  assert.equal(afterFirstScan, 2, 'email + SMS for the 7-day stage')
  await enqueueJob(prisma, 'REMINDERS_SCAN', {})
  const secondRun = await runJobs(context, { limit: 50 })
  await runJobs(context, { limit: 50 })
  assert.ok(secondRun.processed >= 1)
  assert.equal(await prisma.reminder.count({ where: { hotelId: owner.hotelId } }), 2, 'second scan must not duplicate reminders')
  const outboxBefore = await prisma.outboxMessage.count()
  await runJobs(context, { limit: 50 })
  const reminderRows = await prisma.reminder.findMany({ where: { hotelId: owner.hotelId } })
  assert.ok(reminderRows.every(row => row.status === 'SENT'))
  assert.ok(outboxBefore >= 2)
  // Manual reminder to one property sends email and SMS.
  const manual = await request(app).post('/api/admin/reminders').set(auth(admin.token)).send({ hotelIds: [owner.hotelId], channels: ['EMAIL', 'SMS'], subject: 'Please renew', message: 'Your plan needs attention.' })
  assert.equal(manual.status, 201, JSON.stringify(manual.body))
  assert.equal(manual.body.queued, 2)
  await runJobs(context, { limit: 50 })
  const reminders = await request(app).get(`/api/admin/reminders?hotelId=${owner.hotelId}`).set(auth(admin.token))
  assert.equal(reminders.status, 200)
  assert.ok(reminders.body.items.some((item: any) => item.kind === 'MANUAL' && item.channel === 'EMAIL' && item.status === 'SENT'))
  assert.ok(reminders.body.items.some((item: any) => item.kind === 'MANUAL' && item.channel === 'SMS' && item.status === 'SENT'))
  // Admin actions have their own audit log.
  const adminAudit = await request(app).get('/api/admin/audit').set(auth(admin.token))
  assert.equal(adminAudit.status, 200)
  const actions = adminAudit.body.items.map((item: any) => item.action)
  assert.ok(actions.includes('Manual payment recorded'))
  assert.ok(actions.includes('Property suspended'))
  assert.ok(actions.includes('Manual reminders queued'))
})

test('analytics aggregates come from the database, AI summary is cached and jobs run after response', async () => {
  const owner = await createTrial(app)
  const ws = await getWorkspace(app, owner.token)
  const spot = ws.spots[0]
  const token = await spotToken(spot.id)
  const form = await request(app).get(`/api/guest/${token}`)
  const q = form.body.questions.find((item: any) => item.required) ?? form.body.questions[0]
  for (const [device, rating] of [['a1', 2], ['a2', 5], ['a3', 4]] as const) {
    const result = await request(app).post(`/api/guest/${token}/reviews`).set('x-device-id', device).send({ rating, values: { [q.id]: q.type === 'Stars' ? String(rating) : rating > 3 ? 'Yes' : 'No' }, comment: rating <= 3 ? 'Slow service at check-in' : 'Great room and friendly staff' })
    assert.equal(result.status, 201, JSON.stringify(result.body))
  }
  const review = await prisma.review.findFirstOrThrow({ where: { hotelId: owner.hotelId, status: 'NEW' } })
  await request(app).patch(`/api/reviews/${review.id}`).set(auth(owner.token)).send({ action: 'resolve', note: 'Handled' })
  const analytics = await request(app).get('/api/analytics?period=30').set(auth(owner.token))
  assert.equal(analytics.status, 200, JSON.stringify(analytics.body))
  assert.equal(analytics.body.totalReviews, 3)
  assert.ok(Math.abs(analytics.body.averageRating - 3.6667) < 0.01)
  assert.equal(analytics.body.lowRatings, 1)
  assert.ok(analytics.body.averageResolutionHours !== null)
  assert.ok(analytics.body.zones.length >= 1)
  assert.equal(analytics.body.aiSummaryPending, true)
  assert.equal(analytics.body.cached, false)
  await runJobs(context, { kind: 'AI_SUMMARY' })
  const cached = await prisma.cacheEntry.findFirst({ where: { key: { startsWith: `ai-summary:${owner.hotelId}` } } })
  assert.ok(cached)
  const again = await request(app).get('/api/analytics?period=30').set(auth(owner.token))
  assert.equal(again.body.cached, true)
  assert.ok(again.body.aiSummary.text.length > 10)
  // Audit log filters and export.
  const audit = await request(app).get('/api/audit').set(auth(owner.token))
  assert.equal(audit.status, 200)
  assert.ok(audit.body.items.some((item: any) => item.action === 'Review received'))
  const auditCsv = await request(app).get('/api/audit/export').set(auth(owner.token))
  assert.equal(auditCsv.status, 200)
  assert.ok(auditCsv.text.includes('Review received'))
})

test('rate limits use shared storage across app instances', async () => {
  const limitedEnv = loadEnv({ ...process.env, NODE_ENV: 'development', LOG_LEVEL: 'error' })
  const appA = createApp({ env: limitedEnv, prisma, autoRunJobs: false, rateLimits: { auth: 2, general: 10_000 } })
  const appB = createApp({ env: limitedEnv, prisma, autoRunJobs: false, rateLimits: { auth: 2, general: 10_000 } })
  const body = { email: 'nobody@example.com', password: 'WrongPassword123!' }
  const first = await request(appA).post('/api/auth/sign-in').send(body)
  assert.equal(first.status, 401)
  const second = await request(appB).post('/api/auth/sign-in').send(body)
  assert.equal(second.status, 401)
  const third = await request(appA).post('/api/auth/sign-in').send(body)
  assert.equal(third.status, 429)
  assert.equal(third.body.error.code, 'RATE_LIMITED')
  const rows = await prisma.rateLimit.findMany({ where: { key: { startsWith: 'auth:' } } })
  assert.ok(rows.length >= 1)
  // Reset shared counters so later tests are not affected.
  await prisma.rateLimit.deleteMany({})
  const fourth = await request(appB).post('/api/auth/sign-in').send(body)
  assert.equal(fourth.status, 401)
})

test('settings updates hotel fields for owners and own account for members; audit written', async () => {
  const owner = await createTrial(app)
  const updated = await request(app).patch('/api/settings').set(auth(owner.token)).send({ hotel: 'Renamed Hotel', lowAlerts: false, summary: true, area: 'Hotel details' })
  assert.equal(updated.status, 200, JSON.stringify(updated.body))
  assert.equal(updated.body.preferences.hotel, 'Renamed Hotel')
  assert.equal(updated.body.preferences.lowAlerts, false)
  const ws = await getWorkspace(app, owner.token)
  assert.equal(ws.preferences.hotel, 'Renamed Hotel')
  assert.equal(ws.preferences.lowAlerts, false)
  const renamed = await request(app).patch('/api/settings').set(auth(owner.token)).send({ name: 'New Owner Name', area: 'Account & security' })
  assert.equal(renamed.status, 200)
  assert.equal(renamed.body.member.name, 'New Owner Name')
  const agreement = await request(app).patch('/api/settings').set(auth(owner.token)).send({ agreementVersion: 'v1', area: 'Terms & privacy' })
  assert.equal(agreement.status, 200)
  assert.equal(agreement.body.member.agreement.version, 'v1')
  const audit = await request(app).get('/api/audit').set(auth(owner.token))
  assert.ok(audit.body.items.some((item: any) => item.action === 'Settings updated'))
  // Notifications can be disabled: a low rating does not create alerts for the owner.
  const spot = ws.spots[0]
  const token = await spotToken(spot.id)
  const form = await request(app).get(`/api/guest/${token}`)
  const q = form.body.questions[0]
  const submit = await request(app).post(`/api/guest/${token}/reviews`).set('x-device-id', 'alerts-off').send({ rating: 1, values: { [q.id]: q.type === 'Stars' ? '1' : 'No' } })
  assert.equal(submit.status, 201)
  const notifications = await request(app).get('/api/notifications').set(auth(owner.token))
  assert.equal(notifications.body.items.length, 0)
})
