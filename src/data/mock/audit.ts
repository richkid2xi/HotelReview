import type { AuditEntry } from '../../../shared/models'

export const auditEntry = (user: string, action: string, item: string, details: string, before?: string, after?: string): AuditEntry => ({
  id: crypto.randomUUID(), time: Date.now(), user, action, item, details, before, after,
})
