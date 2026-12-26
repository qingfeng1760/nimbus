import { sql } from 'drizzle-orm'
import {
  bigint,
  bigserial,
  char,
  doublePrecision,
  index,
  inet,
  jsonb,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  unique,
  varchar,
} from 'drizzle-orm/pg-core'

/** users：账号与会话/收藏的属主。见 PRD 9.1 / 开发全流程 4.5。 */
export const users = pgTable(
  'users',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    username: varchar('username', { length: 20 }).notNull(),
    usernameLower: varchar('username_lower', { length: 20 }).notNull().unique(),
    passwordHash: varchar('password_hash', { length: 255 }).notNull(),
    displayName: varchar('display_name', { length: 32 }),
    avatarUrl: varchar('avatar_url', { length: 512 }),
    /** 邮箱：注册验证通过后才写入；登录仍只用用户名。统一存小写。 */
    email: varchar('email', { length: 254 }),
    emailVerifiedAt: timestamp('email_verified_at', { withTimezone: true }),
    role: varchar('role', { length: 16 }).notNull().default('member'),
    status: varchar('status', { length: 16 }).notNull().default('active'),
    failedCount: smallint('failed_count').notNull().default(0),
    lockedUntil: timestamp('locked_until', { withTimezone: true }),
    lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
    lastLoginIp: inet('last_login_ip'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => [
    index('users_created_idx').on(t.createdAt.desc()),
    // 允许多个 NULL（历史账号尚未补邮箱），非空值必须唯一
    unique('users_email_unique').on(t.email),
  ],
)

/**
 * pending_signups：邮箱验证通过前只落这张表，不建 users 行。
 * 一个邮箱一行（重发即换 token）；用户名不在此处唯一 —— 同名多人可并存，
 * 谁先验证成功谁拿到，后到的在建号时收到 USERNAME_TAKEN。
 */
export const pendingSignups = pgTable(
  'pending_signups',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    email: varchar('email', { length: 254 }).notNull().unique(),
    username: varchar('username', { length: 20 }).notNull(),
    usernameLower: varchar('username_lower', { length: 20 }).notNull(),
    passwordHash: varchar('password_hash', { length: 255 }).notNull(),
    /** 只存 sha256(token)，明文只在邮件链接里 */
    tokenHash: char('token_hash', { length: 64 }).notNull().unique(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('pending_signups_expiry_idx').on(t.expiresAt),
    index('pending_signups_username_idx').on(t.usernameLower),
    // 24 小时内占住用户名：注册时就告诉重名，不必等到点验证链接才发现
    unique('pending_signups_username_lower_unique').on(t.usernameLower),
  ],
)

/**
 * password_reset_tokens：找回密码的一次性令牌。
 * 只存 sha256(token)；30 分钟有效；用后删；同一用户最多一条（新请求覆盖旧链接）。
 */
export const passwordResetTokens = pgTable(
  'password_reset_tokens',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    userId: bigint('user_id', { mode: 'number' })
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: char('token_hash', { length: 64 }).notNull().unique(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('password_reset_user_idx').on(t.userId),
    index('password_reset_expiry_idx').on(t.expiresAt),
  ],
)

/**
 * email_change_requests：修改绑定邮箱的确认令牌（两步验证，24 小时有效）。
 * 一个用户同时只有一条；只存 sha256(token)，明文只出现在发往新邮箱的链接里。
 */
export const emailChangeRequests = pgTable(
  'email_change_requests',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    userId: bigint('user_id', { mode: 'number' })
      .notNull()
      .unique()
      .references(() => users.id, { onDelete: 'cascade' }),
    newEmail: varchar('new_email', { length: 254 }).notNull(),
    tokenHash: char('token_hash', { length: 64 }).notNull().unique(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('email_change_expiry_idx').on(t.expiresAt),
    index('email_change_new_email_idx').on(t.newEmail),
  ],
)

/**
 * rate_limit_hits：跨进程/重启共享的滑动窗口限流记录（一次请求一行）。
 * 只存规则 key 与时间戳，不含身份信息；清理任务删除 24 小时前的行。
 */
export const rateLimitHits = pgTable(
  'rate_limit_hits',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    key: varchar('key', { length: 160 }).notNull(),
    ts: timestamp('ts', { withTimezone: true }).notNull(),
  },
  (t) => [index('rate_limit_hits_key_ts_idx').on(t.key, t.ts)],
)

/** sessions：只存 sha256(token)，不存明文。 */
export const sessions = pgTable(
  'sessions',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    userId: bigint('user_id', { mode: 'number' })
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: char('token_hash', { length: 64 }).notNull().unique(),
    userAgent: varchar('user_agent', { length: 255 }),
    ip: inet('ip'),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('sessions_user_idx').on(t.userId),
    index('sessions_expiry_idx').on(t.expiresAt),
  ],
)

/** favorites：内容不在库，item_slug 不建外键；主键天然幂等。 */
export const favorites = pgTable(
  'favorites',
  {
    userId: bigint('user_id', { mode: 'number' })
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    itemSlug: varchar('item_slug', { length: 64 }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.itemSlug], name: 'favorites_user_id_item_slug_pk' }),
    index('favorites_user_idx').on(t.userId, t.createdAt.desc()),
  ],
)

/** audit_logs：安全审计，保留 90 天。meta 只放脱敏后的白名单字段。 */
export const auditLogs = pgTable(
  'audit_logs',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    userId: bigint('user_id', { mode: 'number' }),
    action: varchar('action', { length: 32 }).notNull(),
    ip: inet('ip'),
    ua: varchar('ua', { length: 255 }),
    meta: jsonb('meta').$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('audit_created_idx').on(t.createdAt.desc()),
    index('audit_user_idx').on(t.userId, t.createdAt.desc()),
  ],
)

/** user_preferences：账号外观偏好，一个用户至多一行（主键即外键）。见方案 3.9.1。 */
export const userPreferences = pgTable('user_preferences', {
  userId: bigint('user_id', { mode: 'number' })
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  theme: varchar('theme', { length: 16 }).notNull().default('system'),
  accent: varchar('accent', { length: 7 }).notNull().default('#2563EB'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
})

/** guestbook_messages：雾岛留言；status = visible | pending | hidden。见方案 3.1。 */
export const guestbookMessages = pgTable(
  'guestbook_messages',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    userId: bigint('user_id', { mode: 'number' })
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    body: varchar('body', { length: 500 }).notNull(),
    status: varchar('status', { length: 16 }).notNull().default('visible'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('guestbook_status_created_idx').on(t.status, t.createdAt.desc()),
    index('guestbook_user_created_idx').on(t.userId, t.createdAt.desc()),
  ],
)

/** tide_notes：笔记，软删除（deleted_at 非空即视为已删）。见方案 3.8。 */
export const tideNotes = pgTable(
  'tide_notes',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    userId: bigint('user_id', { mode: 'number' })
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    title: varchar('title', { length: 200 }).notNull().default(''),
    body: text('body').notNull().default(''),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => [index('tide_user_updated_idx').on(t.userId, t.updatedAt.desc())],
)

/** mint_tasks：看板任务；position 同列内升序。见方案 3.6。 */
export const mintTasks = pgTable(
  'mint_tasks',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    userId: bigint('user_id', { mode: 'number' })
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    title: varchar('title', { length: 200 }).notNull(),
    notes: text('notes').notNull().default(''),
    status: varchar('status', { length: 16 }).notNull().default('todo'),
    tag: varchar('tag', { length: 32 }).notNull().default(''),
    priority: varchar('priority', { length: 16 }).notNull().default('normal'),
    position: doublePrecision('position').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('mint_user_status_pos_idx').on(t.userId, t.status, t.position),
    index('mint_user_updated_idx').on(t.userId, t.updatedAt.desc()),
  ],
)

export const schema = {
  users,
  pendingSignups,
  passwordResetTokens,
  emailChangeRequests,
  rateLimitHits,
  sessions,
  favorites,
  auditLogs,
  userPreferences,
  guestbookMessages,
  tideNotes,
  mintTasks,
}

export type User = typeof users.$inferSelect
export type Session = typeof sessions.$inferSelect
export type Favorite = typeof favorites.$inferSelect
export type UserPreference = typeof userPreferences.$inferSelect
export type GuestbookMessage = typeof guestbookMessages.$inferSelect
export type TideNote = typeof tideNotes.$inferSelect
export type MintTask = typeof mintTasks.$inferSelect
