/**
 * Create or update a platform admin account for local development (fake auth mode).
 * Usage: pnpm --dir server admin:create -- --email admin@revanta.example --name "Revanta Admin" --password "LongPassword123!"
 * In Supabase mode, first create the user in Supabase Auth (with MFA enrolled), then run this with the same email
 * and it will link authUserId. Never expose this account to hotel users.
 */
import { env } from '../config/env.js'
import { getPrisma, disconnectPrisma } from '../lib/prisma.js'
import { buildAdapters } from '../adapters/index.js'
import { hashPassword } from '../adapters/auth-fake.js'
import { randomToken } from '../routes/helpers.js'

function arg(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`)
  if (index >= 0) return process.argv[index + 1]
  const prefixed = process.argv.find(item => item.startsWith(`--${name}=`))
  return prefixed ? prefixed.slice(name.length + 3) : undefined
}

async function main() {
  const prisma = getPrisma(env)
  if (!prisma) throw new Error('DATABASE_URL is required to create an admin.')
  const email = (arg('email') ?? process.env.ADMIN_EMAIL ?? '').trim().toLowerCase()
  const name = (arg('name') ?? process.env.ADMIN_NAME ?? 'Revanta Admin').trim()
  const password = arg('password') ?? process.env.ADMIN_PASSWORD ?? ''
  if (!email) throw new Error('Pass --email or set ADMIN_EMAIL.')
  if (env.modes.auth === 'local') {
    if (password.length < 12) throw new Error('Pass --password (12+ characters) or set ADMIN_PASSWORD.')
    let authUser = await prisma.localAuthUser.findUnique({ where: { email } })
    if (authUser) {
      authUser = await prisma.localAuthUser.update({ where: { id: authUser.id }, data: { name, passwordHash: hashPassword(password), isAdmin: true, mfa: true, bannedAt: null } })
    } else {
      authUser = await prisma.localAuthUser.create({ data: { email, name, passwordHash: hashPassword(password), isAdmin: true, mfa: true } })
    }
    const admin = await prisma.platformAdmin.upsert({
      where: { email },
      create: { authUserId: authUser.id, email, name, role: 'ADMIN', mfaEnrolled: true },
      update: { authUserId: authUser.id, name, mfaEnrolled: true, active: true },
    })
    console.log(`Local admin ready: ${admin.email} (${admin.id}). Sign in through the API at POST /api/auth/sign-in.`)
    return
  }
  // Supabase mode: link an existing Supabase Auth user by email or create one with the Admin API.
  const adapters = buildAdapters(env, prisma)
  const hotelUser = await prisma.user.findFirst({ where: { email }, select: { authUserId: true } })
  const existingAdmin = await prisma.platformAdmin.findUnique({ where: { email } })
  let authUserId = existingAdmin?.authUserId ?? hotelUser?.authUserId ?? null
  if (!authUserId) {
    const temp = password.length >= 12 ? password : `${randomToken(14)}Aa1!`
    const created = await adapters.auth.createUser({ email, name, password: temp })
    authUserId = created.authUserId
    console.log('Supabase admin user created. Enrol MFA in Supabase Auth before using admin routes.')
    if (password.length < 12) console.log(`Temporary password: ${temp}`)
  }
  const admin = await prisma.platformAdmin.upsert({
    where: { email },
    create: { authUserId, email, name, role: 'ADMIN', mfaEnrolled: true },
    update: { authUserId, name, active: true, mfaEnrolled: true },
  })
  console.log(`Platform admin linked: ${admin.email} (${admin.id}). MFA (AAL2) is required by the API.`)
}

main().catch(error => { console.error(error instanceof Error ? error.message : error); process.exitCode = 1 }).finally(() => disconnectPrisma())
