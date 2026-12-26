# 已知取舍与未验证项

如实记录，方便二次开发时判断哪些是设计选择、哪些只是还没做。

## 环境差异

- **本地/测试用 PGlite**：开发机没有 PostgreSQL 守护进程时，用 PGlite（真实 PG 16 内核的 WASM 单用户实例）跑迁移与测试；生产用 `postgres` 驱动连真实 PG 16。`pnpm db:migrate:prod` 只在生产实际跑过。
- **单实例假设**：限流、会话清理都在进程内做。多 worker 部署时上限按倍数放大，不是分布式限流。

## 安全

- **CSP 的 `script-src` 保留 `'unsafe-inline'`**：Next.js 的静态产物把 RSC hydration 数据写成内联 `<script>`，静态页无法逐请求发 nonce；而 CSP 规范规定一旦出现 hash/nonce，`'unsafe-inline'` 就失效，会把 Next 的内联脚本全部拦掉。其余指令（`default-src 'self'`、`frame-ancestors 'none'`、`object-src 'none'` 等）保持严格。
- **无后台管理面板**：账号运维走 CLI（`pnpm user:reset` / `user:disable` / `user:enable`），没有找回密码流程，登录页提示联系站长。

## 内容

- **作品封面是示例素材**：`assets/showcase/*/cover.svg` 生成的 1200×750 图；换成真实作品截图即可。
- **外链是示例站点**：`content/showcase.ts` 里部分 `targetUrl` 指到仓库内的 `/projects/<slug>/` 演示页。
- **曲目授权**：`public/projects/lumen-player/` 的 3 首音频为 CC0 1.0，出处与许可见该目录 `CREDITS.md`；二次分发请保留该文件。
- **界面不再声称性能分数**：首页首屏显示的是技术栈/部署等可验证事实（每次刷新轮换一条），不写未实测的 Lighthouse 分数。需要数字请自己跑一次 Lighthouse。

## 未做

- 没做多语言（文案集中在 `src/i18n/zh.ts`，结构上可扩展）。
- 没做评论/点赞等社交功能，收藏是唯一需要登录的写操作。
- 没做 CI 之外的自动化部署，发布是「本地打包 + scp + release.sh」。
