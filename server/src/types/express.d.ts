import type { AuthMember } from '../middleware/auth.js'
import type { AuthAdmin } from '../middleware/admin.js'

declare global {
  namespace Express {
    interface Request {
      member?: AuthMember
      admin?: AuthAdmin
      authUser?: { id: string; mfa: boolean }
      rawBody?: Buffer
      requestId?: string
    }
  }
}

export {}
