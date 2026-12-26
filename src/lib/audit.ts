import { getDb } from '@/lib/db'
import { auditLogs } from '@/lib/db/schema'
import { logError } from '@/lib/logger'

export type AuditAction =
  | 'register'
  | 'register_pending'
  | 'email_verified'
  | 'password_reset_requested'
  | 'password_reset'
  | 'login_success'
  | 'login_fail'
  | 'password_change'
  | 'email_change_requested'
  | 'email_changed'
  | 'password_reset_cli'
  | 'logout'
  | 'user_disabled'
  | 'user_enabled'
  | 'guestbook_approve'
  | 'guestbook_hide'
  | 'guestbook_delete'

/** 写安全审计；审计失败只记日志，不影响主流程。meta 只放脱敏后的白名单字段。 */
export async function recordAudit(entry: {
  userId?: number | null
  action: AuditAction
  ip?: string | null
  ua?: string | null
  meta?: Record<string, unknown>
}): Promise<void> {
  try {
    const db = await getDb()
    await db.insert(auditLogs).values({
      userId: entry.userId ?? null,
      action: entry.action,
      ip: entry.ip ?? null,
      ua: entry.ua ? entry.ua.slice(0, 255) : null,
      meta: entry.meta ?? {},
    })
  } catch (error) {
    logError({
      event: 'audit_write_failed',
      action: entry.action,
      message: error instanceof Error ? error.message : 'unknown error',
    })
  }
}
