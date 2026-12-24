# Ubuntu 宿主机在线更新

适用于 Ubuntu 24.04 LTS 上使用本仓库 Compose 文件的单机单实例部署，支持 SQLite 或 MySQL + Redis。**系统主在「系统 → 版本与更新」点击「检查新版本 → 安装更新」，确认后才会安装。** 服务器自动选择 amd64 或 arm64 版本，核验官方发布包，替换应用并复查健康状态。无需在服务器编译代码或逐次填写批准文件。

如果后台能查到新版本，却显示「未启用」，说明应用尚未连接宿主机的更新服务。发布新版本不会自动给现有应用增加主机权限。请先完成下面的一次性接入。已配置逐版本人工批准的部署可继续使用[原审核流程](#逐版本人工批准)。

## 接入官方更新服务

请准备 systemd、系统级 Node.js 24.13+、本地 Docker Engine、Docker Compose 2.24.4+、`curl` 和 `acl`。需要访问 `api.github.com`、`github.com` 和 `release-assets.githubusercontent.com`。主机使用默认 Docker UID 映射，应用容器以 UID 1000 运行。请确认 UID 1000 只分配给可信用户。主机需要留出下载和保留新旧镜像的空间。

原部署目录应由管理员控制，位于 `/opt`、`/srv`、`/var` 或 `/www` 下，目录名使用英文字母、数字、点、下划线、连字符。使用可信账号管理配置和父目录的写入权限。不要将 Docker 套接字挂载给应用。rootless Docker、用户命名空间、多副本或其他定制编排请继续采用原部署方式。

从 [GitHub 正式版](https://github.com/xiaoer0215/RelayScope/releases/latest) 获取接入包。示例将它解压到单独目录。请先核对发布页显示的 SHA-256，检查脚本，再用管理员权限执行。

```sh
sudo apt-get install -y acl curl
bundle=$(mktemp -d)
base=https://github.com/xiaoer0215/RelayScope/releases/latest/download
(
  set -eu
  cd "$bundle"
  curl -fLsS --proto '=https' --proto-redir '=https' "$base/relayscope-ubuntu-updater.tar.gz" -o relayscope-ubuntu-updater.tar.gz
  curl -fLsS --proto '=https' --proto-redir '=https' "$base/SHA256SUMS" -o SHA256SUMS
  grep -E '^[a-f0-9]{64}  relayscope-ubuntu-updater\.tar\.gz$' SHA256SUMS | sha256sum -c -
  tar -xzf relayscope-ubuntu-updater.tar.gz
)
```

### 已有站点，包括 v0.0.4

先备份数据库、安装状态、`.env` 和 `.secrets/`，在原部署目录确认仅有一个健康的应用容器，且 `IMAGE_TAG` 仍指向它的镜像。接入会短暂重启应用，先安排维护时间。以下命令与下载步骤在同一终端执行。

```sh
cd /opt/relayscope
sudo docker compose ps app
sudo node "$bundle/scripts/install-ubuntu-updater.mjs"
```

脚本保留现有应用版本、数据库、端口、卷和密钥。它将原配置备份为 `.env.before-updater-时间戳`，只修改 `IMAGE_TAG=managed` 和 `COMPOSE_FILE`，并将受限套接字挂载到 `app`。脚本从容器内复查连接后才报告成功。刷新管理后台即可安装新版本，不要提前将接入包解压覆盖现有项目。

### 新站

在新的空目录只执行下面两条安装命令中的一条。脚本会初始化配置和密钥，下载官方镜像并启用在线更新。MySQL 方案还需要能够拉取 MySQL 和 Redis 的官方镜像。

```sh
sudo install -d -m 0755 /opt/relayscope
sudo cp -R "$bundle"/{compose.yaml,compose.sqlite.yaml,deploy,scripts} /opt/relayscope/
cd /opt/relayscope
sudo node scripts/install-ubuntu-updater.mjs --database sqlite
# 或使用 MySQL + Redis
# sudo node scripts/install-ubuntu-updater.mjs --database mysql
```

通过 SSH 转发本机端口并访问 [首次初始化](http://127.0.0.1:18878/setup)，然后按[部署指南](deployment.md)设置 HTTPS 反向代理。若新站安装因网络或服务错误中断，排除问题后重新执行同一条安装命令。已有站点请勿指定 `--database`。

### 更新和恢复

更新程序运行在宿主机的专用系统账号下。它仅通过 Unix 套接字接收版本和提交号，独立核对最新正式 Release、标签、提交、源码树、包长度和 SHA-256，再检查镜像架构及版本。只更新 `app`，安装成功后将 `relayscope:managed` 指向已通过检查的镜像。下载或校验失败会保留当前服务，切换异常时会尝试恢复旧镜像。**回退镜像不能撤销数据库迁移**，升级前请核对发布说明并备份。

```sh
sudo systemctl status relayscope-update
sudo journalctl -u relayscope-update -n 60
sudo curl --unix-socket /run/relayscope-update/update.sock http://localhost/status
sudo docker compose ps app
```

托管模式下，手动重启使用 `sudo docker compose up -d --no-deps --no-build --pull never --wait app`，避免用旧源码覆盖托管镜像。Docker 组权限接近主机管理员，只有独立更新服务使用该组。应用不能访问 Docker 套接字，更新服务不接受网页提供的下载地址、文件名或命令。接入脚本在 `/usr/local/lib/relayscope-update` 保存执行器副本，后续应用更新不会自动改写宿主机程序。

## 逐版本人工批准

以下为原有的可选严格审批流程。已使用上方接入脚本的部署不需要重复执行。手动安装原始服务单元时默认采用该模式，每次仅允许主机管理员核准的完整提交号，并在主机上构建镜像。

### 接入条件

- Ubuntu 24.04 LTS，systemd，Node.js 24.13 或更高版本的 24.x，Git 2.38+，`acl` 工具，Docker Engine、BuildKit 和 Docker Compose 2.24.4 或更高版本的插件。确认 `docker compose up --help` 支持 `--wait`、`--wait-timeout` 和 `--pull never`。
- 执行器需要访问 `api.github.com` 和 `github.com`。仓库 [xiaoer0215/RelayScope](https://github.com/xiaoer0215/RelayScope) 必须公开。Docker 构建需要访问 Dockerfile 和锁文件使用的镜像源、软件源。预留新旧两份镜像及构建缓存所需空间。
- 使用本地 Docker 守护进程，保留默认 UID 映射，应用进程使用 UID 1000。宿主机应将 UID 1000 留给受信任的账号。若采用 rootless Docker、用户命名空间重映射、集群编排或多副本部署，请沿用原部署流程。
- 宿主机固定使用原部署目录及其 `.env`、`compose.yaml`、`deploy/compose.update.yaml`。部署时使用的数据库类型 `DB_CLIENT`、Redis 地址、项目名、端口、卷名和来源设置应写在这些文件中。执行器不会继承交互式终端的变量。SQLite 一键部署还需保留 `compose.sqlite.yaml`，并在 `.env` 中设置 `DB_CLIENT=sqlite`，将 `REDIS_URL` 留空。没有配置 `DB_CLIENT` 的旧部署沿用 MySQL。更新器启动时读取数据库类型，修改部署配置后需重启更新服务。执行器通过 `--no-deps` 只替换原应用，不启动 MySQL 或 Redis。启用前核实能在同一项目中找到唯一且健康的应用容器，并检查数据库备份、恢复演练和新旧版本对数据库结构的兼容性。

### 首次接入

以下示例假定可信部署目录为 `/opt/relayscope`，Node.js 位于 `/usr/bin/node`。如有差异，安装前调整服务单元中的 `WorkingDirectory` 和 `ExecStart`。执行器、部署目录、Compose 文件和配置应由宿主机管理员控制。部署账号需要读取部署文件和 `.env` 并能遍历密钥目录。避免将密钥设为全局可读。

```sh
cd /opt/relayscope
sudo apt-get install acl git
sudo useradd --system --user-group --home-dir /var/lib/relayscope-update --shell /usr/sbin/nologin relayscope-update
sudo install -d -o root -g relayscope-update -m 0750 /etc/relayscope-update
echo 'd /run/relayscope-update 0711 relayscope-update relayscope-update -' | sudo tee /etc/tmpfiles.d/relayscope-update.conf
sudo systemd-tmpfiles --create /etc/tmpfiles.d/relayscope-update.conf
sudo setfacl -m u:relayscope-update:r-- .env
sudo setfacl -m u:relayscope-update:--x .secrets
sudo install -o root -g root -m 0644 deploy/relayscope-update.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now relayscope-update.service
sudo systemctl status relayscope-update.service
sudo getfacl /run/relayscope-update/update.sock
sudo curl --unix-socket /run/relayscope-update/update.sock http://localhost/status
```

服务单元为专用账号增加 `docker` 附属组。该组拥有近似主机 root 的控制权，请将执行器视为高权限程序。不要将 Docker 套接字、宿主机核准文件或状态目录挂载到应用。执行器仅监听 Unix 套接字，文件所有者为专用账号，仅额外通过 ACL 授予 UID 1000 读写权限。宿主机 root 仍有管理权限。若自定义 `RS_UPDATE_SOCKET`，应同步调整服务单元、覆盖文件及挂载路径。父目录须归执行器账号所有，其他账号无写权限。重新启动服务时保留运行目录以维持原挂载。

首次启用覆盖文件会重建应用容器。请在维护窗口内核对所用的 `IMAGE_TAG` 确实指向现有应用镜像，并确认原数据卷可用。根据部署目录 `.env` 的 `DB_CLIENT` 选择下列一组命令。显式指定 `-f` 会覆盖 `COMPOSE_FILE`，SQLite 部署需要保留中间的覆盖文件。

**SQLite 部署**

```sh
docker compose -f compose.yaml -f compose.sqlite.yaml -f deploy/compose.update.yaml config --quiet
docker compose -f compose.yaml -f compose.sqlite.yaml -f deploy/compose.update.yaml ps app
docker compose -f compose.yaml -f compose.sqlite.yaml -f deploy/compose.update.yaml up -d --no-deps --no-build --pull never --wait --wait-timeout 1050 app
```

**MySQL 部署**

```sh
docker compose -f compose.yaml -f deploy/compose.update.yaml config --quiet
docker compose -f compose.yaml -f deploy/compose.update.yaml ps app
docker compose -f compose.yaml -f deploy/compose.update.yaml up -d --no-deps --no-build --pull never --wait --wait-timeout 1050 app
```

覆盖文件只读挂载 `/run/relayscope-update` 目录，应用通过其中的套接字提交请求。上面的 tmpfiles 规则会在开机时预建运行目录，让 Docker 可以在执行器启动前恢复应用。若修改挂载目录，也要同步修改该规则。首次接入后建议在维护窗口内验证一次整机重启。

### 批准和执行

1. 核实最新正式 Release 的 `vX.Y.Z` 标签。通过可信发布者渠道核对完整的 40 位小写 Git 提交号，审阅该提交的 Dockerfile、构建依赖、应用改动及迁移。检查 `VERSION`、`package.json` 和 `src/version.ts` 声明一致。若迁移无法兼容旧应用，请单独安排迁移和回退方案。
2. 用 `sudoedit /etc/relayscope-update/approved.json` 写入已核实的版本和完整提交号。文件须由 root 持有，父目录与文件均不可被组内用户或其他账号改写。

```json
{"version":"0.0.3","commit":"0000000000000000000000000000000000000000"}
```

这里的提交号仅为结构示例。须先从 GitHub `v0.0.3` 标签核实完整真实提交号，再填写批准文件，切勿按占位值批准。

```sh
sudo chown root:relayscope-update /etc/relayscope-update/approved.json
sudo chmod 0640 /etc/relayscope-update/approved.json
```

3. 在管理后台检查新版本，确认并发起更新。批准文件缺失、版本不匹配、重复安装或降级都会被拒绝。申请开始后避免同时进行手动部署。更新器还会在构建前和切换前复核批准记录。替换或移走批准文件可阻止下一次申请。
4. 请求受理后，执行器核对 GitHub 最新正式 Release，在独立的临时目录获取标签并解析到提交。它拒绝重定向、非正式版本、标签不符、符号链接及子模块。执行器清除临时检出目录的 Git 元数据后构建新镜像，始终使用原部署的 Compose 配置，仅切换 `app`。镜像构建限时 30 分钟，切换时等待健康检查最多 1,050 秒。容器切换期间后台可能短暂断开。
5. 成功后在原部署 `.env` 将 `IMAGE_TAG` 记录为 `update-<完整提交号>`，确保之后手动执行 Compose 仍选用新镜像。保留覆盖文件和 `--no-build --pull never`。执行器不会改写部署目录、原源码、密钥或数据库卷，宿主机执行器与 Compose 配置需要独立审核升级。新应用启动时仍可能执行自带的数据库迁移。

## 状态与回退

`GET /status` 返回任务状态。执行器通过 `POST /apply` 受理至多 512 字节的 JSON，仅接受 `version` 和 `commit`。成功受理返回 HTTP 202 和 `running`。重复请求返回 409，未批准返回 403，目标无效返回 422。任务中的版本和提交表示本次申请的目标。可用 `sudo journalctl -u relayscope-update.service` 查看进度，或直接查询宿主机套接字。

| 状态 | 处理方式 |
| --- | --- |
| `idle` | 尚无更新记录。 |
| `running` | 正在核验、构建或切换，避免同时手动操作。 |
| `succeeded` | 新容器已通过健康检查、实际镜像 ID 与容器内版本复核。 |
| `rolled-back` | 切换后检查失败或执行器在切换中中断，已恢复旧镜像并通过检查。 |
| `failed` | 查看日志。切换前失败会保留原应用。若回退也失败，需人工恢复。 |

切换前会给原镜像打上 `relayscope:rollback-<旧镜像的 64 位 ID>` 标签。状态保存在宿主机 `/var/lib/relayscope-update/status.json`。若执行器在切换中退出，重启后会按保存的旧镜像记录尝试恢复。若需人工恢复，先核对日志和 `docker image ls --no-trunc relayscope` 中的旧镜像及数据库兼容性。将 `.env` 中的 `IMAGE_TAG` 设为核实后的回退标签，再执行首次接入中的应用启动命令。核实官网、管理后台和关键业务后再清理无用的构建缓存及旧镜像。

**镜像回退不能撤销已经执行的数据库迁移。** 如需恢复数据库，请按现场备份方案另行处理。在线更新不会重建数据库、清空卷或回写宿主机源码。
