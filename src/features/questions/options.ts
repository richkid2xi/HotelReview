import type { Question } from '../../../shared/models'

export const options = (question: Question) => [...new Set(question.options.map(option => option.trim()).filter(Boolean))]
