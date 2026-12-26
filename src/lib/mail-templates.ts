import type { MailMessage } from './mail'

const FOOTER = '这封信由 nimbus.icu 自动发出，不需要回复。'

export function verificationMail(options: { to: string; username: string; link: string }): MailMessage {
  const { to, username, link } = options
  return {
    to,
    subject: '验证你的 Nimbus 账号',
    text: [
      `${username}，你好：`,
      '',
      '点下面的链接完成邮箱验证，账号会在验证后创建（24 小时内有效）：',
      link,
      '',
      '不是你本人操作的话，忽略这封信即可，不会有账号被创建。',
      '',
      FOOTER,
    ].join('\n'),
    html: [
      `<p>${escapeHtml(username)}，你好：</p>`,
      '<p>点下面的链接完成邮箱验证，账号会在验证后创建（24 小时内有效）：</p>',
      `<p><a href="${escapeHtml(link)}">${escapeHtml(link)}</a></p>`,
      '<p style="color:#666">不是你本人操作的话，忽略这封信即可，不会有账号被创建。</p>',
      `<p style="color:#999;font-size:12px">${FOOTER}</p>`,
    ].join('\n'),
  }
}

export function alreadyRegisteredMail(options: { to: string; username: string; loginUrl: string }): MailMessage {
  const { to, username, loginUrl } = options
  return {
    to,
    subject: '有人用这个邮箱注册了 Nimbus',
    text: [
      '你好：',
      '',
      `这个邮箱已经注册过 Nimbus（用户名 ${username}），所以本次没有创建新账号。`,
      `直接登录：${loginUrl}`,
      '',
      '不是你本人操作的话，忽略这封信即可。',
      '',
      FOOTER,
    ].join('\n'),
    html: [
      '<p>你好：</p>',
      `<p>这个邮箱已经注册过 Nimbus（用户名 <strong>${escapeHtml(username)}</strong>），所以本次没有创建新账号。</p>`,
      `<p><a href="${escapeHtml(loginUrl)}">直接登录</a></p>`,
      '<p style="color:#666">不是你本人操作的话，忽略这封信即可。</p>',
      `<p style="color:#999;font-size:12px">${FOOTER}</p>`,
    ].join('\n'),
  }
}

export function passwordResetMail(options: { to: string; username: string; link: string }): MailMessage {
  const { to, username, link } = options
  return {
    to,
    subject: '重置你的 Nimbus 密码',
    text: [
      `${username}，你好：`,
      '',
      '点下面的链接设置新密码（30 分钟内有效，只能用一次）：',
      link,
      '',
      '点开链接后，你现有的登录会话会被全部退出；不是你本人操作的话，忽略这封信，密码不会改变。',
      '',
      FOOTER,
    ].join('\n'),
    html: [
      `<p>${escapeHtml(username)}，你好：</p>`,
      '<p>点下面的链接设置新密码（30 分钟内有效，只能用一次）：</p>',
      `<p><a href="${escapeHtml(link)}">${escapeHtml(link)}</a></p>`,
      '<p style="color:#666">点开链接后，你现有的登录会话会被全部退出；不是你本人操作的话，忽略这封信，密码不会改变。</p>',
      `<p style="color:#999;font-size:12px">${FOOTER}</p>`,
    ].join('\n'),
  }
}

/** 修改绑定邮箱：发往“新邮箱”，确认后才会生效。 */
export function emailChangeMail(options: {
  to: string
  username: string
  link: string
  currentEmail?: string | null
}): MailMessage {
  const { to, username, link, currentEmail } = options
  const from = currentEmail ? `当前绑定的是 ${currentEmail}` : '当前还没有绑定邮箱'
  return {
    to,
    subject: '确认修改 Nimbus 绑定邮箱',
    text: [
      `${username}，你好：`,
      '',
      `你正在把 Nimbus 账号的绑定邮箱改成这个地址（${from}）。24 小时内点下面的链接确认：`,
      link,
      '',
      '确认后，这个地址会用于找回密码。不是你本人操作的话，忽略这封信即可，邮箱不会改变。',
      '',
      FOOTER,
    ].join('\n'),
    html: [
      `<p>${escapeHtml(username)}，你好：</p>`,
      `<p>你正在把 Nimbus 账号的绑定邮箱改成这个地址（${escapeHtml(from)}）。24 小时内点下面的链接确认：</p>`,
      `<p><a href="${escapeHtml(link)}">${escapeHtml(link)}</a></p>`,
      '<p style="color:#666">确认后，这个地址会用于找回密码。不是你本人操作的话，忽略这封信即可，邮箱不会改变。</p>',
      `<p style="color:#999;font-size:12px">${FOOTER}</p>`,
    ].join('\n'),
  }
}

/** 邮箱改成功后的安全提醒：发往“旧邮箱”，让对方知道这个改动。 */
export function emailChangedNoticeMail(options: {
  to: string
  username: string
  newEmail: string
  siteUrl: string
}): MailMessage {
  const { to, username, newEmail, siteUrl } = options
  return {
    to,
    subject: '你的 Nimbus 账号邮箱已修改',
    text: [
      `${username}，你好：`,
      '',
      `这个邮箱刚刚被从 Nimbus 账号上解绑，改成了 ${newEmail}。`,
      `如果不是你操作的，请尽快在 ${siteUrl}/forgot-password 用原邮箱找回密码，或联系站长。`,
      '',
      FOOTER,
    ].join('\n'),
    html: [
      `<p>${escapeHtml(username)}，你好：</p>`,
      `<p>这个邮箱刚刚被从 Nimbus 账号上解绑，改成了 <strong>${escapeHtml(newEmail)}</strong>。</p>`,
      `<p style="color:#666">如果不是你操作的，请尽快用原邮箱找回密码：<a href="${escapeHtml(siteUrl)}/forgot-password">${escapeHtml(siteUrl)}/forgot-password</a>，或联系站长。</p>`,
      `<p style="color:#999;font-size:12px">${FOOTER}</p>`,
    ].join('\n'),
  }
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}
