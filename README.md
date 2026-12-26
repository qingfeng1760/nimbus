# Nimbus

淡蓝 + 白的个人作品集站点：访客直接看图墙，点进去就是真实站点；需要时用账号密码登录，登录后可以收藏作品、改密码。构建期静态渲染 + 少量动态页面，面向 2C4G 单机部署。

[![CI](https://github.com/qingfeng1760/nimbus/actions/workflows/ci.yml/badge.svg)](https://github.com/qingfeng1760/nimbus/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

- 线上：<https://nimbus.icu>
- 协议：[MIT](LICENSE)

![首页](docs/screenshots/home-desktop-light.png)

<p align="center"><img src="docs/screenshots/home-mobile-light.png" width="320" alt="移动端首页" /></p>

## 特性

- **8 个子项目**以静态页形式放在 `/projects/<slug>/`，地址干净、无后端依赖；发布作品 = 改一个 TS 文件 + 跑一次图片流水线。
- **构建期静态**：首页、作品、关于、联系、条款、登录外壳预渲染；`/me` 动态读会话；接口走 Route Handlers。
- **主题无闪**：`<head>` 内联脚本在首帧绘制前读 cookie 写 `data-theme`，静态 HTML 与主题无关。
- **账号体系**：Argon2id 密码哈希、服务端只存会话摘要、账号/IP 双维度限流、写接口 Origin 校验。
- **邮箱验证**：注册先落 `pending_signups` 并发验证邮件，点链接才建号（token 只存 sha256、24 小时、一次性）；同一邮箱重复提交只换 token。
- **找回密码**：邮件链接（30 分钟、一次性）设置新密码，成功后吊销全部会话并解除锁定；申请接口响应统一，不暴露邮箱是否注册。
- **图片流水线**：源图 → AVIF/WebP 三档 + 20px LQIP，首图 preload + `fetchpriority=high`，尺寸显式写入避免 CLS。
- **工程约束**：TypeScript 严格模式、CSP/nosniff/Referrer-Policy 等安全头、157 个单元测试、Playwright 关键路径 e2e。

## 技术栈

Next.js 15（App Router）· React 19 · TypeScript · PostgreSQL 16 + Drizzle ORM · Argon2id · Tailwind CSS 3 · Vitest · Playwright

## 快速开始

要求：Node.js ≥ 22，pnpm 9（`packageManager` 已锁定）。

```bash
pnpm install

# 本机没有 PostgreSQL 时用 PGlite（真实 PG 内核的 WASM 单用户实例）
cp .env.example .env.local   # 保留 PGLITE_DIR=.data/pglite、SITE_URL=http://localhost:3000
pnpm db:setup                # 在 PGLITE_DIR 应用 drizzle/*.sql
pnpm db:seed                 # 写入测试账号（仅开发/测试）
pnpm dev                     # http://localhost:3000
```

用真实 PostgreSQL 16 时：

```bash
# .env.local 去掉 PGLITE_DIR，改 DATABASE_URL=postgres://nimbus:devpass@127.0.0.1:5432/nimbus
pnpm db:migrate
pnpm db:seed
pnpm dev
```

`pnpm db:seed` 写入的测试账号：`qa_alice` / `qa_bob` / `qa_locked`，密码均为 `QaPassw0rd!`。生产环境不要 seed。

### 环境变量

| 变量 | 说明 |
| --- | --- |
| `DATABASE_URL` | PostgreSQL 连接串（设置了 `PGLITE_DIR` 时不使用） |
| `PGLITE_DIR` | 仅本地/测试：PGlite 数据目录；生产不要设置 |
| `SESSION_SECRET` | 会话 token 哈希密钥（≥ 32 字节随机，`openssl rand -base64 32`） |
| `SITE_URL` | 站点根地址；用于 Origin/Referer 校验、metadata、OG、Cookie `Secure` 判定 |
| `REGISTRATION_OPEN` | `1` 开放注册 / `0` 急停注册 |
| `TRUST_PROXY` | 部署在 Nginx 后设为 `1`，才信任 `X-Real-IP` / `X-Forwarded-For` |
| `APP_VERSION` | 可选，`/healthz` 返回的 version，默认 `0.1.0` |
| `MAIL_API_KEY` | Resend 的 API key；不配置时开发环境打印信件、生产环境注册接口返回 503 |
| `MAIL_FROM` | 发件人，默认 `Nimbus <no-reply@nimbus.icu>`（域名需在 Resend 验证） |
| `MAIL_REPLY_TO` | 可选，回复地址 |
| `MAIL_CAPTURE_DIR` | 仅测试：把信件写成 JSON 而不外发 |

`.env*` 不入库；`.env.example` 是模板。

## 常用命令

| 命令 | 作用 |
| --- | --- |
| `pnpm dev` / `pnpm build` / `pnpm start` | 开发 / 生产构建（含内容与图片校验、OG 生成）/ 启动 |
| `pnpm lint` / `pnpm typecheck` / `pnpm test` | ESLint / 严格类型检查 / Vitest 单元测试 |
| `pnpm test:e2e` | Playwright 关键路径 e2e（自启 3100 端口服务与独立测试库） |
| `pnpm test:api` | 对运行中的服务跑接口契约测试 |
| `pnpm images` / `pnpm images:check` | 生成 / 校验 480·960·1600 的 AVIF/WebP 与 LQIP manifest |
| `pnpm og:generate` | 生成各页 1200×630 OG 图 |
| `pnpm db:setup` / `db:seed` / `db:reset` | 本机 PGlite 迁移 / seed / 重置 |
| `pnpm db:generate` / `db:migrate` / `db:migrate:prod` | Drizzle 生成迁移 / 本地执行 / 生产执行器 |
| `pnpm user:reset` / `user:disable` / `user:enable` | 重置密码（16 位随机）、禁用、启用账号 |
| `pnpm cleanup` | 清理过期会话与 90 天前审计日志 |

## 目录速览

```
content/showcase.ts            作品唯一真源（8 件，精选 6）
content/image-manifest.json    图片产物 manifest（宽高 / LQIP / 色板 / 源图哈希）
assets/showcase/<slug>/        源图 cover.jpg + 生成用 cover.svg
public/showcase/<slug>/        多档 AVIF/WebP；public/og/ OG 图
public/projects/<slug>/        8 个子项目静态页（含共享返回脚本）
scripts/                       图片、内容校验、OG、seed、迁移、CLI、发布打包
src/app/(site)/                / /works /about /contact /terms /me
src/app/login/                 登录 / 注册（静态外壳 + 客户端表单）
src/app/verify/                邮箱验证落地页（客户端 POST token 后自动登录）
src/app/forgot-password/       申请找回密码（填邮箱）
src/app/reset-password/        用邮件链接设置新密码
src/app/api/                   auth、favorites、me、healthz
src/components/                组件（RSC 为主，交互下沉到叶子客户端组件）
src/lib/                       db、auth、validation、rate-limit、content、metadata、i18n
src/i18n/zh.ts                 全站文案字典；接口只回 code → errorText 映射
tests/unit · api.mjs · e2e/    单元 / 接口契约 / e2e
deploy/                        nginx.conf、systemd（服务 + 清理 timer）、release.sh、rollback.sh
docs/                          部署指南与已知取舍
```

## 架构要点

- **渲染**：静态页构建期生成；`/me` 为 `force-dynamic`；作品内容构建期常量，页面不查库、不走接口。
- **会话**：`sid` 为 32 字节 CSPRNG Base64URL，`HttpOnly; SameSite=Lax`，服务端只存 HMAC-SHA256 摘要；默认 7 天，「记住我」30 天；登录后轮换。
- **密码**：Argon2id（m=19456 KiB, t=2, p=1）；账号不存在时跑等时假哈希；连续失败 5 次开始账号锁定（30s 起指数翻倍，上限 15 分钟）；IP 维度登录 20 次/分。
- **注册与验证**：`POST /api/auth/register` 只写 `pending_signups`（邮箱唯一、用户名不占用）并发信；`POST /api/auth/verify` 校验 token 后建 `users` 行并自动登录；`POST /api/auth/resend-verification` 响应统一，避免邮箱枚举。限流：单 IP 3 次/时、单邮箱 3 次/时。
- **找回密码**：`POST /api/auth/forgot-password` 对存在/不存在邮箱都回 202（发信失败也不外露）；`POST /api/auth/reset-password` 在事务内消费 token、更新密码哈希、清锁定，再吊销该用户全部会话。
- **写接口**：要求 `Content-Type: application/json`，`Origin` 必须等于 `SITE_URL`，否则 403 `BAD_ORIGIN`。
- **错误与文案**：统一 `{error:{code,message,requestId}}`；界面只按 `code` 查文案，不展示接口 `message`。
- **作品页地址**：`/projects/<slug>/`（Next rewrite 到静态 `index.html`），旧 `index.html` 地址 301 到规范地址。
- **安全头**：CSP、nosniff、Referrer-Policy、X-Frame-Options、Permissions-Policy；`poweredByHeader` 关闭。

## 发布作品（无后台）

1. 源图放 `assets/showcase/<slug>/cover.jpg`（1200×750 或更大，≤ 2MB）。
2. 在 `content/showcase.ts` 增加一条对象（slug / 标题 / 摘要 / 外链 / tags ≤ 4 / featured / order / createdAt）。
3. `pnpm images` 生成图片与 manifest，`pnpm content:check` 校验。
4. `pnpm build` 本地验证后提交。

## 测试

```bash
pnpm test        # 单元：validation / rate-limit / password / content / moderation …

# 接口契约（服务需以 TRUST_PROXY=1 运行）
BASE_URL=http://127.0.0.1:3100 node tests/api.mjs

# e2e（首次需 pnpm exec playwright install chromium）
pnpm test:e2e
```

## 部署

见 [docs/DEPLOY.md](docs/DEPLOY.md)：systemd + Nginx + 原子发布（解包 → 迁移 → 切软链 → 重启 → 探活，失败自动回滚）。

## 已知取舍

见 [docs/KNOWN-ISSUES.md](docs/KNOWN-ISSUES.md)。

## License

[MIT](LICENSE) © 2026 qingfeng1760

## Credits

- 8 个子项目静态页是本仓库的作品内容。
- `public/projects/lumen-player/` 的 3 首曲目为 CC0 1.0，出处见该目录的 `CREDITS.md`。
- 未使用第三方图标库或 webfont：图标为自绘 SVG，字体为系统字体栈。