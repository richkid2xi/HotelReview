import type { ErrorRequestHandler, RequestHandler } from 'express'
import { ZodError } from 'zod'
import { AppError } from '../lib/errors.js'
import type { Logger } from '../lib/logger.js'

export const notFoundHandler: RequestHandler = (_req, res) => {
  res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Route not found.' } })
}

/** Turn errors into the shared envelope: { error: { code, message } }. */
export function createErrorHandler(logger: Logger): ErrorRequestHandler {
  return (error, req, res, next) => {
    if (res.headersSent) { next(error); return }
    if (error instanceof ZodError) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: error.issues[0]?.message ?? 'The request is not valid.' } })
      return
    }
    if (error instanceof AppError) {
      res.status(error.status).json({ error: { code: error.code, message: error.message } })
      return
    }
    const known = error as { status?: number; type?: string }
    if (known?.status === 400 && known?.type === 'entity.parse.failed') {
      res.status(400).json({ error: { code: 'INVALID_JSON', message: 'The request body is not valid JSON.' } })
      return
    }
    if (known?.status === 413 || known?.type === 'entity.too.large') {
      res.status(413).json({ error: { code: 'PAYLOAD_TOO_LARGE', message: 'The request body is too large.' } })
      return
    }
    logger.error('Unhandled request error.', {
      requestId: req.requestId, method: req.method, path: req.path,
      message: error instanceof Error ? error.message : 'unknown',
    })
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Request failed.' } })
  }
}
