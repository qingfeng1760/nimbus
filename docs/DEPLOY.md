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

## 4. systemd

```bash
sudo cp deploy/nimbus.service deploy/nimbus-cleanup.service deploy/nimbus-cleanup.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now nimbus nimbus-cleanup.timer
```

`nimbus-cleanup.timer` 定期清理过期会话与 90 天前审计日志。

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

## 8. 健康检查

```bash
curl -fsS https://<your-domain>/healthz
# {"status":"ok","db":"ok","uptime":123,"version":"1.0.0"}
```

`db` 字段会真实查询数据库，可用于监控。
