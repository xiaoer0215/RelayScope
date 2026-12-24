# 发布正式版本

GitHub 的 [发布流程](../.github/workflows/release.yml) 监听 `xiaoer0215/RelayScope` 的 `master` 分支。一次正式推送增加一个补丁号。一次推送中有多个提交也只加一次。其他分支、标签推送和本地提交不触发发布。

1. 从最新的 GitHub `master` 开始，提交准备发布的源码、测试和文档。核对提交列表，排除运行目录、截图、数据文件与密钥。不要将只有本地使用的历史合并到公开仓库。
2. 如果要自定义本版说明，添加 `docs/releases/vX.Y.Z.md`。没有对应文件时，GitHub 根据相邻标签生成发布说明。
3. 推送到 GitHub 的 `master`。工作流读取最近的正式 Release，检查其标签和来源，再同步修改 `VERSION`、`package.json`、`src/version.ts` 和 README。手动提前准备了下一个补丁号时保留该版本。跳号、倒退、不同文件版本不一致会停止发布。
4. Ubuntu 验证任务使用锁定依赖，执行类型检查、构建和测试。原生 amd64 与 arm64 任务分别构建并检查 Docker 镜像，amd64 任务还会在隔离的临时运行器上检查旧站接入。发布任务核对文件树，按需提交版本变更，原子推送分支和标签，再将两个平台的镜像、`relayscope-ubuntu-updater.tar.gz` 与 `SHA256SUMS` 一起发布。版本提交使用 GitHub 自带的工作流令牌，避免循环触发。
5. 确认 [GitHub Releases](https://github.com/xiaoer0215/RelayScope/releases/latest) 显示目标版本，核对标签指向的提交。下次开发前先同步远端新增的版本提交。有独立本地历史的工作目录应先比较文件树，避免强制推送。

在项目目录中可以单独检查当前版本。下列第二条命令以 `v0.0.1` 为上一个正式版，准备 `v0.0.2`。两条命令都不会提交或发起网络请求。

```sh
node scripts/release-version.mjs
node scripts/release-version.mjs --from v0.0.1
```

失败后可在 GitHub Actions 中重跑原任务。若已写入标签但正式版创建失败，重跑会复核原提交、文件树和主分支，避免覆盖同名标签。已有正式版包含此次提交时，整个流程会跳过该提交。请等本次流程结束再推送下一批正式修改，避免发布已被新提交替代的内容。

发布不会连接业务服务器或执行数据库迁移。Ubuntu 站点按[在线更新指南](ubuntu-update.md)完成一次接入。之后由系统主核实版本、备份并在后台确认安装，保留原人工核准模式的站点还需要逐次审批。
