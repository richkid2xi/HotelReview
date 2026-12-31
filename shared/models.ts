export const defaultZoneNames = ['Room', 'Restaurant', 'Poolside', 'Lobby', 'Spa', 'General'] as const
export const areas = ['Lobby', 'Restaurant', 'Poolside', 'Spa', 'General'] as const

export type Zone = string
export type ZoneDef = { id: string; name: string }

export const reviewStatuses = ['New', 'Read', 'Resolved'] as const
export type ReviewStatus = typeof reviewStatuses[number]
export const statuses = reviewStatuses
export type Status = ReviewStatus

export const questionTypes = ['Stars', 'Yes / no', 'Single choice', 'Multiple choice', 'Short text'] as const
export type QuestionType = typeof questionTypes[number]
export type QuestionShow = 'Always' | 'Low' | 'High'
export type Question = {
  id: string; text: string; type: QuestionType; required: boolean;
  options: string[]; show: QuestionShow;
}
export type FormBody = { questions: Question[] }
export type FormVersion = { version: number; questions: Question[]; publishedAt: number; publishedBy?: string }
export type StoredForm = { draft: FormBody; published?: FormVersion }
export type Forms = Record<string, StoredForm>
export type Scope = { type: 'hotel' } | { type: 'zone'; id: Zone } | { type: 'spot'; id: string }
export type Template = { id: string; name: string; builtin?: boolean; questions: Question[] }

export type Answer = { prompt: string; value: string }
export type ReviewNote = { id: string; at: number; authorId: string; text: string }
export type Review = {
  id: string | number; ref: string; guest: string; zone: Zone; spotId?: string; rating: number; comment: string;
  contact?: string; day: number; createdAt?: number; time?: string; answers: Answer[];
  status: ReviewStatus; readAt?: number; resolvedAt?: number; resolutionNote?: string; notes: ReviewNote[];
}
export type Spot = { id: string; zone: Zone; name?: string; scans: number; active: boolean; publicToken?: string; scanTimes?: number[] }
export type Code = Spot

export type NotificationKind = 'low-rating' | 'announcement'
export type Notification = {
  id: string; at: number; kind: NotificationKind; title: string; body: string;
  email: boolean; read: boolean; role?: Role; userId?: string; reviewId?: string | number;
}

export const roles = ['Owner', 'Manager', 'Staff'] as const
export type Role = typeof roles[number]
export const memberStages = ['Active', 'Invited', 'Deactivated', 'Archived'] as const
export type MemberStage = typeof memberStages[number]
export const memberStatuses = memberStages
export type MemberStatus = MemberStage
export const permissions = {
  reviews: 'View and act on reviews', spots: 'Manage spots and zones',
  questions: 'Manage questions and templates', analytics: 'View analytics', team: 'Manage staff', billing: 'Manage billing',
} as const
export type Permission = keyof typeof permissions
export type Credential = { salt: string; digest: string }
export type Member = {
  id: string; name: string; email: string; phone?: string; role: Role; zones: Zone[];
  status: MemberStatus; assignee: string; credential?: Credential; firstLogin?: boolean;
  restoreStatus?: 'Active' | 'Deactivated';
  agreement?: { version: string; acceptedAt: number };
  activity?: { at: string; label: string; actor: string }[];
}

export type Preferences = { hotel: string; address: string; contactEmail: string; phone: string; logo: string; lowAlerts: boolean; summary: boolean; name: string; email: string; type?: string; city?: string }
export type Plan = 'Starter' | 'Growth' | 'Pro'
export type Cycle = 'Monthly' | 'Yearly'
export type BillingState = { plan: Plan; method: 'Paystack'; cycle?: Cycle; trialEnds?: number; paidUntil?: number; manualLock?: boolean; custom?: boolean }
export type AuditEntry = { id: string; time: number; user: string; action: string; item: string; details: string; before?: string; after?: string }
export type TrialInput = { member: Member; hotel: string; type: string; city: string; rooms: number; areas: (typeof areas)[number][]; plan: Plan; cycle: Cycle; custom: boolean }
