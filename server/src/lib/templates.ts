import type { Question, QuestionShow, QuestionType } from '../shared-types.js'

type QuestionSeed = Omit<Question, 'id'>

const q = (text: string, type: QuestionType, extra: Partial<QuestionSeed> = {}): QuestionSeed => ({
  text, type, required: false, options: [], show: 'Always', ...extra,
})

const seeds: { name: string; questions: QuestionSeed[] }[] = [
  { name: 'Room', questions: [
    q('Was your room clean?', 'Yes / no', { required: true }),
    q('Was everything in your room working?', 'Yes / no'),
    q('How comfortable was your bed?', 'Stars'),
    q('Would you recommend us?', 'Yes / no'),
  ] },
  { name: 'Restaurant', questions: [
    q('How was the food?', 'Stars', { required: true }),
    q('Was the service fast?', 'Yes / no'),
    q('What should we improve?', 'Short text'),
  ] },
  { name: 'Bar/Pool', questions: [
    q('How was the pool area?', 'Stars'),
    q('Were towels and chairs ready?', 'Yes / no'),
    q('How was the bar service?', 'Stars'),
  ] },
  { name: 'Lobby', questions: [
    q('How was check-in?', 'Stars', { required: true }),
    q('Did our team welcome you quickly?', 'Yes / no'),
  ] },
  { name: 'Spa', questions: [
    q('How was your treatment?', 'Stars', { required: true }),
    q('Was the spa clean and quiet?', 'Yes / no'),
  ] },
  { name: 'Gym', questions: [
    q('Was the gym clean and ready to use?', 'Yes / no'),
    q('Was any equipment out of order?', 'Yes / no'),
  ] },
  { name: 'Events', questions: [
    q('How was the event?', 'Stars', { required: true }),
    q('Did the room setup meet your needs?', 'Yes / no'),
  ] },
  { name: 'General', questions: [
    q('What could we improve?', 'Short text'),
    q('Would you recommend us?', 'Yes / no'),
  ] },
]

export const questionTypeValues: QuestionType[] = ['Stars', 'Yes / no', 'Single choice', 'Multiple choice', 'Short text']
export const questionShowValues: QuestionShow[] = ['Always', 'Low', 'High']

export function builtinTemplates(): { id: string; name: string; builtin: true; questions: Question[] }[] {
  return seeds.map(seed => ({
    id: `t-${seed.name.toLowerCase().replace(/[^a-z]+/g, '-')}`, name: seed.name, builtin: true as const,
    questions: seed.questions.map((item, index) => ({ ...item, id: `builtin-${seed.name.toLowerCase().replace(/[^a-z]+/g, '-')}-${index + 1}`, options: [...item.options] })),
  }))
}

export function templateByName(name: string): Question[] {
  const found = builtinTemplates().find(template => template.name === name)
  return found ? found.questions : builtinTemplates().at(-1)!.questions
}

export function defaultHotelQuestions(): Question[] {
  return templateByName('General')
}

export function newQuestionId(): string {
  return crypto.randomUUID()
}

export const zoneSpotNames: Record<string, string> = {
  Room: 'Room', Restaurant: 'Main Dining Room', Poolside: 'Pool Deck', Lobby: 'Front Desk', Spa: 'Spa Reception', General: 'Guest Welcome',
}
