import type { Credential, Member } from '../../../shared/models'
import { statusOf } from '@/features/team/permissions'

const attempts = new Map<string, { count: number; until: number }>()
const hex = (bytes: Uint8Array) => Array.from(bytes, value => value.toString(16).padStart(2, '0')).join('')
const newCode = () => String(100000 + crypto.getRandomValues(new Uint32Array(1))[0] % 900000)
// Evaluation-only credentials. This adapter is never used in HTTP mode.
async function localCredential(password: string, salt = hex(crypto.getRandomValues(new Uint8Array(16)))): Promise<Credential> {
  const encoder = new TextEncoder()
  const key = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits'])
  const digest = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: encoder.encode(salt), hash: 'SHA-256', iterations: 210000 }, key, 256)
  return { salt, digest: hex(new Uint8Array(digest)) }
}
const matches = async (member: Member, password: string) => Boolean(member.credential && (await localCredential(password, member.credential.salt)).digest === member.credential.digest)
type SignInResult = { member: Member } | { error: string }
async function signIn(members: Member[], email: string, password: string): Promise<SignInResult> {
  const key = email.trim().toLowerCase()
  const now = Date.now()
  const attempt = attempts.get(key)
  const blocked = 'Too many attempts. Try again in 5 minutes.'
  if (attempt?.until && attempt.until > now) return { error: blocked }
  const count = attempt?.until ? 0 : attempt?.count ?? 0
  const member = members.find(m => m.email.toLowerCase() === key)
  if (member && await matches(member, password)) {
    if (statusOf(member) === 'Deactivated' || statusOf(member) === 'Archived') return { error: 'This account is inactive. Contact your workspace owner.' }
    attempts.delete(key)
    return { member }
  }
  attempts.set(key, { count: count + 1, until: count >= 4 ? now + 300_000 : 0 })
  return { error: count >= 4 ? blocked : 'Email or password is incorrect.' }
}
const requestRecovery = (members: Member[], email: string) => ({
  target: members.find(m => m.email.toLowerCase() === email.trim().toLowerCase() && statusOf(m) === 'Active' && m.credential),
  gate: { pin: newCode(), expires: Date.now() + 600_000 },
})
export const mockAuth = {
  signIn, matches, localCredential, newCode, requestRecovery,
  clearAttempts: (email: string) => { attempts.delete(email.toLowerCase()) },
  temporaryPassword() {
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!?-_'
    const bytes = crypto.getRandomValues(new Uint8Array(18))
    return Array.from(bytes, value => alphabet[value % alphabet.length]).join('')
  },
}
