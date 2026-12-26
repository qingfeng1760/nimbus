import { createHmac, randomBytes } from 'node:crypto'
import { cookies } from 'next/headers'
import type { NextResponse } from 'next/server'
import { and, eq, ne } from 'drizzle-orm'
import { getDb } from '@/lib/db'
import { sessions, users, type Session, type User } from '@/lib/db/schema'
import { requestIsHttps } from '@/lib/appearance-cookie'

export const SESSION_COOKIE = 'sid'
/** 非敏感客户端提示位：让游客端无需请求 /api/auth/me（避免 401 噪音）；服务端始终以 sid 校验为准。 */
export const AUTH_HINT_COOKIE = 'nimbus_auth'
export const SESSION_DAYS_DEFAULT = 7
export const SESSION_DAYS_REMEMBER = 30

export type AuthContext = { user: User; session: Session; tokenHash: string }
export type PublicUser = {
  id: number
  username: string
  displayName: string
  avatarUrl: string | null
  /** 供 /me 判断是否显示留言管理区块；只是角色名，不含任何凭据。 */
  role: string
}

function sessionSecret(): string {
  const secret = process.env.SESSION_SECRET
  if (!secret || secret.length < 16) throw new Error('SESSION_SECRET must be set (at least 16 characters)')
  return secret
}

/** 会话 token 摘要：HMAC-SHA256(token, SESSION_SECRET)，库里不存明文且即使库泄露也无法离线校验 token（没有服务端密钥则无效）。 */
export function hashSessionToken(token: string): string {
  return createHmac('sha256', sessionSecret()).update(token).digest('hex')
}

export function toPublicUser(user: User): PublicUser {
  return {
    id: user.id,
    username: user.username,
    displayName: user.displayName ?? user.username,
    avatarUrl: user.avatarUrl ?? null,
    role: user.role,
  }
}

function cookieOptions(maxAge: number, secure: boolean) {
  return {
    httpOnly: true,
    secure,
    sameSite: 'lax' as const,
    path: '/',
    maxAge,
  }
}

export function setSessionCookie(
  response: NextResponse,
  token: string,
  ttlSeconds: number,
  request?: Request,
): void {
  const secure = requestIsHttps(request)
  response.cookies.set(SESSION_COOKIE, token, cookieOptions(ttlSeconds, secure))
  // 仅作客户端“已登录过”的提示位，不是鉴权凭据；真正的会话只在 HttpOnly 的 sid 里
  response.cookies.set(AUTH_HINT_COOKIE, '1', { ...cookieOptions(ttlSeconds, secure), httpOnly: false })
}

export function clearSessionCookie(response: NextResponse, request?: Request): void {
  const secure = requestIsHttps(request)
  response.cookies.set(SESSION_COOKIE, '', { ...cookieOptions(0, secure), maxAge: 0 })
  response.cookies.set(AUTH_HINT_COOKIE, '', { ...cookieOptions(0, secure), httpOnly: false, maxAge: 0 })
}

export async function createSession(
  userId: number,
  options: { ttlSeconds: number; ip?: string | null; userAgent?: string | null },
): Promise<{ token: string; expiresAt: Date; ttlSeconds: number }> {
  const token = randomBytes(32).toString('base64url')
  const tokenHash = hashSessionToken(token)
  const now = Date.now()
  const expiresAt = new Date(now + options.ttlSeconds * 1000)
  const db = await getDb()
  await db.insert(sessions).values({
    userId,
    tokenHash,
    ip: options.ip ?? null,
    userAgent: options.userAgent ? options.userAgent.slice(0, 255) : null,
    expiresAt,
  })
  return { token, expiresAt, ttlSeconds: options.ttlSeconds }
}

/** 读取当前请求的会话（Server Component / Route Handler 通用）。 */
export async function getSessionAuth(): Promise<AuthContext | null> {
  const jar = await cookies()
  const raw = jar.get(SESSION_COOKIE)?.value
  if (!raw) return null
  const tokenHash = hashSessionToken(raw)
  const db = await getDb()
  const rows = await db
    .select({ session: sessions, user: users })
    .from(sessions)
    .innerJoin(users, eq(sessions.userId, users.id))
    .where(eq(sessions.tokenHash, tokenHash))
    .limit(1)
  const row = rows[0]
  if (!row) return null
  const { session, user } = row

  if (session.expiresAt.getTime() <= Date.now() || user.status !== 'active' || user.deletedAt) {
    if (user.status !== 'active' || user.deletedAt) {
      await db.delete(sessions).where(eq(sessions.userId, user.id))
    } else {
      await db.delete(sessions).where(eq(sessions.id, session.id))
    }
    return null
  }

  if (Date.now() - session.lastSeenAt.getTime() > 3600_000) {
    const now = new Date()
    await db.update(sessions).set({ lastSeenAt: now }).where(eq(sessions.id, session.id))
    session.lastSeenAt = now
  }
  return { user, session, tokenHash }
}

export async function getCurrentUser(): Promise<User | null> {
  const auth = await getSessionAuth()
  return auth?.user ?? null
}

export async function getTokenHashFromCookie(): Promise<string | null> {
  const jar = await cookies()
  const raw = jar.get(SESSION_COOKIE)?.value
  return raw ? hashSessionToken(raw) : null
}

export async function destroyCurrentSession(): Promise<void> {
  const tokenHash = await getTokenHashFromCookie()
  if (!tokenHash) return
  const db = await getDb()
  await db.delete(sessions).where(eq(sessions.tokenHash, tokenHash))
}

export async function revokeAllSessions(userId: number): Promise<void> {
  const db = await getDb()
  await db.delete(sessions).where(eq(sessions.userId, userId))
}

/** 改密后撤销该用户的其他会话，保留当前会话。 */
export async function revokeOtherSessions(userId: number, keepTokenHash: string): Promise<void> {
  const db = await getDb()
  await db
    .delete(sessions)
    .where(and(eq(sessions.userId, userId), ne(sessions.tokenHash, keepTokenHash)))
}
