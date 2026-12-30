import type { ApiError, WorkspaceAvailability } from './contracts.ts'

type Schema<T> = { parse: (value: unknown) => T }
const record = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Expected an object.')
  return value as Record<string, unknown>
}
export const apiErrorSchema: Schema<ApiError> = {
  parse(value) {
    const error = record(record(value).error)
    if (typeof error.code !== 'string' || typeof error.message !== 'string') throw new TypeError('Invalid API error.')
    return { error: { code: error.code, message: error.message } }
  },
}
export const workspaceAvailabilitySchema: Schema<WorkspaceAvailability> = {
  parse(value) {
    if (record(value).status !== 'available') throw new TypeError('Unexpected workspace response.')
    return { status: 'available' }
  },
}
export const emailSchema: Schema<string> = {
  parse(value) {
    if (typeof value !== 'string') throw new TypeError('Enter a valid work email.')
    const email = value.trim().toLowerCase()
    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new TypeError('Enter a valid work email.')
    return email
  },
}
export const identifierSchema: Schema<string> = {
  parse(value) {
    if (typeof value !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(value)) throw new TypeError('Invalid identifier.')
    return value
  },
}
