# Nimbus live 验收脚本

`tests/live/` 是 O11 整理后的可复用 live 脚本：独立 Node ESM（`.mjs`），不经过 TypeScript，不新增依赖，只使用 Node 22 原生 `fetch` 与仓库已有的 `@playwright/test`。

历史一次性验收脚本仍在 `.agent-run/`、`.agent-run/mine/`（以及可能的 `.agent-scratch/`）里，内容没有迁移或删除；它们写在仓库外/本地临时目录，已被 `.gitignore` 忽略。本目录是从中提炼的、可重复运行版本（不再硬编码生产 IP 或浏览器可执行路径）。

> ⚠️ **不要在未确认的情况下对生产执行写操作。**
> `account.mjs` 会写入登录会话、收藏、外观、Tide 笔记、Mint 任务和雾岛留言。除非你 100% 确认目标是隔离的测试库且已获准写入，否则不要对生产使用，也不要设置 `ALLOW_REMOTE=1`。`ALLOW_REMOTE=1` 只是解除本机保护，不是安全阀。

## 文件

| 文件 | 作用 | 是否写数据 | 浏览器 |
| --- | --- | --- | --- |
| `lib.mjs` | `BASE_URL`、请求/Cookie/登录辅助、Playwright context 辅助、check 结果汇总、本机目标判断 | — | 仅按需动态加载 |
| `smoke.mjs` | 公开只读检查：健康检查、页面、8 个子项目、OG、静态资源、音频 Range、天气接口 | 否（不登录） | 否 |
| `account.mjs` | 登录/注册、收藏、外观、Tide、Mint、留言、管理端列表、跨账号隔离 | 是（本地/测试库） | 否 |
| `geo.mjs` | 天气卡片定位流程：安全上下文、定位授权/同意面板、城市名、署名链接 | 通过本站 GET `/api/weather`（无账号数据写入） | 是 |

## 前置条件

- Node.js **22+**（与 `package.json` 的 `engines` 一致）。
- 在仓库根目录执行过 `pnpm install`。
- Nimbus 服务已启动，且 `BASE_URL` 的 origin 与服务端配置的 `SITE_URL` 一致（否则写接口会返回 `403 BAD_ORIGIN`）。本地 e2e/standalone 常用 `http://127.0.0.1:3100`；默认是 `http://127.0.0.1:3000`。
- `geo.mjs` 需要 Playwright Chromium。未安装时先运行 `pnpm exec playwright install chromium`，或用 `PLAYWRIGHT_CHROMIUM_EXECUTABLE` 指向本机已有浏览器；不写死路径。
- `smoke.mjs` / `geo.mjs` 的天气检查依赖服务端出网访问 Open-Meteo 与 BigDataCloud。上游失败会报告失败/未定（见下文），不会伪装成通过。

## 用法

在仓库根目录执行（环境变量写在命令前）：

```bash
# 公开只读冒烟（默认 BASE_URL=http://127.0.0.1:3000）
BASE_URL=http://127.0.0.1:3100 node tests/live/smoke.mjs

# 登录态验收：使用已有测试账号
BASE_URL=http://127.0.0.1:3100 \
  SMOKE_USER=qa_bob SMOKE_PASS='…' \
  node tests/live/account.mjs

# 登录态验收：本地/隔离测试库自行注册新账号（不会删除，结束后打印账号名）
BASE_URL=http://127.0.0.1:3100 ALLOW_REGISTER=1 node tests/live/account.mjs

# 可选：管理员账号覆盖管理端留言列表读取
BASE_URL=http://127.0.0.1:3100 \
  SMOKE_USER=qa_alice SMOKE_PASS='…' \
  node tests/live/account.mjs

# 可选：提供第二账号覆盖跨账号隔离
BASE_URL=http://127.0.0.1:3100 \
  SMOKE_USER=qa_bob SMOKE_PASS='…' \
  SMOKE_USER2=qa_alice SMOKE_PASS2='…' \
  node tests/live/account.mjs

# 定位流程（正式验收带 ALLOW_REAL_BDC=1）
BASE_URL=http://127.0.0.1:3100 ALLOW_REAL_BDC=1 node tests/live/geo.mjs

# package.json 里的快捷入口
BASE_URL=http://127.0.0.1:3100 pnpm test:live
BASE_URL=http://127.0.0.1:3100 SMOKE_USER=qa_bob SMOKE_PASS='…' pnpm test:live:account
```

`pnpm test` 仍是 `vitest run`（仅单元测试），**不包含** `tests/live`，默认不联网；`tests/api*.mjs` 与 e2e 也继续各自独立运行。`tests/live` 不进入默认测试链。

## 环境变量

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `BASE_URL` | `http://127.0.0.1:3000` | 目标 origin，脚本不写死生产地址 |
| `SMOKE_USER` | 无 | 已有账号用户名；不设置时若允许可自行注册 |
| `SMOKE_PASS` | 无 | `SMOKE_USER` 的密码；也可作为自行注册时的密码 |
| `ALLOW_REGISTER` | 无 | `=1` 且未设置 `SMOKE_USER` 时，自行注册一次性账号（仅本地/隔离测试库） |
| `ALLOW_REMOTE` | 无 | `=1` 才允许对非 `localhost/127.0.0.1` 目标写入；**危险，仅用于确认过的测试库** |
| `SMOKE_USER2` / `SMOKE_PASS2` | 无 | 可选的第二账号，用于 Tide/Mint/收藏的跨账号隔离检查 |
| `PLAYWRIGHT_CHROMIUM_EXECUTABLE` | 无 | 交给 Playwright `chromium.launch({ executablePath })`；不写死路径 |
| `ALLOW_REAL_BDC` | 无 | `geo.mjs`：`=1` 时强制要求真实中文城市名（且含“杭州”）；否则反查回退按 `INCONCLUSIVE` 处理 |

脚本不会读取或打印 `.env`、Cookie/sid、密码；不要把这些值写进脚本或提交到仓库。`account.mjs` 输出的账号名/留言 id 仅用于人工清理。

## 各脚本覆盖内容

### `smoke.mjs`（只读）

- `GET /healthz` → 200 且 `status=ok`、`db=ok`
- 首页 `/`、`/works`、`/about`、`/login` → 200
- 8 个作品子项目干净地址 `/projects/<slug>/` → 200；旧 `/projects/<slug>/index.html` → 301 到干净地址
- 每个子项目 `<head>` 含 `og:title`、`twitter:card`、`canonical`（指向规范地址 `/projects/<slug>/`）且 `og:image` 指向 `/og/project-<slug>.png`
- 8 张 `/og/project-*.png` → 200 且为 PNG
- 主要 CSS/JS（Aurora、Atlas、Weather、Mint、Tide 与共用导航脚本）可取
- 3 个 Lumen 音频头部可读（`Content-Type: audio/*`、长度 > 0）
- Lumen 音频 `Range: bytes=0-1023` → 206，`content-range` 匹配 `bytes 0-1023/<总长>`，响应体 1024 字节
- `GET /api/weather?city=杭州` → 200 且 `place.name` 非空

全程不登录、不写数据，不需要浏览器。只读不等于离线：天气接口依赖服务端访问上游。

### `account.mjs`（登录态，会写测试数据）

- 写操作目标限制：仅 `localhost`/`127.0.0.1`（或显式 `ALLOW_REMOTE=1`），否则在登录前直接失败
- 未登录访问 `/api/auth/me`、收藏、外观、Tide、Mint、管理端留言、发留言 → 401
- 登录已有账号，或 `ALLOW_REGISTER=1` 时注册一次性账号；验证 `/api/auth/me`
- 收藏：添加（含重复收藏幂等）、列表、取消、缺席校验；第二账号不可见（可选）
- 外观：GET 当前偏好 → PUT 测试主题/主色 → GET 回读 → 重新登录验证 `theme` 与 `nimbus_accent` Cookie 值、非 HttpOnly、Path=/ → 恢复原偏好
- Tide：创建、列表、更新、回读、删除、删除后不可见；第二账号列表/修改/删除隔离（可选）
- Mint：创建 A/B、默认字段、position 递增、换列到 `doing`、更新标题/备注、列表、删除；第二账号隔离（可选）
- 留言：正常内容发帖（不发送风险词）、返回 201/pending/status 校验；待审不进公开列表/可见进公开列表且 `mine=true`；管理员账号读管理列表（非管理员验证 403 并跳过）；未登录已由上方 401 覆盖
- 退出登录 → 204，清 `sid` 与 `theme`/`nimbus_accent` Cookie，再访问 `/api/auth/me` → 401

不会发送风险词留言（避免遗留待审内容；风控分支由 `tests/api-v2.mjs` 覆盖）。服务端新账号 10 分钟冷却会使新注册账号的正常留言进入待审，脚本把这种情况作为正常分支校验。

限流：登录/注册/留言都有 IP 或账号窗口。留言遇到 429 时脚本会读取 `retryAfter`，在 ≤15 秒时等待并重试一次；否则明确 FAIL 并打印 `retryAfter`。注册每小时仅 3 次/IP，反复自注册失败时请改用已有账号。

### 测试数据与清理

`account.mjs` **不会自动删除账号和留言**。脚本结束（包括因异常退出）时会打印：

- 测试账号名（以及是否本次新建）和用户 id；
- 留言 id（正常内容，未删除）；
- Tide 笔记 id（正常结束时已软删除）、Mint 任务 id（正常结束时已删除），便于确认是否有中途残留。

请由 Lead 在确认后使用管理员后台或 SQL 清理账号/留言。不要在生产自动执行删除。收藏测试通常会恢复原状；如果账号已收藏全部作品，脚本会临时取消并重新添加一件以覆盖删除路径（`createdAt` 可能刷新）。

### `geo.mjs`（Playwright）

- 目标必须是安全上下文：`localhost`/`127.0.0.1` 或 HTTPS（`window.isSecureContext` 断言）
- 新建 context，`grantPermissions(['geolocation'])` + `setGeolocation(30.2741, 120.1551)`（杭州坐标）
- 打开 `/projects/weather-card/`，点击 `#locate-btn`，断言同意面板出现
- 同意面板文案同时包含 `Open-Meteo` 与 `BigDataCloud`
- 点击同意，等待 `#board[data-state=ready]`；网络/上游错误明确 FAIL，并带可重试提示
- 断言 `/api/weather?lat=...` 返回 200，地点显示中文城市名（严格模式要求含“杭州”）
- 卡片可见、温度/天气文案已填充；两个署名链接分别指向 Open-Meteo / BigDataCloud，`target=_blank`，`rel` 同时含 `noopener` 与 `noreferrer`
- 结束时关闭浏览器

**反查失败的处理**：BigDataCloud 反查失败时服务端会让地点回退为「当前位置」。默认脚本把这种情况标为 `INCONCLUSIVE`（不通过也不失败，退出码 2），并提示可重试；设置 `ALLOW_REAL_BDC=1` 后，回退或非中文/非杭州都判 FAIL。正式验收（计划要求真实城市名）请带 `ALLOW_REAL_BDC=1`。

## 结果与退出码

所有脚本最后打印 `结果：通过 X，失败 Y，跳过 Z，未定 N` 和 `退出码`：

- `0`：全部通过（跳过不算失败）
- `1`：有失败（会列出失败项）
- `2`：无失败但有 `INCONCLUSIVE`（目前仅 `geo.mjs` 在未设 `ALLOW_REAL_BDC=1` 且反查回退时出现）

## 备注

- `.agent-run/`、`.agent-scratch/`、`.agent-tmp/`、`.audio-original/` 已加入 `.gitignore`；已有文件未被删除或搬动。本文档所在的新脚本替代了历史脚本的用法参考。
- 历史脚本中的生产 IP、硬编码浏览器路径没有带进本目录；需要复现旧验收时请直接读 `.agent-run/`，并自行确认目标环境。
- 不修改功能代码、音频文件、CREDITS（音频压缩由 Lead 执行）。
