# 部署指南

目标形态：单台 Ubuntu 24.04（2C4G 够用）跑 Node 22 + PostgreSQL 16 + Nginx，发布与回滚都是原子操作。

## 1. 服务器准备

```bash
# Node 22、PostgreSQL 16、Nginx，以及一个专用系统用户
sudo useradd --system --home /srv/nimbus --shell /usr/sbin/nologin nimbus
sudo mkdir -p /srv/nimbus/{releases,shared}
sudo chown -R nimbus:nimbus /srv/nimbus
```

PostgreSQL 建库建号（口令自行替换）：

```sql
CREATE ROLE nimbus LOGIN PASSWORD '<db-password>';
CREATE DATABASE nimbus OWNER nimbus;
```

## 2. 环境变量

`/srv/nimbus/.env`，权限 `600`，属主 `nimbus`：

```dotenv
DATABASE_URL=postgres://nimbus:<db-password>@127.0.0.1:5432/nimbus
SESSION_SECRET=<openssl rand -base64 32>
SITE_URL=https://<your-domain>
REGISTRATION_OPEN=1
TRUST_PROXY=1
NODE_ENV=production
APP_VERSION=<git-sha 或版本号>
```

生产不要设置 `PGLITE_DIR`（那是本地/测试用的）。

## 3. Nginx

把 `deploy/nginx.conf` 放到 `/etc/nginx/sites-available/nimbus`，替换其中的域名、证书路径与 `root`；
另建 `/etc/nginx/snippets/proxy-common.conf`：

```nginx
proxy_http_version 1.1;
proxy_set_header Host              $host;
proxy_set_header X-Real-IP         $remote_addr;
proxy_set_header X-Forwarded-For   $proxy_add_x_forwarded_for;
proxy_set_header X-Forwarded-Proto $scheme;
proxy_read_timeout 30s;
```

```bash
sudo ln -s /etc/nginx/sites-available/nimbus /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
```

Node 端口只监听 `127.0.0.1`，不要对外暴露。

`deploy/nginx.conf` 里带了一组扫描器探针拦截规则（`return 444`，覆盖 `/.env`、`wp-*`、`phpmyadmin`、`geoserver`、`terraform.tfstate` 等），并把 `/favicon.ico` 跳到 `/icon.svg`。如果生产把配置拆成 `sites-enabled/nimbus` + `snippets/*.conf` 两部分，要把这组规则放进实际生效的那份，否则等于没加。

## 4. systemd

```bash
sudo cp deploy/nimbus.service deploy/nimbus-cleanup.service deploy/nimbus-cleanup.timer \
        deploy/nimbus-healthcheck.service deploy/nimbus-healthcheck.timer /etc/systemd/system/
sudo install -m 755 deploy/nimbus-healthcheck.sh /srv/nimbus/deploy/
sudo systemctl daemon-reload
sudo systemctl enable --now nimbus nimbus-cleanup.timer nimbus-healthcheck.timer
```

- `nimbus-cleanup.timer` 每 6 小时清理过期会话、过期验证/重置/改邮箱令牌、24 小时前的限流记录与 90 天前审计日志。
- `nimbus-healthcheck.timer` 每 2 分钟探测本机 `/healthz`，失败时用 Resend 发告警邮件（30 分钟内只发一封），状态文件在 `/var/lib/nimbus-healthcheck/`。

## 5. 发布

发布包在**本地或 CI**构建，不要把构建放到小机器上：

```bash
SITE_URL=https://<your-domain> bash scripts/package-release.sh
# 产物：dist/nimbus-release-<ts>.tgz，根目录即 server.js（含 x64 的 argon2 原生模块）

scp dist/nimbus-release-<ts>.tgz deploy/*.sh your-user@<host>:/tmp/
ssh your-user@<host> 'sudo /srv/nimbus/deploy/release.sh /tmp/nimbus-release-<ts>.tgz'
```

`release.sh` 依次做：完整性校验 → 解包到 `/srv/nimbus/releases/<ts>` → 迁移（`scripts/migrate.mjs`）→ 切 `/srv/nimbus/current` 软链 → 重启 → 探活 `/healthz`；探活失败自动回滚到上一版。成功后写入 `.release-ok` 标记。

## 6. 回滚

```bash
sudo /srv/nimbus/deploy/rollback.sh              # 回上一版带 .release-ok 的 release
sudo /srv/nimbus/deploy/rollback.sh <release-dir> # 指定版本
```

迁移只增不删，回滚代码通常不需要回滚数据库。

## 7. 备份

```bash
pg_dump -Fc "$DATABASE_URL" -f /srv/nimbus/shared/backup-$(date +%F).dump
```

建议日备保留 7 天、周备保留 4 周，并定期做一次恢复演练。

恢复演练（在服务器上，验证完就删掉临时库）：

```bash
DUMP=/srv/nimbus/shared/backups/daily/<最新>.dump
sudo -u postgres dropdb --if-exists nimbus_restore_check
sudo -u postgres createdb -O nimbus nimbus_restore_check
# 关键：用应用角色的连接串恢复，否则表属主是 postgres，应用会 permission denied
RESTORE_URL=$(node -e 'const u=new URL(process.env.DATABASE_URL);u.pathname="/nimbus_restore_check";process.stdout.write(u.toString())')
pg_restore --dbname="$RESTORE_URL" --no-owner --no-privileges "$DUMP"
sudo -u postgres psql -d nimbus_restore_check -Atc 'select count(*) from users'
sudo -u postgres dropdb nimbus_restore_check
```

## 8. 健康检查

```bash
curl -fsS https://<your-domain>/healthz
# {"status":"ok","db":"ok","uptime":123,"version":"1.0.0"}
```

`db` 字段会真实查询数据库，可用于监控。

监控分两层，不要只靠一个：

1. **本机自检**（能发现应用/数据库故障）：`nimbus-healthcheck.timer` 每 2 分钟跑一次，失败发邮件。
2. **外部探针**（能发现整机/网络/DNS/证书故障）：仓库里的 `.github/workflows/uptime.yml` 每 15 分钟从 GitHub 访问，
   检查 `/healthz` 的 `status` 与 `db`、首页 200、证书剩余天数 ≥ 14。失败会让 CI 运行标红并通知仓库所有者。
   注意：仓库连续 60 天无提交时 GitHub 会自动暂停定时工作流。

可观测性开关（已在生产开启）：

```sql
ALTER SYSTEM SET log_min_duration_statement = '200ms';   -- 慢查询写 /var/log/postgresql/
ALTER SYSTEM SET shared_preload_libraries = 'pg_stat_statements';
-- 重启后
CREATE EXTENSION IF NOT EXISTS pg_stat_statements;
```

查看最耗时的语句：`select query, calls, mean_exec_time from pg_stat_statements order by mean_exec_time desc limit 10;`
加索引、改查询都要先看这份数据，不要凭印象优化。

## 9. 发信（Resend）

注册验证与找回密码都需要发信；没有发信配置时生产环境注册接口会返回 `MAIL_NOT_CONFIGURED`。

1. 在 Resend 建账号，添加并验证域名（如 `nimbus.icu`），它会给出三条 DNS 记录：
   - SPF：`TXT` `v=spf1 include:amazonses.com ~all`（以控制台实际值为准）
   - DKIM：`TXT` 或 `CNAME`（`resend._domainkey`）
   - DMARC：`TXT` `_dmarc` → `v=DMARC1; p=none;`
2. 在域名服务商（本项目用阿里云）添加这三条记录，等生效（通常 5–30 分钟）。
3. 创建 API key，写进 `/srv/nimbus/.env`（权限 600）：

```dotenv
MAIL_API_KEY=re_xxxxxxxx
MAIL_FROM=Nimbus <no-reply@your-domain>
MAIL_REPLY_TO=you@example.com
```

4. 重启服务：`sudo systemctl restart nimbus`；自测一次注册验证，再用登录页“忘记密码？”测一次找回密码，确认两封都能收到。

注意：新域名冷启动容易被判垃圾邮件，DMARC 先用 `p=none` 跑几天观察，再考虑加严。
