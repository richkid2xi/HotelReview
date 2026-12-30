import test, { before, beforeEach, after } from 'node:test'
import assert from 'node:assert/strict'
import request from 'supertest'
import { PrismaClient } from '@prisma/client'
import { createApp } from '../src/app.js'
import { loadEnv } from '../src/config/env.js'
import { buildAdapters } from '../src/adapters/index.js'
import { hashPassword } from '../src/adapters/auth-fake.js'
import { runJobs } from '../src/lib/jobs.js'
import { createLogger } from '../src/lib/logger.js'
import { auth, createTrial, getWorkspace, truncateAll, uniqueEmail } from './helpers.js'

const testEnv = loadEnv({ ...process.env, NODE_ENV: 'test', LOG_LEVEL: 'error', APP_URL: 'http://localhost:8443', PUBLIC_API_URL: 'http://localhost:3001', CORS_ORIGIN: 'http://localhost:8443' })
const prisma = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL } } })
const logger = createLogger('error')
const adapters = buildAdapters(testEnv, prisma, logger)
const context = { prisma, adapters, env: testEnv, logger }
const app = createApp({ env: testEnv, prisma, autoRunJobs: false })

before(async () => { await prisma.$connect() })
beforeEach(async () => { await truncateAll(prisma) })
after(async () => { await prisma.$disconnect() })

async function createAdmin(email = uniqueEmail('admin'), role: 'ADMIN' | 'SUPPORT' | 'FINANCE' = 'ADMIN', permissions: string[] = []) {
  const password = 'AdminPass123!'
  const authUser = await prisma.localAuthUser.create({ data: { email, name: 'Platform Admin', passwordHash: hashPassword(password), isAdmin: true, mfa: role === 'ADMIN', bannedAt: role === 'ADMIN' ? null : null } })
  if (role !== 'ADMIN') await prisma.localAuthUser.update({ where: { id: authUser.id }, data: { mfa: true } })
  await prisma.platformAdmin.create({ data: { authUserId: authUser.id, email, name: 'Platform Admin', role, permissions, mfaEnrolled: true } })
  const signIn = await request(app).post('/api/auth/sign-in').send({ email, password })
  assert.equal(signIn.status, 200, JSON.stringify(signIn.body))
  assert.equal(signIn.body.kind, 'admin')
  return { token: signIn.body.token as string, email, password, id: signIn.body.admin.id as string }
}

async function spotToken(spotId: string) {
  const spot = await prisma.spot.findUniqueOrThrow({ where: { id: spotId }, select: { publicToken: true } })
  return spot.publicToken
}

test('expired hotel cannot retrieve locked review content by any route', async () => {
  const owner = await createTrial(app, { hotel: 'Read Only Hotel' })
  const ws = await getWorkspace(app, owner.token)
  const spot = ws.spots[0]
  const token = await spotToken(spot.id)
  const form = await request(app).get(`/api/guest/${token}`)
  const q = form.body.questions.find((item: any) => item.required) ?? form.body.questions[0]

  // A review received before expiry stays readable.
  const before = await request(app).post(`/api/guest/${token}/reviews`).set('x-device-id', 'before-device').send({ rating: 5, comment: 'Readable before expiry', contact: 'before@example.com', values: { [q.id]: q.type === 'Stars' ? '5' : 'Yes' } })
  assert.equal(before.status, 201, JSON.stringify(before.body))
  await prisma.review.updateMany({ where: { hotelId: owner.hotelId }, data: { createdAt: new Date(Date.now() - 10 * 86_400_000) } })

  // Expire the subscription: 8 days past trial end, so the 7-day grace has passed.
  await prisma.subscription.update({ where: { hotelId: owner.hotelId }, data: { status: 'READ_ONLY', trialEndsAt: new Date(Date.now() - 8 * 86_400_000), paidUntil: null, lockedAt: null, suspendedAt: null } })

  // Guest can still submit and get a reference code. No billing data is exposed to guests.
  const lockedSubmit = await request(app).post(`/api/guest/${token}/reviews`).set('x-device-id', 'after-device').send({ rating: 1, comment: 'LOCKED_SECRET_TEXT', contact: 'LOCKED_SECRET_CONTACT@example.com', values: { [q.id]: q.type === 'Stars' ? '1' : 'No' } })
  assert.equal(lockedSubmit.status, 201, JSON.stringify(lockedSubmit.body))
  assert.match(lockedSubmit.body.reference, /^RV-/)
  assert.equal(JSON.stringify(lockedSubmit.body).toLowerCase().includes('billing'), false)

  const lockedReview = await prisma.review.findFirstOrThrow({ where: { hotelId: owner.hotelId, comment: 'LOCKED_SECRET_TEXT' } })

  // Workspace: pre-expiry review stays; locked text/contact/rating stay out; counts are shown.
  const workspace = await getWorkspace(app, owner.token)
  const workspaceText = JSON.stringify(workspace)
  assert.equal(workspaceText.includes('Readable before expiry'), true)
  assert.equal(workspaceText.includes('LOCKED_SECRET_TEXT'), false)
  assert.equal(workspaceText.includes('LOCKED_SECRET_CONTACT'), false)
  assert.equal(workspace.reviews.length, 1)
  assert.equal(workspace.lockedSummary.locked, true)
  assert.equal(workspace.lockedSummary.total, 1)
  assert.equal(workspace.lockedSummary.byZone[0].count, 1)
  assert.ok(workspace.lockedSummary.byDate.length >= 1)
  assert.equal(workspace.notifications.some((item: any) => /Low rating: 1/.test(item.title)), false)
  assert.equal(workspace.audit.some((item: any) => /1 out of 5/.test(item.details ?? '')), false)

  // Review list and search.
  const list = await request(app).get('/api/reviews').set(auth(owner.token))
  assert.equal(list.status, 200)
  assert.equal(JSON.stringify(list.body).includes('LOCKED_SECRET'), false)
  assert.equal(list.body.items.length, 1)
  const search = await request(app).get('/api/reviews?q=LOCKED').set(auth(owner.token))
  assert.equal(search.body.items.length, 0)

  // Locked summary route returns counts only.
  const locked = await request(app).get('/api/reviews/locked').set(auth(owner.token))
  assert.equal(locked.status, 200)
  assert.equal(locked.body.locked, true)
  assert.equal(locked.body.total, 1)
  assert.equal(locked.body.byZone[0].count, 1)
  const lockedText = JSON.stringify(locked.body)
  assert.equal(lockedText.includes('LOCKED_SECRET'), false)
  assert.equal(lockedText.includes('rating'), false)
  assert.equal(lockedText.includes('contact'), false)

  // Export keeps locked content out.
  const csv = await request(app).get('/api/reviews/export').set(auth(owner.token))
  assert.equal(csv.status, 200)
  assert.equal(csv.text.includes('LOCKED_SECRET_TEXT'), false)
  assert.equal(csv.text.includes('LOCKED_SECRET_CONTACT'), false)
  assert.equal(csv.text.includes('Readable before expiry'), true)

  // Analytics and AI summary ignore locked reviews.
  const analytics = await request(app).get('/api/analytics?period=30').set(auth(owner.token))
  assert.equal(analytics.status, 200)
  assert.equal(analytics.body.totalReviews, 1)
  assert.equal(analytics.body.lowRatings, 0)
  assert.equal(JSON.stringify(analytics.body).includes('LOCKED_SECRET'), false)

  // Notifications exclude locked reviews.
  const notifications = await request(app).get('/api/notifications').set(auth(owner.token))
  assert.equal(notifications.status, 200)
  assert.equal(notifications.body.items.some((item: any) => item.reviewId === lockedReview.id), false)

  // Hotel audit export has no locked rating text.
  const auditExport = await request(app).get('/api/audit/export').set(auth(owner.token))
  assert.equal(auditExport.status, 200)
  assert.equal(/1 out of 5/.test(auditExport.text), false)

  // Direct update of a locked review is blocked.
  const patch = await request(app).patch(`/api/reviews/${lockedReview.id}`).set(auth(owner.token)).send({ action: 'read' })
  assert.equal(patch.status, 403)
  assert.equal(patch.body.error.code, 'REVIEW_LOCKED')
  assert.equal(JSON.stringify(patch.body).includes('LOCKED_SECRET'), false)

  // Hotel writes stay blocked while read-only.
  assert.equal((await request(app).post('/api/zones').set(auth(owner.token)).send({ name: 'Blocked Zone' })).status, 403)
  assert.equal((await request(app).post('/api/spots').set(auth(owner.token)).send({ spots: [{ zoneId: ws.zones[0].id, name: 'Blocked Spot' }] })).status, 403)
  assert.equal((await request(app).post('/api/team').set(auth(owner.token)).send({ name: 'Nope', email: 'nope@example.com', role: 'Staff', zones: [ws.zones[0].id] })).status, 403)
  assert.equal((await request(app).put('/api/forms/hotel').set(auth(owner.token)).send({ questions: [] })).status, 403)

  // Suspension stops guest submissions.
  const admin = await createAdmin()
  const suspend = await request(app).post(`/api/admin/properties/${owner.hotelId}/suspend`).set(auth(admin.token)).send({ reason: 'Abuse check' })
  assert.equal(suspend.status, 200)
  const suspendedSubmit = await request(app).post(`/api/guest/${token}/reviews`).set('x-device-id', 'suspended-device').send({ rating: 4, comment: 'Should not save', values: { [q.id]: q.type === 'Stars' ? '4' : 'Yes' } })
  assert.equal(suspendedSubmit.status, 409)
  assert.equal(suspendedSubmit.body.error.code, 'WORKSPACE_SUSPENDED')
  await request(app).post(`/api/admin/properties/${owner.hotelId}/reactivate`).set(auth(admin.token))

  // A manual payment unlocks everything at once.
  const pay = await request(app).post(`/api/admin/properties/${owner.hotelId}/payments`).set(auth(admin.token)).send({ amountMinor: 55000, method: 'BANK', reference: 'UNLOCK-REF-1', periodDays: 30 })
  assert.equal(pay.status, 201, JSON.stringify(pay.body))
  const unlocked = await getWorkspace(app, owner.token)
  assert.equal(JSON.stringify(unlocked).includes('LOCKED_SECRET_TEXT'), true)
  assert.equal(unlocked.reviews.length, 2)
  assert.equal(unlocked.lockedSummary.locked, false)
  const unlockedList = await request(app).get('/api/reviews?q=LOCKED').set(auth(owner.token))
  assert.equal(unlockedList.body.items.length, 1)
  const unlockedLocked = await request(app).get('/api/reviews/locked').set(auth(owner.token))
  assert.equal(unlockedLocked.body.locked, false)
  const unlockedAnalytics = await request(app).get('/api/analytics?period=30').set(auth(owner.token))
  assert.equal(unlockedAnalytics.body.totalReviews, 2)
})

test('admin permissions are enforced per role', async () => {
  const owner = await createTrial(app, { hotel: 'Role Target' })
  const support = await createAdmin(uniqueEmail('support'), 'SUPPORT')
  const finance = await createAdmin(uniqueEmail('finance'), 'FINANCE')
  const admin = await createAdmin(uniqueEmail('owner'))

  // Hotel users never reach admin routes.
  assert.equal((await request(app).get('/api/admin/properties').set(auth(owner.token))).status, 403)

  // Support can view hotels, help users, manage tickets and suspend.
  assert.equal((await request(app).get('/api/admin/properties').set(auth(support.token))).status, 200)
  assert.equal((await request(app).get('/api/admin/users').set(auth(support.token))).status, 200)
  assert.equal((await request(app).get('/api/admin/abuse/reviews').set(auth(support.token))).status, 200)
  assert.equal((await request(app).get('/api/admin/health').set(auth(support.token))).status, 200)
  assert.equal((await request(app).post('/api/admin/tickets').set(auth(support.token)).send({ hotelId: owner.hotelId, subject: 'Help me', body: 'Please check my plan.' })).status, 201)
  // Support cannot record payments, read billing, manage admins or templates.
  const supportPay = await request(app).post(`/api/admin/properties/${owner.hotelId}/payments`).set(auth(support.token)).send({ amountMinor: 1000, method: 'CASH', reference: 'SUP-1', periodDays: 10 })
  assert.equal(supportPay.status, 403)
  assert.equal(supportPay.body.error.code, 'ADMIN_PERMISSION_REQUIRED')
  assert.equal((await request(app).get('/api/admin/billing/invoices').set(auth(support.token))).status, 403)
  assert.equal((await request(app).get('/api/admin/admins').set(auth(support.token))).status, 403)
  assert.equal((await request(app).post('/api/admin/templates').set(auth(support.token)).send({ name: 'Nope', questions: [] })).status, 403)
  assert.equal((await request(app).get('/api/admin/audit').set(auth(support.token))).status, 403)

  // Finance can record payments and read billing and audit.
  const financePay = await request(app).post(`/api/admin/properties/${owner.hotelId}/payments`).set(auth(finance.token)).send({ amountMinor: 55000, method: 'BANK', reference: 'FIN-REF-1', periodDays: 30 })
  assert.equal(financePay.status, 201, JSON.stringify(financePay.body))
  assert.equal((await request(app).get('/api/admin/billing/invoices').set(auth(finance.token))).status, 200)
  assert.equal((await request(app).get('/api/admin/audit').set(auth(finance.token))).status, 200)
  // Finance cannot manage hotels, support tickets, users or admin team.
  assert.equal((await request(app).patch(`/api/admin/properties/${owner.hotelId}`).set(auth(finance.token)).send({ name: 'Nope' })).status, 403)
  assert.equal((await request(app).post('/api/admin/tickets').set(auth(finance.token)).send({ subject: 'No', body: 'Not allowed' })).status, 403)
  assert.equal((await request(app).get('/api/admin/users').set(auth(finance.token))).status, 403)
  assert.equal((await request(app).get('/api/admin/admins').set(auth(finance.token))).status, 403)

  // Owner has full access.
  assert.equal((await request(app).get('/api/admin/admins').set(auth(admin.token))).status, 200)
  assert.equal((await request(app).get('/api/admin/audit').set(auth(admin.token))).status, 200)
  assert.equal((await request(app).get('/api/admin/health').set(auth(admin.token))).status, 200)
})

test('admin platform features: hotels, onboarding, billing, view-as, team, access help, support, announcements, templates, abuse, health', async () => {
  const admin = await createAdmin(uniqueEmail('owner'))
  const owner = await createTrial(app, { hotel: 'Existing Hotel' })

  // Overview gives counts, revenue, locked reviews and needs action list.
  await request(app).post(`/api/admin/properties/${owner.hotelId}/payments`).set(auth(admin.token)).send({ amountMinor: 55000, method: 'BANK', reference: 'OV-REF-1', periodDays: 30 })
  const overview = await request(app).get('/api/admin/overview').set(auth(admin.token))
  assert.equal(overview.status, 200, JSON.stringify(overview.body))
  assert.equal(overview.body.properties, 1)
  assert.equal(overview.body.monthlyRevenueMinor, 55000)
  assert.ok(Array.isArray(overview.body.needsAction))
  assert.equal(typeof overview.body.lockedReviewsWaiting, 'number')
  assert.equal(typeof overview.body.active, 'number')

  // Add a hotel directly with plan, zones and QR codes.
  const created = await request(app).post('/api/admin/properties').set(auth(admin.token)).send({
    name: 'Direct Hotel', city: 'Accra', ownerName: 'Direct Owner', ownerEmail: 'direct-owner@example.com',
    plan: 'STARTER', trial: true, trialDays: 14,
    zones: [{ name: 'Room', spots: ['Room 001', 'Room 002'] }, { name: 'Lobby', spots: ['Front Desk'] }],
  })
  assert.equal(created.status, 201, JSON.stringify(created.body))
  assert.equal(created.body.property.plan, 'STARTER')
  assert.equal(created.body.spots.length, 3)
  assert.ok(created.body.temporaryPassword.length >= 12)
  const directHotelId = created.body.property.id as string
  const inviteSignIn = await request(app).post('/api/auth/sign-in').send({ email: 'direct-owner@example.com', password: created.body.temporaryPassword })
  assert.equal(inviteSignIn.status, 200, JSON.stringify(inviteSignIn.body))
  assert.equal(inviteSignIn.body.requiresPasswordChange, true)

  // Edit hotel and change plan.
  assert.equal((await request(app).patch(`/api/admin/properties/${directHotelId}`).set(auth(admin.token)).send({ city: 'Kumasi', phone: '+233200000000' })).status, 200)
  const plan = await request(app).patch(`/api/admin/properties/${directHotelId}/plan`).set(auth(admin.token)).send({ plan: 'PRO', cycle: 'YEARLY' })
  assert.equal(plan.status, 200)
  assert.equal(plan.body.plan, 'PRO')
  // Send owner invite.
  const invite = await request(app).post(`/api/admin/properties/${directHotelId}/invite`).set(auth(admin.token))
  assert.equal(invite.status, 200)
  assert.ok(invite.body.temporaryPassword)
  // Archive instead of delete, then restore.
  assert.equal((await request(app).post(`/api/admin/properties/${directHotelId}/archive`).set(auth(admin.token))).status, 200)
  const afterArchive = await request(app).get('/api/admin/properties').set(auth(admin.token))
  assert.equal(afterArchive.body.items.some((item: any) => item.id === directHotelId), false)
  const archivedList = await request(app).get('/api/admin/properties?archived=true').set(auth(admin.token))
  assert.equal(archivedList.body.items.some((item: any) => item.id === directHotelId), true)
  assert.equal((await request(app).post(`/api/admin/properties/${directHotelId}/restore`).set(auth(admin.token))).status, 200)

  // Hotel detail has team, zones, QR codes, usage, notes and activity; never guest content.
  const spot0 = created.body.spots[0]
  const token0 = await spotToken(spot0.id)
  const form = await request(app).get(`/api/guest/${token0}`)
  const q = form.body.questions.find((item: any) => item.required) ?? form.body.questions[0]
  const submitted = await request(app).post(`/api/guest/${token0}/reviews`).set('x-device-id', 'direct-device').send({ rating: 2, comment: 'Secret guest text', contact: 'secret-guest@example.com', values: { [q.id]: q.type === 'Stars' ? '2' : 'No' } })
  assert.equal(submitted.status, 201)
  const noteAdd = await request(app).post(`/api/admin/properties/${directHotelId}/notes`).set(auth(admin.token)).send({ body: 'Owner asked for a call on Friday.' })
  assert.equal(noteAdd.status, 201)
  const detail = await request(app).get(`/api/admin/properties/${directHotelId}`).set(auth(admin.token))
  assert.equal(detail.status, 200)
  assert.equal(detail.body.team.length, 1)
  assert.equal(detail.body.zones.length, 2)
  assert.equal(detail.body.spots.length, 3)
  assert.ok(detail.body.spots[0].publicToken)
  assert.equal(detail.body.usage.spots, 3)
  assert.ok(detail.body.activity.some((item: any) => item.action === 'Hotel created'))
  assert.equal(detail.body.notes[0].body, 'Owner asked for a call on Friday.')
  const detailText = JSON.stringify(detail.body)
  assert.equal(detailText.includes('Secret guest text'), false)
  assert.equal(detailText.includes('secret-guest@example.com'), false)
  const activity = await request(app).get(`/api/admin/properties/${directHotelId}/activity`).set(auth(admin.token))
  assert.equal(activity.status, 200)
  assert.ok(activity.body.items.some((item: any) => item.action === 'Admin note added'))
  assert.equal((await request(app).delete(`/api/admin/properties/${directHotelId}/notes/${noteAdd.body.note.id}`).set(auth(admin.token))).status, 200)

  // Onboarding tracker.
  const onboarding = await request(app).get('/api/admin/onboarding').set(auth(admin.token))
  assert.equal(onboarding.status, 200)
  const directOnboarding = onboarding.body.items.find((item: any) => item.hotelId === directHotelId)
  assert.equal(directOnboarding.invited, true)
  assert.equal(directOnboarding.zonesAdded, true)
  assert.equal(directOnboarding.qrReady, true)
  assert.equal(directOnboarding.firstReview, true)
  assert.equal(typeof onboarding.body.summary.stuck, 'number')

  // Billing: history, receipt and CSV export.
  const payment = await request(app).post(`/api/admin/properties/${directHotelId}/payments`).set(auth(admin.token)).send({ amountMinor: 120000, method: 'MOMO', reference: 'MOMO-REF-55', periodDays: 30, note: 'Mobile money' })
  assert.equal(payment.status, 201, JSON.stringify(payment.body))
  const duplicate = await request(app).post(`/api/admin/properties/${directHotelId}/payments`).set(auth(admin.token)).send({ amountMinor: 120000, method: 'MOMO', reference: 'MOMO-REF-55', periodDays: 30 })
  assert.equal(duplicate.status, 409)
  const history = await request(app).get('/api/admin/billing/invoices?q=Direct').set(auth(admin.token))
  assert.equal(history.status, 200)
  assert.ok(history.body.items.some((item: any) => item.reference === 'MOMO-REF-55'))
  const receipt = await request(app).get(`/api/admin/invoices/${payment.body.invoice.id}/receipt`).set(auth(admin.token))
  assert.equal(receipt.status, 200)
  assert.equal(receipt.body.receipt.invoiceNumber, payment.body.invoice.number)
  assert.equal(receipt.body.receipt.amountMinor, 120000)
  const exportCsv = await request(app).get('/api/admin/billing/export').set(auth(admin.token))
  assert.equal(exportCsv.status, 200)
  assert.equal(exportCsv.text.includes('MOMO-REF-55'), true)

  // View as hotel: reason required, time-limited, read-only, logged, guest contact hidden.
  assert.equal((await request(app).post(`/api/admin/properties/${directHotelId}/view-as`).set(auth(admin.token)).send({})).status, 400)
  const viewStart = await request(app).post(`/api/admin/properties/${directHotelId}/view-as`).set(auth(admin.token)).send({ reason: 'Checking onboarding issue' })
  assert.equal(viewStart.status, 201, JSON.stringify(viewStart.body))
  const sessionId = viewStart.body.session.id
  assert.ok(viewStart.body.session.expiresAt > Date.now())
  const view = await request(app).get(`/api/admin/view-as/${sessionId}`).set(auth(admin.token))
  assert.equal(view.status, 200)
  assert.equal(view.body.session.readOnly, true)
  assert.equal(view.body.reviews.length, 1)
  assert.equal(JSON.stringify(view.body).includes('secret-guest@example.com'), false)
  assert.equal(JSON.stringify(view.body).includes('"contact"'), false)
  const ended = await request(app).delete(`/api/admin/view-as/${sessionId}`).set(auth(admin.token))
  assert.equal(ended.status, 200)
  const afterEnd = await request(app).get(`/api/admin/view-as/${sessionId}`).set(auth(admin.token))
  assert.equal(afterEnd.status, 403)
  assert.equal(afterEnd.body.error.code, 'VIEW_AS_ENDED')
  const auditAfterView = await request(app).get('/api/admin/audit?q=View%20as').set(auth(admin.token))
  assert.ok(auditAfterView.body.items.some((item: any) => item.action === 'View as hotel started'))

  // Admin team: invite, edit role/permissions, deactivate, view actions.
  const newAdmin = await request(app).post('/api/admin/admins').set(auth(admin.token)).send({ name: 'Support Person', email: 'support-person@example.com', role: 'Support' })
  assert.equal(newAdmin.status, 201, JSON.stringify(newAdmin.body))
  assert.equal(newAdmin.body.admin.role, 'SUPPORT')
  assert.ok(newAdmin.body.temporaryPassword)
  const supportSignIn = await request(app).post('/api/auth/sign-in').send({ email: 'support-person@example.com', password: newAdmin.body.temporaryPassword })
  assert.equal(supportSignIn.status, 200, JSON.stringify(supportSignIn.body))
  const supportToken = supportSignIn.body.token
  assert.equal((await request(app).get('/api/admin/admins').set(auth(supportToken))).status, 403)
  const promote = await request(app).patch(`/api/admin/admins/${newAdmin.body.admin.id}`).set(auth(admin.token)).send({ role: 'Finance', permissions: ['announcements'] })
  assert.equal(promote.status, 200)
  assert.equal(promote.body.admin.role, 'FINANCE')
  assert.deepEqual(promote.body.admin.permissions, ['announcements'])
  assert.equal((await request(app).post('/api/admin/announcements').set(auth(supportToken)).send({ title: 'Hello', body: 'Now allowed', inApp: true })).status, 201)
  const actions = await request(app).get(`/api/admin/admins/${admin.id}/actions`).set(auth(admin.token))
  assert.equal(actions.status, 200)
  assert.ok(actions.body.total >= 1)
  const deactivate = await request(app).post(`/api/admin/admins/${newAdmin.body.admin.id}/deactivate`).set(auth(admin.token))
  assert.equal(deactivate.status, 200)
  const afterDeactivate = await request(app).get('/api/admin/admins').set(auth(admin.token))
  assert.equal(afterDeactivate.body.items.find((item: any) => item.id === newAdmin.body.admin.id).active, false)

  // Access help: find user, reset link, resend verification, one-time password, unlock, revoke sessions.
  const users = await request(app).get('/api/admin/users?q=direct-owner').set(auth(admin.token))
  assert.equal(users.status, 200)
  assert.equal(users.body.items.length, 1)
  const userId = users.body.items[0].id
  assert.equal(JSON.stringify(users.body).includes('passwordHash'), false)
  assert.equal((await request(app).post(`/api/admin/users/${userId}/reset-link`).set(auth(admin.token))).status, 200)
  assert.equal((await request(app).post(`/api/admin/users/${userId}/resend-verification`).set(auth(admin.token))).status, 200)
  const otp = await request(app).post(`/api/admin/users/${userId}/one-time-password`).set(auth(admin.token)).send({ expiresInMinutes: 30 })
  assert.equal(otp.status, 201, JSON.stringify(otp.body))
  const oldLogin = await request(app).post('/api/auth/sign-in').send({ email: 'direct-owner@example.com', password: 'WrongPassword123!' })
  assert.equal(oldLogin.status, 401)
  const otpLogin = await request(app).post('/api/auth/sign-in').send({ email: 'direct-owner@example.com', password: otp.body.temporaryPassword })
  assert.equal(otpLogin.status, 200, JSON.stringify(otpLogin.body))
  assert.equal(otpLogin.body.requiresPasswordChange, true)
  // Expired OTP is rejected.
  const otp2 = await request(app).post(`/api/admin/users/${userId}/one-time-password`).set(auth(admin.token)).send({ expiresInMinutes: 5 })
  assert.equal(otp2.status, 201)
  await prisma.user.update({ where: { id: userId }, data: { otpExpiresAt: new Date(Date.now() - 1000) } })
  const expiredLogin = await request(app).post('/api/auth/sign-in').send({ email: 'direct-owner@example.com', password: otp2.body.temporaryPassword })
  assert.equal(expiredLogin.status, 401)
  assert.equal(expiredLogin.body.error.code, 'OTP_EXPIRED')
  // Revoke sessions blocks the old token.
  const ownerSession = await request(app).post('/api/auth/sign-in').send({ email: owner.email, password: owner.password })
  const ownerToken = ownerSession.body.token
  await new Promise(resolve => setTimeout(resolve, 5))
  const ownerUser = await prisma.user.findFirstOrThrow({ where: { hotelId: owner.hotelId, role: 'OWNER' } })
  assert.equal((await request(app).post(`/api/admin/users/${ownerUser.id}/revoke-sessions`).set(auth(admin.token))).status, 200)
  const revoked = await request(app).get('/api/workspace').set(auth(ownerToken))
  assert.equal(revoked.status, 401)
  assert.equal(revoked.body.error.code, 'SESSION_REVOKED')
  const ownerRelogin = await request(app).post('/api/auth/sign-in').send({ email: owner.email, password: owner.password })
  const ownerToken2 = ownerRelogin.body.token as string
  // Unlock a deactivated user.
  await prisma.user.update({ where: { id: userId }, data: { status: 'DEACTIVATED' } })
  const unlock = await request(app).post(`/api/admin/users/${userId}/unlock`).set(auth(admin.token))
  assert.equal(unlock.status, 200)
  assert.equal(unlock.body.status, 'ACTIVE')

  // Support tickets: inbox, assign, status, notes and history.
  const ticket = await request(app).post('/api/admin/tickets').set(auth(admin.token)).send({ hotelId: owner.hotelId, subject: 'Invoice question', body: 'Can I get a copy of my invoice?', priority: 'HIGH' })
  assert.equal(ticket.status, 201, JSON.stringify(ticket.body))
  const ticketId = ticket.body.ticket.id
  const listTickets = await request(app).get('/api/admin/tickets?status=OPEN').set(auth(admin.token))
  assert.equal(listTickets.status, 200)
  assert.equal(listTickets.body.items.length, 1)
  const updateTicket = await request(app).patch(`/api/admin/tickets/${ticketId}`).set(auth(admin.token)).send({ status: 'PENDING', assigneeId: admin.id })
  assert.equal(updateTicket.status, 200)
  assert.equal(updateTicket.body.ticket.status, 'PENDING')
  assert.equal(updateTicket.body.ticket.assigneeEmail, admin.email)
  const ticketNote = await request(app).post(`/api/admin/tickets/${ticketId}/notes`).set(auth(admin.token)).send({ body: 'Called the owner and sent the invoice.' })
  assert.equal(ticketNote.status, 201)
  const ticketDetail = await request(app).get(`/api/admin/tickets/${ticketId}`).set(auth(admin.token))
  assert.equal(ticketDetail.status, 200)
  assert.ok(ticketDetail.body.events.some((event: any) => event.kind === 'CREATED'))
  assert.ok(ticketDetail.body.events.some((event: any) => event.kind === 'STATUS'))
  assert.ok(ticketDetail.body.events.some((event: any) => event.kind === 'NOTE'))

  // Announcements: in-app and email to a filtered group.
  const announcement = await request(app).post('/api/admin/announcements').set(auth(admin.token)).send({ title: 'Holiday support hours', body: 'Support closes at 3pm on Friday.', audience: 'FILTERED', filter: { plan: 'GROWTH' }, inApp: true, email: true })
  assert.equal(announcement.status, 201, JSON.stringify(announcement.body))
  assert.ok(announcement.body.recipients >= 1)
  assert.ok(announcement.body.notifications >= 1)
  await runJobs(context, { limit: 100 })
  const announcements = await request(app).get('/api/admin/announcements').set(auth(admin.token))
  assert.equal(announcements.status, 200)
  assert.equal(announcements.body.items[0].title, 'Holiday support hours')
  const ownerNotifs = await request(app).get('/api/notifications').set(auth(ownerToken2))
  assert.equal(JSON.stringify(ownerNotifs.body).includes('Holiday support hours'), true)

  // Templates: manage defaults, and new hotels start from them.
  const templateQuestions = [
    { id: 'tpl-1', text: 'How was your stay?', type: 'Stars', required: true, options: [], show: 'Always' },
    { id: 'tpl-2', text: 'What can we improve?', type: 'Short text', required: false, options: [], show: 'Low' },
  ]
  const template = await request(app).post('/api/admin/templates').set(auth(admin.token)).send({ name: 'Revanta Starter', questions: templateQuestions, isDefault: true, position: 0 })
  assert.equal(template.status, 201, JSON.stringify(template.body))
  const templates = await request(app).get('/api/admin/templates').set(auth(admin.token))
  assert.equal(templates.status, 200)
  assert.ok(templates.body.items.some((item: any) => item.name === 'Revanta Starter' && item.isDefault))
  const newTrial = await createTrial(app, { hotel: 'Template Hotel' })
  const newWs = await getWorkspace(app, newTrial.token)
  assert.equal(newWs.forms.hotel.published.questions[0].text, 'How was your stay?')
  const templatePatch = await request(app).patch(`/api/admin/templates/${template.body.template.id}`).set(auth(admin.token)).send({ questions: templateQuestions.slice(0, 1) })
  assert.equal(templatePatch.status, 200)
  assert.equal(templatePatch.body.template.questions.length, 1)
  assert.equal((await request(app).delete(`/api/admin/templates/${template.body.template.id}`).set(auth(admin.token))).status, 200)

  // Abuse control: rate limit per QR code, regenerate token, disable QR, flag spam.
  const spotId = spot0.id as string
  const oldToken = token0
  const limit = await request(app).patch(`/api/admin/abuse/spots/${spotId}`).set(auth(admin.token)).send({ hourlyLimit: 1 })
  assert.equal(limit.status, 200)
  assert.equal(limit.body.spot.hourlyLimit, 1)
  // One review already exists for this spot in the last hour, so a new submit hits the QR limit.
  const limitedSubmit = await request(app).post(`/api/guest/${oldToken}/reviews`).set('x-device-id', 'second-device').send({ rating: 5, comment: 'Too many', values: { [q.id]: q.type === 'Stars' ? '5' : 'Yes' } })
  assert.equal(limitedSubmit.status, 429)
  assert.equal(limitedSubmit.body.error.code, 'SPOT_RATE_LIMIT')
  await request(app).patch(`/api/admin/abuse/spots/${spotId}`).set(auth(admin.token)).send({ hourlyLimit: 50 })
  const regen = await request(app).post(`/api/admin/abuse/spots/${spotId}/regenerate-token`).set(auth(admin.token))
  assert.equal(regen.status, 200)
  assert.notEqual(regen.body.spot.publicToken, oldToken)
  assert.equal((await request(app).get(`/api/guest/${oldToken}`)).status, 404)
  assert.equal((await request(app).get(`/api/guest/${regen.body.spot.publicToken}`)).status, 200)
  const disable = await request(app).patch(`/api/admin/abuse/spots/${spotId}`).set(auth(admin.token)).send({ active: false })
  assert.equal(disable.status, 200)
  assert.equal(disable.body.spot.active, false)
  const closed = await request(app).post(`/api/guest/${regen.body.spot.publicToken}/reviews`).set('x-device-id', 'closed-device').send({ rating: 4, comment: 'Closed' })
  assert.equal(closed.status, 409)
  assert.equal(closed.body.error.code, 'SPOT_CLOSED')
  const abuseList = await request(app).get('/api/admin/abuse/reviews?hotelId=' + directHotelId).set(auth(admin.token))
  assert.equal(abuseList.status, 200)
  const reviewId = abuseList.body.items[0].id
  assert.equal(JSON.stringify(abuseList.body).includes('Secret guest text'), false)
  const flag = await request(app).post(`/api/admin/abuse/reviews/${reviewId}/flag`).set(auth(admin.token)).send({ reason: 'Spam submission' })
  assert.equal(flag.status, 200)
  const flaggedList = await request(app).get('/api/admin/abuse/reviews?flagged=true').set(auth(admin.token))
  assert.equal(flaggedList.body.items.length, 1)
  const otp3 = await request(app).post(`/api/admin/users/${userId}/one-time-password`).set(auth(admin.token)).send({ expiresInMinutes: 30 })
  const login3 = await request(app).post('/api/auth/sign-in').send({ email: 'direct-owner@example.com', password: otp3.body.temporaryPassword })
  assert.equal((await request(app).post('/api/auth/change-password').set(auth(login3.body.token)).send({ newPassword: 'DirectOwnerPass123!' })).status, 200)
  const relog3 = await request(app).post('/api/auth/sign-in').send({ email: 'direct-owner@example.com', password: 'DirectOwnerPass123!' })
  const directWorkspace = await getWorkspace(app, relog3.body.token)
  assert.equal(directWorkspace.reviews.some((review: any) => review.comment === 'Secret guest text'), false)
  assert.equal((await request(app).post(`/api/admin/abuse/reviews/${reviewId}/unflag`).set(auth(admin.token))).status, 200)

  // System health: failed webhook logged, modes and job status reported.
  await request(app).post('/api/webhooks/paystack').set('x-paystack-signature', 'bad-signature').send({ event: 'charge.success', data: { reference: 'X' } })
  const health = await request(app).get('/api/admin/health').set(auth(admin.token))
  assert.equal(health.status, 200, JSON.stringify(health.body))
  assert.equal(health.body.database, true)
  assert.ok(health.body.failedWebhooks.total >= 1)
  assert.equal(health.body.failedWebhooks.items[0].signatureValid, false)
  assert.ok(health.body.modes.auth)

  // Audit log export contains admin actions.
  const audit = await request(app).get('/api/admin/audit?q=Hotel%20created').set(auth(admin.token))
  assert.equal(audit.status, 200)
  assert.ok(audit.body.items.length >= 1)
  const auditCsv = await request(app).get('/api/admin/audit/export').set(auth(admin.token))
  assert.equal(auditCsv.status, 200)
  assert.ok(auditCsv.text.includes('Hotel created'))
})
