import { questionTypes } from '../../../shared/models'
import type { FormBody, Forms, Question, QuestionType, StoredForm, Template } from '../../../shared/models'
export { questionTypes }

const question = (text: string, type: QuestionType, extra: Partial<Question> = {}): Question => ({
  id: crypto.randomUUID(), text, type, required: false, options: [], show: 'Always', ...extra,
})

export const blankQuestion = (): Question => ({ id: crypto.randomUUID(), text: '', type: 'Short text', required: false, options: [], show: 'Always' })

type Seed = { name: string; questions: Omit<Question, 'id'>[] }
const seeds: Seed[] = [
  {
    name: 'Room',
    questions: [
      { text: 'Was your room clean?', type: 'Yes / no', required: true, options: [], show: 'Always' },
      { text: 'Was everything in your room working?', type: 'Yes / no', required: false, options: [], show: 'Always' },
      { text: 'How comfortable was your bed?', type: 'Stars', required: false, options: [], show: 'Always' },
      { text: 'Would you recommend us?', type: 'Yes / no', required: false, options: [], show: 'Always' },
    ],
  },
  {
    name: 'Restaurant',
    questions: [
      { text: 'How was the food?', type: 'Stars', required: true, options: [], show: 'Always' },
      { text: 'Was the service fast?', type: 'Yes / no', required: false, options: [], show: 'Always' },
      { text: 'What should we improve?', type: 'Short text', required: false, options: [], show: 'Always' },
    ],
  },
  {
    name: 'Bar/Pool',
    questions: [
      { text: 'How was the pool area?', type: 'Stars', required: false, options: [], show: 'Always' },
      { text: 'Were towels and chairs ready?', type: 'Yes / no', required: false, options: [], show: 'Always' },
      { text: 'How was the bar service?', type: 'Stars', required: false, options: [], show: 'Always' },
    ],
  },
  {
    name: 'Lobby',
    questions: [
      { text: 'How was check-in?', type: 'Stars', required: true, options: [], show: 'Always' },
      { text: 'Did our team welcome you quickly?', type: 'Yes / no', required: false, options: [], show: 'Always' },
    ],
  },
  {
    name: 'Spa',
    questions: [
      { text: 'How was your treatment?', type: 'Stars', required: true, options: [], show: 'Always' },
      { text: 'Was the spa clean and quiet?', type: 'Yes / no', required: false, options: [], show: 'Always' },
    ],
  },
  {
    name: 'Gym',
    questions: [
      { text: 'Was the gym clean and ready to use?', type: 'Yes / no', required: false, options: [], show: 'Always' },
      { text: 'Was any equipment out of order?', type: 'Yes / no', required: false, options: [], show: 'Always' },
    ],
  },
  {
    name: 'Events',
    questions: [
      { text: 'How was the event?', type: 'Stars', required: true, options: [], show: 'Always' },
      { text: 'Did the room setup meet your needs?', type: 'Yes / no', required: false, options: [], show: 'Always' },
    ],
  },
  {
    name: 'General',
    questions: [
      { text: 'What could we improve?', type: 'Short text', required: false, options: [], show: 'Always' },
      { text: 'Would you recommend us?', type: 'Yes / no', required: false, options: [], show: 'Always' },
    ],
  },
]

export const builtinTemplates = (): Template[] => seeds.map(seed => ({
  id: `t-${seed.name.toLowerCase().replace(/[^a-z]+/g, '-')}`,
  name: seed.name,
  builtin: true,
  questions: seed.questions.map(item => ({ ...item, id: crypto.randomUUID(), options: [...item.options] })),
}))

export const templateByName = (name: string): Question[] => {
  const found = builtinTemplates().find(template => template.name === name)
  return found ? found.questions : builtinTemplates().at(-1)!.questions
}

export const defaultHotelBody = (): FormBody => ({ questions: templateByName('General') })
export const emptyBody = (): FormBody => ({ questions: [] })

export const cloneQuestions = (questions: Question[], _unused?: readonly string[]): Question[] => questions.map(q => ({
  ...q, id: crypto.randomUUID(), options: [...q.options],
}))

export function cleanForms(stored: unknown, fallback: Forms): Forms {
  if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return fallback
  const out: Forms = {}
  for (const [key, value] of Object.entries(stored as Record<string, unknown>)) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) continue
    const form = value as Partial<StoredForm>
    if (!form.draft || !Array.isArray(form.draft.questions)) continue
    const clean = (questions: Question[]) => questions.filter(q => q && typeof q.id === 'string' && typeof q.text === 'string').map(q => ({
      id: q.id, text: q.text, type: q.type ?? 'Short text', required: Boolean(q.required),
      options: Array.isArray(q.options) ? q.options : [], show: q.show ?? 'Always',
    }))
    const published = form.published && Array.isArray(form.published.questions)
      ? { version: Number(form.published.version) || 1, questions: clean(form.published.questions), publishedAt: Number(form.published.publishedAt) || Date.now(), publishedBy: form.published.publishedBy }
      : undefined
    out[key] = { draft: { questions: clean(form.draft.questions) }, published }
  }
  return Object.keys(out).length ? out : fallback
}
