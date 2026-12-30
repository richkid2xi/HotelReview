import type { ErrorRequestHandler, RequestHandler } from 'express'
import type { PrismaClient } from '@prisma/client'
import { ZodError } from 'zod'
import { AppError } from '../lib/errors.js'
import type { Logger } from '../lib/logger.js'

export const notFoundHandler: RequestHandler = (_req, res) => {
  res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Route not found.' } })
}

/** Turn errors into the shared envelope: { error: { code, message } }. */
export function createErrorHandler(logger: Logger, db?: PrismaClient | null): ErrorRequestHandler {
  const logApiError = (method: string, path: string, status: number, code: string | null, message: string) => {
    if (!db) return
    void db.apiErrorLog.create({ data: { method, path: path.slice(0, 300), status, code, message: message.slice(0, 500) } }).catch(() => undefined)
  }
  return (error, req, res, next) => {
    if (res.headersSent) { next(error); return }
    if (error instanceof ZodError) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: error.issues[0]?.message ?? 'The request is not valid.' } })
      return
    }
    if (error instanceof AppError) {
      if (error.status >= 500) logApiError(req.method, req.path, error.status, error.code, error.message)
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
    const message = error instanceof Error ? error.message : 'unknown'
    logger.error('Unhandled request error.', {
      requestId: req.requestId, method: req.method, path: req.path, message,
    })
    logApiError(req.method, req.path, 500, 'INTERNAL_ERROR', message)
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Request failed.' } })
  }
}
