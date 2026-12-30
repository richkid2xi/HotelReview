// Minimal frontend-facing types used by API route modules (kept in sync with shared/models.ts).
import type { Question } from './shared-types.js'
export type StoredForm = { draft: { questions: Question[] }; published?: { version: number; questions: Question[]; publishedAt: number; publishedBy?: string } }
export type Forms = Record<string, StoredForm>
export type Template = { id: string; name: string; builtin?: boolean; questions: Question[] }
