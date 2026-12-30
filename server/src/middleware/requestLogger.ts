import { randomUUID } from 'node:crypto'
import type { RequestHandler } from 'express'
import type { Logger } from '../lib/logger.js'

/** Add a request id and log the outcome. Query strings and bodies are never logged. */
export function createRequestLogger(logger: Logger): RequestHandler {
  return (req, res, next) => {
    const requestId = req.header('x-request-id')?.trim().slice(0, 64) || randomUUID()
    req.requestId = requestId
    res.setHeader('x-request-id', requestId)
    const started = process.hrtime.bigint()
    res.on('finish', () => {
      const durationMs = Number(process.hrtime.bigint() - started) / 1_000_000
      logger.info('Request finished.', { requestId, method: req.method, path: req.path, status: res.statusCode, durationMs: Math.round(durationMs) })
    })
    next()
  }
}
