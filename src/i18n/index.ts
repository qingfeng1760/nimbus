import { zh, type DictKey } from './zh'

export type { DictKey }

/** 取文案。key 写错会在编译期报错。 */
export function t(key: DictKey): string {
  return zh[key]
}

/** 带 `{name}` 占位符的文案。 */
export function tf(key: DictKey, vars: Record<string, string | number>): string {
  let out: string = zh[key]
  for (const [name, value] of Object.entries(vars)) {
    out = out.split(`{${name}}`).join(String(value))
  }
  return out
}

/** 接口错误 code → 字典 key。未知 code 回退到“网络异常”。 */
export const errorText: Record<string, DictKey> = {
  VALIDATION_ERROR: 'common.error.validation',
  INVALID_CREDENTIALS: 'login.error.invalid',
  INVALID_PASSWORD: 'me.oldPasswordWrong',
  UNAUTHORIZED: 'login.error.unauthorized',
  // 暂无专属文案：先落到通用失败文案，待 zh.ts 补 common.error.forbidden 后替换
  FORBIDDEN: 'common.error.generic',
  USERNAME_TAKEN: 'login.error.taken',
  ACCOUNT_LOCKED: 'login.error.locked',
  RATE_LIMITED: 'login.error.rateLimited',
  REGISTRATION_CLOSED: 'login.error.closed',
  TOKEN_INVALID: 'common.error.tokenInvalid',
  USERNAME_PENDING: 'common.error.usernamePending',
  EMAIL_UNAVAILABLE: 'common.error.emailUnavailable',
  MAIL_NOT_CONFIGURED: 'common.error.mailNotConfigured',
  BAD_ORIGIN: 'common.error.badRequest',
  NOT_FOUND: 'common.error.notFound',
  UNSUPPORTED_MEDIA_TYPE: 'common.error.generic',
  // 暂无专属文案：上游失败按网络异常提示，待 zh.ts 补 common.error.upstream 后替换
  UPSTREAM_ERROR: 'common.error.network',
  INTERNAL: 'common.error.generic',
}

export function errorMessage(code: string | undefined): string {
  const key = code ? errorText[code] : undefined
  return t(key ?? 'common.error.network')
}
