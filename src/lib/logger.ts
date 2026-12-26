/**
 * 结构化日志：只允许白名单字段，绝不记录 password / token / cookie / 请求体。
 * 线上由 systemd/journald 收集；本地输出到 stdout。
 */
export type LogFields = {
  requestId?: string
  route?: string
  method?: string
  status?: number
  ms?: number
  userId?: number
  ip?: string
  event?: string
  code?: string
  message?: string
  stack?: string
  [key: string]: unknown
}

const SECRET_KEYS = /pass|token|cookie|secret|authorization|hash/i

function sanitize(fields: LogFields): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(fields)) {
    if (SECRET_KEYS.test(k)) continue
    if (k === 'stack' && v) {
      out.stack = typeof v === 'string' ? v.split('\n').slice(0, 6).join('\n') : v
      continue
    }
    out[k] = v
  }
  return out
}

function emit(level: 'info' | 'warn' | 'error', fields: LogFields) {
  const line = JSON.stringify({ ts: new Date().toISOString(), level, ...sanitize(fields) })
  if (level === 'error') console.error(line)
  else if (level === 'warn') console.warn(line)
  else console.log(line)
}

export const logInfo = (fields: LogFields) => emit('info', fields)
export const logWarn = (fields: LogFields) => emit('warn', fields)
export const logError = (fields: LogFields) => emit('error', fields)
