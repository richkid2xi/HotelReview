import type { AuditEntry, BillingState, Forms, Member, Notification, Preferences, Review, Spot, Template, ZoneDef } from '../../shared/models'

export type WorkspaceState = {
  'workspace-id': string
  'last-trial': string
  'light': boolean
  'signed-in': boolean
  'remember-email': { email: string } | null
  'member-id': string
  reviews: Review[]
  spots: Spot[]
  zones: ZoneDef[]
  forms: Forms
  templates: Template[]
  notifications: Notification[]
  members: Member[]
  preferences: Preferences
  billing: BillingState
  'setup-checklist': string[]
  'scan-sample-day': number
  'audit-log': AuditEntry[]
  seen: string[]
  'summary-day': string
}
export type WorkspaceKey = keyof WorkspaceState
