# Fork 说明：custom/spike

本仓库（[mikus-loli/3x-ui](https://github.com/mikus-loli/3x-ui)）是
[MHSanaei/3x-ui](https://github.com/MHSanaei/3x-ui) 的下游分支，当前基于上游
**v3.12.0**（见 `internal/config/version`），面向自用部署，不发布通用发行版。

- 许可证：[GPL-3.0](../LICENSE)，上游版权与署名不变。
- 范围：仅前端默认语言与赞助位展示定制；后端、API、协议、数据库结构未改。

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

截至 `d0185e8`，`custom/spike` 比 `upstream/main` 多 3 个提交、4 处改动：

1. **控制台默认简体中文**（`d0185e8`）：`LanguageManager.getLanguage('panel')`
   在没有语言 cookie 时直接写入并返回 `zh-CN`，不再跟随浏览器语言；用户仍可在界面切换。
2. **订阅页语言回退**（`cafadb3`）：订阅页没有独立语言 cookie 时沿用控制面语言；
   浏览器语言不受支持时回退 `zh-CN`（上游为 `en-US`）。
3. **隐藏赞助位**（`cafadb3`）：`sponsorsForSlot()` 对 `dashboard`/`login` 槽位返回空，
   控制台和登录页不展示赞助卡；独立赞助页（`page` 槽位）保留。
4. **分支标记**（`da88dfc`）：新增 `docs/xpanel-custom-branch.md`，说明分支用途与同步策略。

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
- 本分支相对上游没有数据库迁移；若跨上游版本回滚，必须连同备份的数据库一起回滚。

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

同步后至少重新执行前端构建，并确认“默认简体中文”和“隐藏赞助位”两处改动没有被上游覆盖。

## 已知限制

- 没有配置 CI secrets：`.github/workflows/` 保持上游原样，`release.yml` / `docker.yml`
  不会产出本 fork 的二进制或镜像，需要本地构建。
- 本机构建只覆盖当前架构（amd64）；没有交叉编译工具链，不能直接产出 arm64 / armv7
  二进制，需使用 `docker buildx` 或上游 CI。
- 面板内更新与上游安装脚本会覆盖定制，见“部署与回滚”。
- `docs/` 是上游的 Next.js / Fumadocs 文档站，本文件是仓库说明，不会发布到 docs.sanaei.dev。
- 未验证上游全部 CI 场景（PostgreSQL、node-e2e、xray-e2e 等）；本次改动仅涉及前端，
  未新增自动化测试。
- 上游赞助内容的数据仍随代码保留，仅控制台和登录页不渲染。
