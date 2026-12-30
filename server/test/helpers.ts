import request from 'supertest'
import type { Express } from 'express'
import type { PrismaClient } from '@prisma/client'

export async function truncateAll(prisma: PrismaClient): Promise<void> {
  const tables = await prisma.$queryRaw<{ tablename: string }[]>`SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`
  if (!tables.length) return
  const list = tables.map(row => `"${row.tablename}"`).join(', ')
  await prisma.$executeRawUnsafe(`TRUNCATE TABLE ${list} RESTART IDENTITY CASCADE`)
}

export type Session = { token: string; member: any; hotelId: string; email: string; password: string }

let counter = 0
export function uniqueEmail(prefix: string) {
  counter++
  return `${prefix}-${Date.now()}-${counter}@example.com`
}

export async function createTrial(app: Express, overrides: Record<string, unknown> = {}): Promise<Session> {
  const email = uniqueEmail('owner')
  const password = 'StrongPass123!'
  const response = await request(app).post('/api/auth/trial').send({
    hotel: `Test Hotel ${counter}`, ownerName: 'Test Owner', email, password, phone: '+233240000001', city: 'Accra',
    rooms: 2, areas: ['Lobby', 'Restaurant'], plan: 'Growth', cycle: 'Monthly', policyVersion: 'v1', ...overrides,
  })
  if (response.status !== 201) throw new Error(`Trial failed (${response.status}): ${JSON.stringify(response.body)}`)
  return { token: response.body.token, member: response.body.member, hotelId: response.body.workspace.hotelId, email, password }
}

export const auth = (token: string) => ({ Authorization: `Bearer ${token}` })

export async function getWorkspace(app: Express, token: string) {
  const response = await request(app).get('/api/workspace').set(auth(token))
  if (response.status !== 200) throw new Error(`Workspace failed (${response.status}): ${JSON.stringify(response.body)}`)
  return response.body
}

export async function inviteAndActivate(app: Express, ownerToken: string, input: { name: string; email?: string; role: 'Manager' | 'Staff'; zoneIds: string[] }): Promise<Session> {
  const email = input.email ?? uniqueEmail(input.role.toLowerCase())
  const add = await request(app).post('/api/team').set(auth(ownerToken)).send({ name: input.name, email, role: input.role, zones: input.zoneIds })
  if (add.status !== 201) throw new Error(`Team add failed (${add.status}): ${JSON.stringify(add.body)}`)
  const temp = add.body.temporaryPassword as string
  const signIn = await request(app).post('/api/auth/sign-in').send({ email, password: temp })
  if (signIn.status !== 200) throw new Error(`Invite sign-in failed (${signIn.status}): ${JSON.stringify(signIn.body)}`)
  const changed = await request(app).post('/api/auth/change-password').set(auth(signIn.body.token)).send({ newPassword: 'StrongPass456!' })
  if (changed.status !== 200) throw new Error(`Change password failed (${changed.status}): ${JSON.stringify(changed.body)}`)
  const login = await request(app).post('/api/auth/sign-in').send({ email, password: 'StrongPass456!' })
  if (login.status !== 200) throw new Error(`Activated sign-in failed (${login.status}): ${JSON.stringify(login.body)}`)
  return { token: login.body.token, member: login.body.member, hotelId: login.body.member ? '' : '', email, password: 'StrongPass456!' }
}
