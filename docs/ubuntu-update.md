# Ubuntu 宿主机在线更新

适用于以本仓库 `compose.yaml` 启动、单台主机运行一个 `app` 实例的部署，包括一键部署的 SQLite 和 MySQL + Redis 方案。首次部署见[部署与首次初始化](deployment.md)。功能默认关闭。安装后，系统主可在管理后台检查正式版本并请求更新。宿主机管理员每次只批准一个核验过的版本和完整提交号。

## 接入条件

- Ubuntu 24.04 LTS，systemd，Node.js 24.13 或更高版本的 24.x，Git 2.38+，`acl` 工具，Docker Engine、BuildKit 和 Docker Compose 2.24.4 或更高版本的插件。确认 `docker compose up --help` 支持 `--wait`、`--wait-timeout` 和 `--pull never`。
- 执行器需要访问 `api.github.com` 和 `github.com`。仓库 [xiaoer0215/RelayScope](https://github.com/xiaoer0215/RelayScope) 必须公开。Docker 构建需要访问 Dockerfile 和锁文件使用的镜像源、软件源。预留新旧两份镜像及构建缓存所需空间。
- 使用本地 Docker 守护进程，保留默认 UID 映射，应用进程使用 UID 1000。宿主机应将 UID 1000 留给受信任的账号。若采用 rootless Docker、用户命名空间重映射、集群编排或多副本部署，请沿用原部署流程。
- 宿主机固定使用原部署目录及其 `.env`、`compose.yaml`、`deploy/compose.update.yaml`。部署时使用的数据库类型 `DB_CLIENT`、Redis 地址、项目名、端口、卷名和来源设置应写在这些文件中。执行器不会继承交互式终端的变量。SQLite 一键部署还需保留 `compose.sqlite.yaml`，并在 `.env` 中设置 `DB_CLIENT=sqlite`，将 `REDIS_URL` 留空。没有配置 `DB_CLIENT` 的旧部署沿用 MySQL。更新器启动时读取数据库类型，修改部署配置后需重启更新服务。执行器通过 `--no-deps` 只替换原应用，不启动 MySQL 或 Redis。启用前核实能在同一项目中找到唯一且健康的应用容器，并检查数据库备份、恢复演练和新旧版本对数据库结构的兼容性。

## 首次接入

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

## 批准和执行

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
