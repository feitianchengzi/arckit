# Web 应用 GitHub Actions 部署

`todo-web`、`feedback-console` 与 `feedback-sdk-web` 通过
`.github/workflows/deploy-web-apps.yml` 发布。面向 `release/v0.1.0` 的 PR 会校验三个应用。
合并后，workflow 再次校验三个应用，只部署本次推送影响的应用。仓库应保护该分支并禁止直接
push，使生产发布只由 PR 合并触发。

## 当前部署拓扑

| 应用 | OSS 目标 | 发布入口 | 构建基路径 |
| --- | --- | --- | --- |
| Todo Web | Todo bucket 根目录 | `/index.html` | `/` |
| Feedback Console | Feedback bucket | `/console` | `/console` |
| Feedback SDK | Feedback bucket | `/sdk` | `/sdk` |

本次选中的应用完成生产构建后，按 SDK、Todo Web、Console 的顺序上传。Console 负责维护
Feedback bucket 根 `index.html`，让根路径进入 `/console`，并为 Console 深链接提供 SPA fallback。
生产配置只校验选中的应用，OSS AccessKey 按上传步骤注入。

部署脚本不会先删除线上前缀。带 hash 的资源先上传，`index.html` 与 SPA alias 最后更新；旧资源
保留以兼容缓存中的旧入口，也便于通过回滚提交重新发布旧版本。

## GitHub Environment

在仓库 Settings → Environments 创建 `production`。可按需要增加 required reviewers，阻止未经审批
的生产发布。

配置以下 environment secrets：

| Secret | 用途 |
| --- | --- |
| `TODO_OSS_ACCESS_KEY_ID` | Todo bucket 最小权限 RAM AccessKey ID |
| `TODO_OSS_ACCESS_KEY_SECRET` | Todo bucket 最小权限 RAM AccessKey Secret |
| `FEEDBACK_OSS_ACCESS_KEY_ID` | Feedback bucket 最小权限 RAM AccessKey ID |
| `FEEDBACK_OSS_ACCESS_KEY_SECRET` | Feedback bucket 最小权限 RAM AccessKey Secret |
| `TODO_WEB_FEEDBACK_API_KEY` | Todo 构建期 Feedback API Key |
| `FEEDBACK_CONSOLE_SDK_API_KEY` | Console 使用旧版 API Key 模式时必填。如果 `FEEDBACK_CONSOLE_V2_PROJECT_IDS` 为 `*` 或包含 Console 的项目 ID，Console 使用短期会话，此项可以留空。 |

前端 `VITE_*` 值会进入浏览器产物；上述两个 API Key 不是服务器密钥，仍应限制权限并支持轮换。
OSS AccessKey 只传给上传脚本，不会进入 Vite 产物。

配置以下 environment variables：

| Variable | 示例/说明 |
| --- | --- |
| `TODO_OSS_ENDPOINT` | `https://oss-cn-beijing.aliyuncs.com` |
| `TODO_OSS_BUCKET_NAME` | Todo 静态站点 bucket |
| `TODO_OSS_CUSTOM_DOMAIN` | Todo 公网 origin |
| `FEEDBACK_OSS_ENDPOINT` | `https://oss-cn-beijing.aliyuncs.com` |
| `FEEDBACK_OSS_BUCKET_NAME` | Console/SDK 静态站点 bucket |
| `FEEDBACK_OSS_CUSTOM_DOMAIN` | Feedback 公网 origin |
| `WORKSHOP_API_URL` | Workshop v1 完整地址，例如 `https://api.example.com/workshop/v1` |
| `GATEWAY_URL` | 网关 origin，例如 `https://api.example.com` |
| `TODO_WEB_FEEDBACK_SDK_URL` | Todo 使用的 SDK 地址；当前直发方案通常为同源 `/sdk/index.html?embed=web`，使用 Todo bucket 上已有的 SDK |
| `FEEDBACK_CONSOLE_SDK_URL` | Console 使用的 SDK 完整地址 |
| `FEEDBACK_CONSOLE_SDK_PROJECT_ID` | Console 对应的 Feedback project ID |
| `FEEDBACK_CONSOLE_V2_PROJECT_IDS` | 可选，逗号分隔或 `*` |
| `FEEDBACK_CONSOLE_V2_NOTIFICATION_PROJECT_IDS` | 可选，逗号分隔或 `*` |
| `FEEDBACK_SDK_PARENT_ORIGINS` | 允许嵌入 SDK 的宿主 origin，逗号分隔 |

## 分支与发布流程

1. 从 `main` 准备并维护 `release/v0.1.0`，只接收该发布线需要的修复。
2. 对 `release/v0.1.0` 开 PR；PR 事件运行 `validate`，required checks 至少包含该 job。
3. 合并后，push 事件校验合并后的提交，并比较发布分支本次推送前后的两个提交。
4. 根目录的 `package.json`、`package-lock.json` 或 `.npmrc` 变化时发布三个应用。
   `apps/todo-web/`、`apps/feedback-console/`、`apps/feedback-sdk-web/` 下的变更触发对应应用。
   未匹配到任何部署目标时，workflow 跳过上传。首次创建发布分支或找不到推送前的提交时，
   workflow 发布三个应用。
5. 发布分支的运行依次排队。`production` environment 可选人工审批。满足环境规则后，
   workflow 串行上传本次选中的应用。
6. 配置或上传失败时，修复问题后可重跑对应的推送运行。若同一应用已有后续发布，应以更新的
   提交为准。需要回滚时 revert 目标合并，再把 revert 合入发布分支。

GitHub Actions 无法在 `push` trigger 层可靠地区分 PR merge 与直接 push，因此“只允许合并触发”依赖
`release/v0.1.0` 的 branch protection：禁止 bypass、禁止 force push，并要求 PR 与状态检查。

当前校验基线中，Console 与 SDK 执行 `tsc && vite build`，Todo 执行与现有生产脚本一致的
`vite build`。Todo 现存 TypeScript 严格检查错误，尚不能把 `build:check` 设为发布门禁；应另行清理
类型债后再收紧 workflow，不能在未修复前把一个必失败的检查接入生产线。

## 飞书部署通知

在目标飞书群添加自定义机器人并开启签名校验，然后把下面的值保存到 GitHub 的
`production` Environment secrets。

| Secret | 用途 |
| --- | --- |
| `FEISHU_WEBHOOK_URL` | 飞书群机器人的 Webhook 地址 |
| `FEISHU_SIGNING_SECRET` | 群机器人签名校验的密钥 |

生产部署任务发送「开始部署」和「部署成功」或「部署失败」。消息包含本次选中的应用、发布分支、
提交、Actions 运行链接、尝试次数和北京时间。结束消息列出每个选中应用的上传结果。
配置缺失或飞书发送失败时，Actions 会记录告警，再按实际部署结果结束任务。

下次有应用改动并合入 `release/v0.1.0` 时，可在飞书群核对两条消息和应用名单。

## SDK channel 边界

本 workflow 自动化的是当前 `/sdk` 直发路径，不会修改 `/sdk-v2`、`/sdk-v3-canary`、
`/sdk-v3` 或 `sdk-channels/*`。不可变 release/channel 的 publish、promote 和回滚仍按
`apps/feedback-sdk-web/README.md` 执行；这些 channel 与 Todo bucket 的同源 `/sdk` 按既有流程维护。
