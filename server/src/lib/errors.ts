/** Error with an HTTP status and a stable error code for the API envelope. */
export class AppError extends Error {
  status: number
  code: string
  details?: unknown
  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message)
    this.name = 'AppError'
    this.status = status
    this.code = code
    this.details = details
  }
}

export const badRequest = (message = 'The request is not valid.', code = 'BAD_REQUEST') => new AppError(400, code, message)
export const unauthorized = (message = 'Sign in to continue.', code = 'UNAUTHENTICATED') => new AppError(401, code, message)
export const forbidden = (message = 'You do not have permission to do this.', code = 'FORBIDDEN') => new AppError(403, code, message)
export const notFound = (message = 'Not found.', code = 'NOT_FOUND') => new AppError(404, code, message)
export const conflict = (message: string, code = 'CONFLICT') => new AppError(409, code, message)
export const serviceUnavailable = (message = 'The service is not available right now.', code = 'SERVICE_UNAVAILABLE') => new AppError(503, code, message)
