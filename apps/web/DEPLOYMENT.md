# Keydrop + Media Parser 部署指南

本文对应本仓库的 `integration/media-parser` 分支，以及 Media Parser 的 `integration/keydrop-cards` 分支。部署前先确认两个仓库的自动化测试均通过；不要把测试分支当作已验证的生产版本。

## 部署结构

- Keydrop：部署在 Cloudflare Workers + D1，负责卡密、批次、商品、兑换和管理后台。
- Media Parser：部署在你的 Ubuntu 服务器，继续使用现有 SQLite 用户、API Key、积分和会员有效期。
- 回调：Keydrop 通过 HTTPS 将签名权益事件发送到 `https://york.qd.je/api/integrations/keydrop/reward`。
- 域名：`york.qd.je` 指向 Media Parser；Keydrop 使用独立的 Worker 域名，不要把两个服务配置成同一个 `APP_URL`。

## 一、部署 Keydrop（Cloudflare）

### 1. 环境要求

- Cloudflare 账号，已启用 Workers 和 D1。
- Node.js 24 或 26、pnpm 12。
- 本机已安装 Wrangler，并通过 `pnpm exec wrangler login` 登录。

### 2. 创建 D1 数据库

在 `apps/web` 目录执行：

```sh
pnpm install --frozen-lockfile
pnpm exec wrangler d1 create keydrop
```

记录命令返回的数据库 ID，将 `wrangler.jsonc` 中 `d1_databases[0].database_id` 的占位值替换为真实 ID。不要将其他服务正在使用的 D1 数据库绑定到这里。

### 3. 设置 Worker 配置

修改 `apps/web/wrangler.jsonc`：

- `name`：你的 Worker 名称。
- `vars.APP_URL`：Keydrop 实际 HTTPS Origin，例如 `https://你的-worker.你的账号.workers.dev`，不要带路径或尾部斜线。
- `vars.ADMIN_EMAIL`：你自己的管理员邮箱。
- `d1_databases[0].database_id`：上一步创建的 D1 ID。
- `KEYDROP_TELEMETRY`：如不需要匿名安装统计，设为 `off`。

### 4. 设置独立密钥

分别生成三项密钥：

```sh
openssl rand -hex 32
openssl rand -hex 32
openssl rand -hex 32
```

依次用于：

- `BETTER_AUTH_SECRET`：登录与会话。
- `SETUP_SECRET`：首次初始化。
- `CODE_ENCRYPTION_KEY`：卡密加密。必须安全备份，丢失后无法解密已保存的卡密。

通过交互式命令设置，避免把密钥写入 Git：

```sh
pnpm exec wrangler secret put BETTER_AUTH_SECRET
pnpm exec wrangler secret put SETUP_SECRET
pnpm exec wrangler secret put CODE_ENCRYPTION_KEY
```

再生成一项独立的 32 字节 HMAC 密钥，用于 Media Parser 权益回调：

```sh
openssl rand -hex 32
pnpm exec wrangler secret put EXTERNAL_REWARD_SECRETS
```

向 `EXTERNAL_REWARD_SECRETS` 输入 JSON，值必须与 Media Parser 的 `KEYDROP_EXTERNAL_REWARD_SECRET` 完全一致：

```json
{"MEDIA_PARSER":"这里填写64位十六进制密钥"}
```

不要将 `EXTERNAL_REWARD_SECRETS` 与 `BETTER_AUTH_SECRET`、`SETUP_SECRET` 或 `CODE_ENCRYPTION_KEY` 复用。

### 5. 构建并部署

```sh
pnpm run deploy
```

该命令会准备 Worker 自我绑定、生成 Cloudflare 类型、构建 Worker、执行远端 D1 迁移并部署。确认 Wrangler 输出部署成功后，打开 Keydrop 的 `/setup`，使用 `SETUP_SECRET` 初始化唯一管理员。

### 6. 创建 Media Parser 专用 API Token

在 Keydrop 管理后台创建专用 Token：

- Scope 只选择 `codes:redeem`。
- Product 限制为 Media Parser 使用的目标商品。
- 不授予商品、批次、卡密管理或其他写权限。
- 保存完整 Token；它只在创建时完整显示。

记录以下值，后续配置 Media Parser：

- Keydrop Worker Origin（即 `KEYDROP_API_URL`）。
- API Token（即 `KEYDROP_API_TOKEN`）。
- 商品 UUID（即 `KEYDROP_PRODUCT_ID`）。

## 二、部署 Media Parser（Ubuntu）

项目已有 Docker Compose 部署方式，建议使用独立目录，例如 `/opt/media-parser`，不要覆盖或复用 `/opt/subs-check-pro`。

### 1. 配置环境变量

从 Media Parser 仓库复制 `.env.example` 为 `.env`，至少设置：

```dotenv
API_ONLY=false
KEYDROP_API_URL=https://你的-keydrop-worker域名
KEYDROP_API_TOKEN=你的受限Token
KEYDROP_PRODUCT_ID=Keydrop商品UUID
KEYDROP_IDENTITY_SECRET=独立生成的64位十六进制密钥
KEYDROP_EXTERNAL_REWARD_SECRET=与Keydrop相同的HMAC密钥
```

其中：

- `KEYDROP_IDENTITY_SECRET` 必须单独生成并长期固定，不能与 HMAC 密钥相同。
- `KEYDROP_EXTERNAL_REWARD_SECRET` 必须与 Keydrop `EXTERNAL_REWARD_SECRETS.MEDIA_PARSER` 完全一致。
- `KEYDROP_API_URL` 只填写 Keydrop Worker Origin，不要填写 `york.qd.je`。
- 不要将真实 `.env` 上传到 GitHub。

### 2. 启动 Media Parser

服务器需要 Docker Engine 和 Docker Compose v2：

```sh
bash scripts/deploy-server.sh
docker compose ps
docker compose logs --tail=100 web
curl -fsS http://127.0.0.1:8051/api/health
```

默认监听本机 TCP 8051，数据库和日志分别持久化在项目目录的 `data/` 与 `logs/`。部署前确认 8051 未被其他服务占用。

### 3. 配置域名

在 Cloudflare Tunnel 中为 `york.qd.je` 新增 Public Hostname：

- Hostname：`york.qd.je`
- Service Type：HTTP
- Service URL：`http://127.0.0.1:8051`

保留现有 `scp-store.cheapyun.com` 到 Sub-Store 的路由，不要修改现有 8299 端口或隧道规则。Cloudflare 负责对外 HTTPS，隧道到本机使用 HTTP 即可。

## 三、配置卡密权益

在 Keydrop 为目标商品建立 redemption 批次，并将奖励设置为外部权益：

- Integration ID：`media-parser`
- 奖励类型：`external`
- `repeat`：`add`
- `reclaimOnRevoke`：开启

支持的 payload：

次数卡：

```json
{"kind":"credits","amount":100}
```

会员卡：

```json
{"kind":"membership","days":30}
```

组合卡：

```json
{"kind":"bundle","credits":100,"days":30}
```

## 四、上线前验收

必须使用测试商品、测试卡密和测试账号完成以下检查：

1. Keydrop 初始化、管理员登录和受限 API Token。
2. Media Parser 用户首次兑换时自动创建 Keydrop 影子账号，并持久化 ID 映射。
3. 次数卡、会员卡、组合卡分别兑换，确认 Media Parser 余额/有效期正确变化。
4. 同一用户重复提交同一张卡密，确认只发放一次。
5. 模拟回调超时后使用原卡密重试，确认不会重复发放。
6. 撤销未消费的次数卡，确认余额按快照安全恢复；已消费或存在后续积分变更时应拒绝自动撤销。
7. 撤销会员卡，确认只回收原始权益；人工修改有效期时应拒绝自动覆盖。
8. 无效签名、过期时间戳、未知用户映射和错误幂等 ID 均应被拒绝。
9. 重启容器后确认数据库、身份映射和会话密钥仍存在。

未完成真实双端验收前，不要销售正式卡密。发生回调超时且结果不确定时，不要更换操作 ID 盲目重试，应先在 Keydrop 与 Media Parser 两端核对操作记录。

## 五、当前分支和部署边界

- Keydrop：`integration/media-parser`。
- Media Parser：`integration/keydrop-cards`。
- 两个分支均应先通过 GitHub Actions；生产部署建议在验收通过后再合并到主分支。
- 本指南不会自动修改现有 Sub-Store、8299 端口、Cloudflare Tunnel 既有路由或其他服务器服务。
- 每次更新部署文档或代码后，仓库根目录 `.github/workflows/ci.yml` 会在该分支收到 push 时自动运行；请以 Actions 中对应最新提交的运行结果作为验收依据。
