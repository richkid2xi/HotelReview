import { ApiError } from '@/data/api'

export function logError(error: unknown, context?: string) {
  if (context) console.error(`[${context}]`, error)
  else console.error(error)
}

export function getFriendlyErrorMessage(error: unknown, context?: string): string {
  if (context) logError(error, context)
  else logError(error)

  if (error instanceof ApiError) {
    if (error.status === 0) return "Couldn't reach the server. Check your connection and try again."
    if (error.status === 401) return "Your session expired. Sign in again."
    if (error.status === 403) return "You don't have permission for this action."
    if (error.status === 404) return "We couldn't find that. It may have been removed."
    if (error.status === 409) return "This conflicts with existing data. Refresh and try again."
    if (error.status === 422) return "Some details are invalid. Check the form and try again."
    if (error.status === 429) return error.message || "Too many requests. Try again in a moment."
    if (error.status === 400) return error.message || "Some details are invalid. Check the form and try again."
    if (error.status >= 500) return "Something went wrong on our side. Try again in a moment."
    return error.message || "Something went wrong. Try again."
  }
  if (error instanceof Error) {
    if (/network|fetch|failed to fetch/i.test(error.message)) return "Couldn't reach the server. Check your connection and try again."
    return "Something went wrong. Try again."
  }
  return "Something went wrong. Try again."
}

// Back-compat alias used across the app.
export const errText = getFriendlyErrorMessage