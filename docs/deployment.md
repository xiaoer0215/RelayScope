# 部署与首次初始化

在 Ubuntu 24.04 上想直接使用预构建镜像、以后从管理后台安装更新，请先看[官方镜像安装和旧站接入](ubuntu-update.md)。下文介绍通用源码部署方式。托管模式的 `COMPOSE_FILE` 会额外加载 `deploy/compose.update.yaml`，`IMAGE_TAG` 固定为 `managed`，保留两项设置即可继续使用更新服务。

## 一键部署

运行环境需要 Docker Engine 或 Docker Desktop、Docker Compose 2.24.4 或更高版本、Node.js 24.13+ 和 Bun 1.3.12。Docker 构建需要访问 Dockerfile 及锁文件使用的官方镜像源和软件源。Windows 使用 Docker Desktop 的 Linux 容器模式。

在仓库根目录执行 `bun run deploy`。首次选择以下一个方案，随后脚本生成配置与独立随机密钥、构建镜像并启动服务。

| 方案 | 自动初始化的服务 | 数据位置 |
| --- | --- | --- |
| SQLite | 应用与内置 SQLite | `APP_DATA_VOLUME` 的 `/app/.runtime/relayscope.db` |
| MySQL + Redis | MySQL 8.4、应用数据库、专用数据库用户、Redis 7.4 与应用 | MySQL 使用 `MYSQL_VOLUME`，应用安装状态使用 `APP_DATA_VOLUME` |

Redis 只用于可重建的限流状态，不单独发布端口。MySQL 不发布数据库端口，应用通过同机 Unix 套接字访问。SQLite 不启动 MySQL 和 Redis。仅部署 SQLite 时，安装向导直接使用 SQLite。一个新站如果只需 SQLite，也可从 MySQL + Redis 容器方案改选。向导检查连接、初始化所选数据库并创建根管理员，无需填写数据库账号密码或安装授权码。

非交互执行可以明确指定方案。

```sh
bun run deploy --database sqlite
bun run deploy --database mysql
```

已有 `.env` 时保留原值，只补缺失的配置。原来没有 `DB_CLIENT` 的容器部署按 MySQL 处理，保留现有 `MYSQL_VOLUME`、`APP_DATA_VOLUME`、端口和镜像标签。已有密钥不会重新生成。若密钥遗失或损坏，应从备份恢复，不能通过重新初始化密钥恢复既有加密资料。

脚本不迁移或切换已有数据库，不删除容器数据卷。部署前备份数据库、安装状态、`.env` 和 `.secrets/`。部署目录和密钥应由管理员控制。Linux 下脚本将 `.secrets/` 设为 `0700`、`.env` 设为 `0600`，密钥文件只读并由 Compose 单独挂载到应用容器。Windows 还需通过 NTFS 权限限制部署目录访问。

## 安全完成首次安装

默认发布地址仅为 `127.0.0.1:18878`，`PUBLIC_ORIGIN=http://127.0.0.1:18878`、`TRUST_PROXY=0`。本机直接打开 [首次安装](http://127.0.0.1:18878/setup)。

部署在远程服务器时，先在自己的电脑建立 SSH 转发。

```sh
ssh -L 18878:127.0.0.1:18878 用户@服务器
```

保持 SSH 连接，再在本机浏览器打开 [首次安装](http://127.0.0.1:18878/setup)。数据库检查通过后，填写根管理员账号和密码。首次初始化不需要授权码。根管理员使用 `/ops` 登录，个人用户使用 `/login`。

安装完成前，业务接口返回 503，`/healthz` 仍用于容器检查。安装状态保存在应用卷内，已有管理员的部署自动跳过向导。不要删除安装状态来覆盖现有管理员或切换数据库。

## HTTPS 反向代理

完成本机初始化后，将反向代理的 HTTPS 流量转发到宿主机 `127.0.0.1:18878`。修改 `.env`，使用实际来源。

```dotenv
PUBLIC_ORIGIN=https://relay.example.com
TRUST_PROXY=1
SETUP_ADMIN_IP=
```

反向代理需要覆盖客户端提供的转发头，正确传递原始 Host、HTTPS 协议和真实客户端 IP。Docker 端口继续绑定到 `127.0.0.1`，不要改为 `0.0.0.0`。只有可信的本机反向代理能够访问后端端口时，才开启 `TRUST_PROXY=1`。

如需直接在公网完成首次安装，必须先配置 HTTPS，再把 `SETUP_ADMIN_IP` 设置为管理员当前使用的单个 IPv4 或 IPv6 地址。不能填写 CIDR、域名或逗号分隔列表。公网初始化同时核对来源、HTTPS 协议和管理员 IP。地址不匹配时改用 SSH 转发或在主机上更新允许地址，不要开放全部来源。安装完成后可以清空该值。

`RS_LOOPBACK_PUBLISH=1` 仅标识端口确实绑定在 `127.0.0.1` 的 Compose 路径。不要在直接公网发布 HTTP 端口的自定义部署中设置该开关。

更新配置后执行 `bun run deploy` 重建并等待应用就绪。

## 检查、手动操作与后续更新

```sh
# 生成配置与缺失密钥，只检查 Compose，不构建或启动容器
bun run deploy --database sqlite --check

# 沿用已有部署方案与本机镜像，不重新构建
bun run deploy --no-build

# 查看当前所选方案
docker compose config --services
docker compose ps
docker compose logs --tail 80 app
```

检查模式也会在当前部署目录生成配置与缺失密钥，请在独立目录检查新方案。它不会输出密钥值。不要把展开后的 Compose 环境配置或未脱敏日志发布到公开渠道。

脚本在 `.env` 记录 `COMPOSE_FILE`。SQLite 使用 `compose.yaml:compose.sqlite.yaml`，MySQL 使用 `compose.yaml`。保留文件顺序和 `COMPOSE_PATH_SEPARATOR=:`，日常 `docker compose` 命令会自动采用原方案。SQLite 覆盖文件通过 Compose 的 `!reset` 标签取消 MySQL 和 Redis 依赖。

主机更新器先加载 `compose.yaml`。当 `.env` 设有 `DB_CLIENT=sqlite` 时，更新器会继续加载 `compose.sqlite.yaml`。两种方案最后都加载 `deploy/compose.update.yaml`，只以 `--no-deps` 替换 `app`。`DB_CLIENT` 和 Redis 地址均来自原部署的 `.env`，两种数据库方案均保持原数据卷。启用前仍需按[Ubuntu 宿主机在线更新](ubuntu-update.md)核实备份、权限、镜像标签和唯一健康应用容器。

不要执行 `docker compose down -v`，该命令会删除数据卷。需要停止服务时使用 `docker compose stop`。恢复和迁移时同时还原安装状态、对应数据库及原密钥。MySQL 初始化密码只在空卷首次启动时使用，更改密钥文件不会自动更改既有数据库用户密码。

## 旧部署兼容

旧的 `.secrets/ops_setup` 文件会保留，新 Compose 不再挂载该文件，新安装无需授权码。遗留 API 的兼容处理不改变浏览器的新安装流程。

原来手工维护 Compose、使用外部数据库、多副本、rootless Docker 或自定义编排的部署，继续沿用经过验证的部署流程。一键脚本检测到自定义 `COMPOSE_FILE` 时停止，防止误改现有服务。
