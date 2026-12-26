import type { NextRequest } from 'next/server'
import { z } from 'zod'
import { AppError } from './errors'
import { normalizeGuestbookBody } from './moderation'

/** 保留字：避免与路由/系统身份混淆。 */
export const RESERVED_USERNAMES = new Set([
  'admin', 'root', 'support', 'system', 'nimbus', 'api', 'login', 'register', 'logout',
  'me', 'works', 'about', 'contact', 'terms', 'settings', 'null', 'undefined', 'anonymous',
  'guest', 'moderator', 'webmaster', 'administrator',
])

/** 常见弱口令（字母+数字组合但仍过于常见）。规则本身要求同时含字母与数字。 */
export const WEAK_PASSWORDS = new Set([
  'password1', 'password12', 'password123', 'qwerty123', 'qwerty1234', 'abc12345', 'abcd1234',
  'a1234567', '12345678a', '123456789a', '1234567890a', 'iloveyou1', 'welcome1', 'welcome123',
  'admin1234', 'admin12345', 'letmein1', 'letmein123', 'sunshine1', 'football1', 'monkey123',
  'dragon123', 'baseball1', 'trustno1', 'changeme1', 'test1234', 'test12345', 'nimbus123',
  'qwer1234', 'asdf1234', 'zxcv1234', '123qweasd', '1q2w3e4r', '1qaz2wsx', 'passw0rd',
  'p@ssw0rd', 'qwertyuiop1', '123456abc', 'abc123456', 'a123456789', 'zxcvbnm123',
])

export const USERNAME_RE = /^[A-Za-z0-9_]+$/

export const usernameSchema = z
  .string()
  .trim()
  .min(3, '用户名需 3–20 位')
  .max(20, '用户名需 3–20 位')
  .regex(USERNAME_RE, '仅允许字母、数字与下划线')
  .refine((v) => !RESERVED_USERNAMES.has(v.toLowerCase()), '该用户名为保留字')

export const passwordSchema = z
  .string()
  .min(8, '密码需 8–64 位')
  .max(64, '密码需 8–64 位')
  .refine((v) => /[A-Za-z]/.test(v) && /[0-9]/.test(v), '密码需同时包含字母与数字')
  .refine((v) => !WEAK_PASSWORDS.has(v.toLowerCase()), '密码过于常见，请换一个')

/**
 * 邮箱：统一小写、去首尾空白，禁止空白与控制字符（含 CR/LF，避免邮件头注入）。
 * 不做 RFC 全量校验，够用且明确即可；长度上限按 254。
 */
export const emailSchema = z
  .string()
  .trim()
  .min(5, '请输入有效邮箱')
  .max(254, '邮箱过长')
  .regex(/^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/, '邮箱格式不正确')
  .transform((value) => value.toLowerCase())

export const registerSchema = z
  .object({
    username: usernameSchema,
    email: emailSchema,
    password: passwordSchema,
    confirm: z.string().max(64),
    /** 蜜罐：正常用户不填 */
    website: z.string().max(200).optional(),
    /** 客户端开始填写的时间戳（软信号） */
    startedAt: z.number().optional(),
  })
  .superRefine((data, ctx) => {
    if (data.password !== data.confirm) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['confirm'], message: '两次输入的密码不一致' })
    }
  })

/** 邮件链接里的 token（base64url，43 字符）。 */
const mailTokenSchema = z.string().min(20).max(128).regex(/^[A-Za-z0-9_-]+$/, '链接参数无效')

export const verifyEmailSchema = z.object({ token: mailTokenSchema })

/** 重发验证邮件：只接受邮箱，响应统一，不区分是否存在。 */
export const resendVerificationSchema = z.object({
  email: emailSchema,
})

/** 申请找回密码：只接受邮箱，响应统一，不区分是否存在。 */
export const forgotPasswordSchema = z.object({ email: emailSchema })

/** 用链接里的 token 设置新密码。 */
export const resetPasswordSchema = z
  .object({
    token: mailTokenSchema,
    password: passwordSchema,
    confirm: z.string().max(64),
  })
  .superRefine((data, ctx) => {
    if (data.password !== data.confirm) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['confirm'], message: '两次输入的密码不一致' })
    }
  })

/**
 * 修改绑定邮箱：必须带当前密码（防止会话被盗后直接改走邮箱），新邮箱沿用注册同一套校验。
 * 确认走邮件链接，token 与注册验证同一格式。
 */
export const emailChangeSchema = z.object({
  password: z.string().min(1, '请输入当前密码').max(128),
  email: emailSchema,
})

export const confirmEmailChangeSchema = z.object({ token: mailTokenSchema })

export const loginSchema = z.object({
  username: z.string().trim().min(1).max(64),
  password: z.string().min(1).max(128),
  remember: z.boolean().optional(),
})

export const favoriteSlugSchema = z.string().regex(/^[a-z0-9-]{2,64}$/, 'slug 不合规')

export const favoriteAddSchema = z.object({ slug: favoriteSlugSchema })

export const passwordChangeSchema = z.object({
  oldPassword: z.string().min(1).max(128),
  newPassword: passwordSchema,
})

// ---------- 雾岛留言 ----------

/** 留言正文：先标准化（去控制字符/统一换行/压缩空白），再判 1–500 字符。 */
export const guestbookMessageSchema = z.object({
  body: z
    .string()
    .max(2000, '留言最多 500 字')
    .transform(normalizeGuestbookBody)
    .refine((value) => value.length >= 1, '留言不能为空')
    .refine((value) => value.length <= 500, '留言最多 500 字'),
})

export const guestbookListQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(30),
  beforeId: z.coerce.number().int().positive().optional(),
})

export const GUESTBOOK_STATUSES = ['visible', 'pending', 'hidden'] as const
export const guestbookStatusSchema = z.enum(GUESTBOOK_STATUSES)

export const adminGuestbookQuerySchema = z.object({
  status: z.enum(['all', 'visible', 'pending', 'hidden']).default('all'),
  limit: z.coerce.number().int().min(1).max(50).default(50),
  beforeId: z.coerce.number().int().positive().optional(),
  /** 搜索词：trim 后 1–40 字符；空串忽略；超长/类型不对由 400 + fields 拒绝。 */
  q: z
    .string()
    .trim()
    .max(40, '搜索词最多 40 字符')
    .transform((value) => (value === '' ? undefined : value))
    .optional(),
})

export const adminGuestbookUpdateSchema = z.object({ status: guestbookStatusSchema })

// ---------- Tide 笔记 ----------

const noteTitleSchema = z.string().trim().max(200, '标题最多 200 字')
const noteBodySchema = z.string().max(20000, '正文最多 20000 字')

export const tideNoteCreateSchema = z.object({
  title: noteTitleSchema.default(''),
  body: noteBodySchema.default(''),
})

export const tideNoteUpdateSchema = z
  .object({
    title: noteTitleSchema.optional(),
    body: noteBodySchema.optional(),
  })
  .refine((data) => data.title !== undefined || data.body !== undefined, '至少需要修改 title 或 body')

// ---------- Mint 看板 ----------

export const MINT_STATUSES = ['todo', 'doing', 'done'] as const
export const MINT_PRIORITIES = ['low', 'normal', 'high'] as const
export const mintStatusSchema = z.enum(MINT_STATUSES)
export const mintPrioritySchema = z.enum(MINT_PRIORITIES)
const taskTitleSchema = z.string().trim().min(1, '标题需 1–200 字').max(200, '标题需 1–200 字')
const taskNotesSchema = z.string().max(5000, '备注最多 5000 字')
const taskTagSchema = z.string().trim().max(32, '标签最多 32 字')
const taskPositionSchema = z.number().finite('position 必须是有限数字')

export const mintTaskCreateSchema = z.object({
  title: taskTitleSchema,
  status: mintStatusSchema.default('todo'),
  tag: taskTagSchema.default(''),
  priority: mintPrioritySchema.default('normal'),
  notes: taskNotesSchema.default(''),
  position: taskPositionSchema.optional(),
})

export const mintTaskUpdateSchema = z
  .object({
    title: taskTitleSchema.optional(),
    status: mintStatusSchema.optional(),
    tag: taskTagSchema.optional(),
    priority: mintPrioritySchema.optional(),
    notes: taskNotesSchema.optional(),
    position: taskPositionSchema.optional(),
  })
  .refine(
    (data) =>
      data.title !== undefined ||
      data.status !== undefined ||
      data.tag !== undefined ||
      data.priority !== undefined ||
      data.notes !== undefined ||
      data.position !== undefined,
    '至少需要修改一个字段',
  )

// ---------- 账号外观 ----------

export const APPEARANCE_THEMES = ['system', 'light', 'dark'] as const
export const appearanceThemeSchema = z.enum(APPEARANCE_THEMES)

/** 只接受 #RRGGBB，统一存成大写。 */
export const accentColorSchema = z
  .string()
  .regex(/^#[0-9A-Fa-f]{6}$/, '颜色需为 #RRGGBB')
  .transform((value) => value.toUpperCase())

export const appearanceSchema = z.object({
  theme: appearanceThemeSchema,
  accent: accentColorSchema,
})

// ---------- 天气查询 ----------

export const weatherCoordinateSchema = z.object({
  lat: z.number().min(-90, 'lat 需在 -90..90').max(90, 'lat 需在 -90..90'),
  lon: z.number().min(-180, 'lon 需在 -180..180').max(180, 'lon 需在 -180..180'),
})

export const weatherCityQuerySchema = z.object({
  city: z.string().trim().min(1, 'city 需 1–40 字符').max(40, 'city 需 1–40 字符'),
})

export const weatherQuerySchema = z.union([weatherCoordinateSchema, weatherCityQuerySchema])

export type WeatherQuery = z.infer<typeof weatherQuerySchema>

/** 查询串里的坐标必须是纯数字（`Number('') === 0` 这种坑要挡住）；缺省/非法一律 NaN。 */
function queryNumber(raw: string | null): number {
  if (raw === null) return Number.NaN
  const trimmed = raw.trim()
  if (trimmed === '' || !/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/.test(trimmed)) return Number.NaN
  return Number(trimmed)
}

/**
 * 天气查询参数：出现 lat 或 lon 即走坐标分支（必须成对），否则走城市分支。
 * 坐标是合法数字但超范围 → 400；只有一边 → 400。
 */
export function parseWeatherQuery(searchParams: URLSearchParams): WeatherQuery {
  const rawLat = searchParams.get('lat')
  const rawLon = searchParams.get('lon')
  if (rawLat !== null || rawLon !== null) {
    const parsed = weatherCoordinateSchema.safeParse({ lat: queryNumber(rawLat), lon: queryNumber(rawLon) })
    if (!parsed.success) throw validationError(parsed.error)
    return parsed.data
  }
  const parsed = weatherCityQuerySchema.safeParse({ city: searchParams.get('city') ?? '' })
  if (!parsed.success) throw validationError(parsed.error)
  return parsed.data
}

export function usernameKey(username: string): string {
  return username.trim().toLowerCase()
}

/** 写接口统一要求 Content-Type: application/json。 */
export function assertJsonContentType(request: Request): void {
  const ct = request.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase()
  if (ct !== 'application/json') {
    throw new AppError('UNSUPPORTED_MEDIA_TYPE', 415, 'Content-Type must be application/json')
  }
}

/**
 * 所有 POST/PATCH/DELETE 必须同源（CSRF 双重保护：SameSite=Lax + Origin/Referer 校验）。
 * 浏览器对同源 fetch 的 DELETE 等请求可能省略 Origin，此时用 Referer 的 origin 兜底；
 * 两者都没有或不同源一律拒绝。
 */
export function assertSameOrigin(request: Request): void {
  const siteUrl = process.env.SITE_URL ?? 'http://localhost:3000'
  const allowed = new Set<string>()
  try {
    allowed.add(new URL(siteUrl).origin)
  } catch {
    allowed.add('http://localhost:3000')
  }
  // 域名生效前后可能通过服务器 IP / 备用域名访问；反向代理会透传 Host 与协议，
  // 因此除 SITE_URL 外，也接受与本次请求实际命中地址同源的 Origin（仍拒绝跨站请求）。
  const host = request.headers.get('x-forwarded-host')?.split(',')[0]?.trim() || request.headers.get('host')
  if (host) {
    const forwardedProto = request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim().toLowerCase()
    let protocol = forwardedProto
    if (!protocol) {
      try {
        protocol = new URL(request.url).protocol.replace(':', '')
      } catch {
        protocol = 'http'
      }
    }
    if (protocol === 'http' || protocol === 'https') allowed.add(`${protocol}://${host}`)
  }
  const origin = request.headers.get('origin')
  let source = origin
  if (!source) {
    const referer = request.headers.get('referer')
    if (referer) {
      try {
        source = new URL(referer).origin
      } catch {
        source = null
      }
    }
  }
  if (!source || !allowed.has(source)) {
    throw new AppError('BAD_ORIGIN', 403, 'Cross-origin request rejected')
  }
}

/** zod 失败 → 统一的 400 + `fields`，供前端逐项提示。 */
export function validationError(error: z.ZodError): AppError {
  return new AppError('VALIDATION_ERROR', 400, 'Validation failed', {
    details: {
      fields: error.issues.map((issue) => ({
        path: issue.path.join('.') || '_',
        message: issue.message,
      })),
    },
  })
}

/** 查询串校验：把 URLSearchParams 拍平成普通对象再交给 zod。 */
export function parseSearchParams<T extends z.ZodTypeAny>(searchParams: URLSearchParams, schema: T): z.infer<T> {
  const raw: Record<string, string> = {}
  for (const [key, value] of searchParams) raw[key] = value
  const parsed = schema.safeParse(raw)
  if (!parsed.success) throw validationError(parsed.error)
  return parsed.data
}

export async function parseJsonBody<T extends z.ZodTypeAny>(
  request: NextRequest,
  schema: T,
): Promise<z.infer<T>> {
  assertJsonContentType(request)
  let raw: unknown
  try {
    raw = await request.json()
  } catch {
    throw new AppError('VALIDATION_ERROR', 400, 'Invalid JSON body')
  }
  const parsed = schema.safeParse(raw)
  if (!parsed.success) {
    throw validationError(parsed.error)
  }
  return parsed.data
}
