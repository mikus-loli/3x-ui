# Fork 说明：custom/spike

本仓库（[mikus-loli/3x-ui](https://github.com/mikus-loli/3x-ui)）是
[MHSanaei/3x-ui](https://github.com/MHSanaei/3x-ui) 的下游分支，当前基于上游
**v3.12.0**（见 `internal/config/version`），面向自用部署，不发布通用发行版。

- 许可证：[GPL-3.0](../LICENSE)，上游版权与署名不变。
- 范围：品牌与主题、登录/客户端/节点/备份/日志等页面与少量后端接口、
  i18n 文案；xray 协议实现与订阅协议未改。数据库新增节点分组与排序两列，
  启动时自动迁移（见下）。

## 分支策略

| 分支 / 引用             | 用途                                              |
| ----------------------- | ------------------------------------------------- |
| `upstream/main`（远程） | 上游只读基线，不提交、不推送                      |
| `main`（本地）          | 跟随上游，只做 fast-forward，不承载定制           |
| `custom/spike`          | 唯一开发分支，所有定制提交都在这里；可推送到 fork |
| `wt/*`（本地 worktree） | 临时并行工作区，不推送                            |

- 已发布历史只 merge、不 rebase；`custom/spike` 不要 force-push。
- 提交信息沿用 Conventional Commits（如 `feat(panel): ...`），一个提交只做一件事。

## 相对上游的改动

截至 `2011b11`，`custom/spike` 相对 `upstream/main`（`af2f243`）为
**34 个提交、125 个文件**（+10172 / −2452）。按主题归纳：

1. **品牌与主题**：默认简体中文（`getLanguage()` 对所有 scope 首次访问一律写入 `zh-CN`，
   不再按浏览器语言/面板语言继承）、隐藏控制台/登录页赞助位；
   xpanel 品牌（登录页、侧栏、图标、manifest）、深/浅色主题、移动端适配。
2. **登录页**：玻璃卡片样式（明/暗/跟随系统），保留错误提示与副标题样式。
3. **客户端页**：≤768px 客户表改三行卡片（可展开、偏好记忆）；每行二维码；
   批量「导出分享链接」；批量附加/分组等操作沿用上游接口。
4. **节点页**：节点分组（`node.group_name`，`POST /panel/api/nodes/groups` 批量设置）、
   手动排序（`node.sort_index`，`POST /panel/api/nodes/:id/move`）。
5. **备份页**：自动备份策略与立即备份/下载/删除；服务端 `internal/web/service/backup.go`。
6. **日志页**：关键字高亮/级别筛选/仅错误/行数选择/匹配计数。
7. **i18n**：14 种语言的 key 与 `en-US` 对齐。
8. **数据库迁移**：`node` 表新增 `group_name`、`sort_index`；启动时 AutoMigrate，
   `group_name` 另有显式补列逻辑（`internal/database/db.go`）。

## 本地构建

前置：Node.js >= 26、npm >= 11（见 `frontend/package.json`），以及 Docker。
后端必须用 Docker 构建：SQLite 驱动需要 CGO + gcc，本机默认没有 gcc。

前端产物写入 `internal/web/dist/`，会被 Go 的 `embed.FS` 打包：

```bash
cd frontend
npm ci --cache /tmp/npm-cache
npm run build
cd ..
```

后端：

```bash
docker run --rm -v "$PWD":/src -w /src -e GOFLAGS=-buildvcs=false \
  golang:1.27-bookworm \
  go build -trimpath -o x-ui.local ./
```

## 本地运行

Xray 内核与 geo 数据需放在 `XUI_BIN_FOLDER`（默认 `./bin`）。可从现有安装的
`/usr/local/x-ui/bin/` 或上游发布包复制 `xray-linux-amd64`、`geosite.dat`、`geoip.dat`。

```bash
mkdir -p .run/db .run/logs
XUI_DB_FOLDER="$PWD/.run/db" \
XUI_LOG_FOLDER="$PWD/.run/logs" \
XUI_BIN_FOLDER="$PWD/bin" \
./x-ui.local run
```

默认面板端口来自数据库设置（初始为 2053）；可在启动前修改：

```bash
XUI_DB_FOLDER="$PWD/.run/db" ./x-ui.local setting -port 2053
```

## 部署与回滚

以下命令以 root 执行。部署只替换二进制，数据目录始终保留在 `/etc/x-ui`：

```bash
systemctl stop x-ui
cp -a /usr/local/x-ui/x-ui /usr/local/x-ui/x-ui.bak
install -m 755 x-ui.local /usr/local/x-ui/x-ui
systemctl start x-ui
```

- 升级前备份：`cp -a /etc/x-ui /etc/x-ui.bak-$(date +%F)`
  （含 `x-ui.db`、证书配置、token 密钥等）。
- 回滚：停服务，恢复旧二进制与对应日期的 `/etc/x-ui` 备份，再启动。
- 本分支 `node` 表新增 `group_name`、`sort_index` 两列，启动时自动迁移（旧行取默认值）；
  回滚到不含这两列的版本无需清理，回滚到上游更早的结构时仍建议连同数据库备份一起回滚。

**不要使用面板内的“更新”按钮，也不要运行上游的 `install.sh` / `update.sh`**：
它们会从上游发布页下载并覆盖 `/usr/local/x-ui/x-ui`，把本分支替换成官方版本。

## 同步上游

本仓库当前把上游配置为 `origin`、fork 配置为 `fork`。若你的克隆中 `origin` 指向 fork，
先添加 `upstream` 远程，再按下面的命令同步：

```bash
git remote add upstream https://github.com/MHSanaei/3x-ui.git
git fetch upstream --tags
git switch custom/spike
git merge upstream/main
# 解决冲突、重新构建并冒烟验证后：
git push fork custom/spike
```

同步后至少重新执行前端构建，并抽查品牌/登录/客户端/节点分组等页面没有被上游覆盖。

## 已知限制

- 未配置发布仓库 secrets：`release.yml` 会构建并打包 `xui-agent`，但镜像仍需本地
  构建推送；`docker.yml` 保持上游行为。
- 本机构建只覆盖当前架构（amd64）；没有交叉编译工具链，不能直接产出 arm64 / armv7
  二进制，需使用 `docker buildx` 或上游 CI。
- 面板内更新与上游安装脚本会覆盖定制，见“部署与回滚”。
- `docs/` 是上游的 Next.js / Fumadocs 文档站，本文件是仓库说明，不会发布到 docs.sanaei.dev。
- 未验证上游全部 CI 场景（PostgreSQL、xray-e2e 等）；本地新增 Go 单测覆盖
  节点分组/排序/备份，前端有 vitest 用例，但只在本机跑过 `go test`、
  `vitest`、`tsc`、`eslint`，未在 CI 复现。
- 上游赞助商数据、接口、组件与 14 语言文案已整体移除，面板与登录页不再出现赞助位。
- 面板已改为 Agent-only 控制面：默认 `XUI_MASTER_ONLY=true`，不启动本地 Xray，
  不能创建本地入站；需要本地面板时显式设为 `false`。
- 每客户端 IP 限制与 Fail2ban 只作用于本地核入站（`XUI_MASTER_ONLY=false` 或
  panel host 上运行的本地入站）；Agent 节点没有来源 IP 数据，不支持该能力。
- Agent 通道暂无端到端自动化（仅 Go 单测），且节点 secret 轮换需要重新 enroll。
- 新增 i18n key 中约 37/80 在非中文语言仍为英文占位（键集合已与 `en-US` 对齐，
  不会回退到英文资源，但非英文用户会看到英文片段）。
- 本地开发时面板默认监听 `*:2053`；对外部署应放在反代/防火墙之后，或改监听地址。
- `docs/` 站点的 API 参考已按当前 `openapi.json` 重新生成（en 目录由
  `pnpm gen:api` 产出，ru/fa/zh 副本为同内容手工同步）；后续端点变动需重跑
  `pnpm gen:api` 并同步其他语言副本，否则 docs CI 构建会因旧路径失败。
