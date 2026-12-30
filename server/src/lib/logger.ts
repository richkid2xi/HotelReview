import type { LogLevel } from '../config/env.js'

const order: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 }

export type Logger = {
  debug: (message: string, meta?: Record<string, unknown>) => void
  info: (message: string, meta?: Record<string, unknown>) => void
  warn: (message: string, meta?: Record<string, unknown>) => void
  error: (message: string, meta?: Record<string, unknown>) => void
}

/** Small structured JSON logger. Never pass guest contact details or tokens in meta. */
export function createLogger(level: LogLevel = 'info'): Logger {
  const write = (kind: LogLevel, message: string, meta?: Record<string, unknown>) => {
    if (order[kind] < order[level]) return
    const line = JSON.stringify({ time: new Date().toISOString(), level: kind, message, ...meta })
    if (kind === 'error') console.error(line)
    else if (kind === 'warn') console.warn(line)
    else console.log(line)
  }
  return {
    debug: (message, meta) => write('debug', message, meta),
    info: (message, meta) => write('info', message, meta),
    warn: (message, meta) => write('warn', message, meta),
    error: (message, meta) => write('error', message, meta),
  }
}

export const silentLogger: Logger = {
  debug: () => {}, info: () => {}, warn: () => {}, error: () => {},
}
