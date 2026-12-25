# RelayScope

RelayScope 是可自行部署的 AI API 中转站评测与选型平台。开发者可以按模型或工具查找服务商，对比分组价格和调用稳定性，再打开验真报告，查看每次判断用了哪些证据。

[安装与升级](docs/installation.md) · [验真规则](docs/verification.md) · [运营与维护](docs/operations.md) · [GitHub 正式版本](https://github.com/xiaoer0215/RelayScope/releases)

> 以下截图来自 RelayScope 的本地演示环境。服务商、域名、用户、评价、价格和检测数据均为模拟示例。

![RelayScope 首页按模型筛选服务商，对比 API 调用趋势、可用率和验真结果](docs/images/overview.png)

## 选一个能用的分组

以 Codex 为例，同一家中转站的通用对话组和编程专线可能支持不同的接口协议。打开服务商详情，可以逐组查看支持的型号、协议和倍率，再按充值比例估算输入和输出费用。

页面把 **API 可用率** 和 **官网在线率** 分开显示。官网能打开时，模型调用仍可能超时或限流。点开异常时段，可以查看对应的请求记录和失败原因。

![虚构服务商云帆 API 的运行概览、分组倍率、模型与接口协议](docs/images/provider.png)

## 看懂一次验真

RelayScope 将型号判断、渠道得分和能力测试分开展示。除了总分，还能核对响应协议、任务表现和接口回传的 Token 用量。手头只有聊天窗口时，也可以通过免令牌自测粘贴回复，和参考样本比对。

**得分不代表模型为真的概率。** 网络波动、上游切换线路或参考样本不足都会影响结果。建议结合多个时段的记录和自己的使用体验判断。详见[验真规则与证据边界](docs/verification.md)。

![云帆 API 通用组的 GPT-5.2 模拟验真报告，包含百分比评分、分项表现和用量明细](docs/images/verification.png)

## 参与维护

- **用户**可以收藏服务商、查看历史报告、提交收录申请、发布评价和跟进工单。
- **站长**验证域名归属后，可以维护站点资料、回复评价，并授权指定分组和型号进行定时探测。
- **运营人员**可以审核资料、管理探测计划、维护模型参考库，在后台设置页面可见性和登录方式。

| 想了解的内容 | 文档 |
| --- | --- |
| 本机启动、首次安装、旧站迁移与升级前备份 | [安装与升级](docs/installation.md) |
| SQLite 或 MySQL + Redis、HTTPS 反向代理 | [容器部署](docs/deployment.md) |
| 注册登录、站点认领、评价与审核权限 | [账号与社区](docs/community.md) |
| 支付资料、价格换算和热度 | [价格与运营规则](docs/commerce.md) |
| 官网监测、授权探测、模型资料与搜索收录 | [运营与维护](docs/operations.md) |
| 更新服务与编码检查 | [Ubuntu 在线更新](docs/ubuntu-update.md) · [编码排查](docs/encoding.md) |

当前源码版本为 `0.0.13`。升级前请备份数据库、安装状态、环境配置和密钥。详见[发布流程](docs/releasing.md)。

验真方法与样本参考了 [Chanshui](https://github.com/kiss-kedaya/chanshui) 和 [Dubias](https://github.com/Ikaleio/dubias)。[参考来源](docs/operations.md#参考来源)列出了使用的具体版本，第三方许可见 [licenses](licenses/)。
