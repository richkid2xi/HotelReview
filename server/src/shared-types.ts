// Shared question shapes used by the API. Kept in sync with shared/models.ts.
export type QuestionType = 'Stars' | 'Yes / no' | 'Single choice' | 'Multiple choice' | 'Short text'
export type QuestionShow = 'Always' | 'Low' | 'High'
export type Question = {
  id: string
  text: string
  type: QuestionType
  required: boolean
  options: string[]
  show: QuestionShow
}
