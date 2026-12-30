# 【4】20261230：智能客服 Skill over MCP

外部 App 已有 Agent 时，通过 MCP 调用产品问答、反馈草稿、确认提交和进展查询；客服平台复用现有知识、推理与反馈服务。

| 文档 | 内容 |
| --- | --- |
| [技术架构](技术架构.md) | 系统边界、组件关系、DDD 分层、工具契约与数据一致性 |
| [关键时序](时序图.md) | 获取会话凭证、产品问答、确认提交、重试及进展查询 |
| [外部对接前置依赖](外部对接前置依赖.md) | 平台、网关、外部 App 各方职责与接入条件 |
| [生产接入与发布手册](生产接入与发布手册.md) | 配置、迁移、工具调用示例、验收与回滚 |
| [配套 Skill](skills/arckit-feedback-mcp/SKILL.md) | 外部 Agent 的问答、确认、提交及恢复规则 |

接入顺序：确认前置依赖 → 配置网关与客服项目 → 安装 Skill 并连接 MCP → 按时序联调 → 执行发布手册中的验收。

服务代码位于 `services/workshop-api/`。Skill 作为迭代交付包保存在本目录，由外部宿主加载或安装，不注册到仓库技能分发目录。目标环境的网关、知识、模型和确认交互均属于上线验收条件。

## 实现索引

MCP 封装在现有 `services/workshop-api` Go 服务中，与 SDK 共用客服和反馈业务；不单独部署 MCP 服务。对外入口为 `POST /{service}/v2/feedback/mcp`，默认关闭，以 `WORKSHOP_MCP_ENABLED=true` 启用。

| 部分 | 文件入口 | 责任 |
| --- | --- | --- |
| MCP 协议封装 | [mcp/sdk_server.go](../../../../services/workshop-api/mcp/sdk_server.go) | 官方 MCP SDK、四项工具注册、schema、可信上下文、超时与容量限制、错误封装 |
| MCP 业务接入 | [handler/mcp_backend.go](../../../../services/workshop-api/handler/mcp_backend.go) | 连接应用端口与现有业务；客户范围过滤、草稿持久化、确认提交事务、查询投影；HTTP 入口装配 |
| 应用用例与契约 | [application/support/service.go](../../../../services/workshop-api/application/support/service.go) | 咨询、草稿、提交和查询的输入输出类型、校验、Repository 端口 |
| 领域规则 | [domain/support/customer.go](../../../../services/workshop-api/domain/support/customer.go) | 客户范围、反馈文本约束与领域错误 |
| 客服问答复用 | [handler/support_text_service.go](../../../../services/workshop-api/handler/support_text_service.go) | MCP 文本咨询、历史、来源、消息回执及本地轮次事务；SDK 保留可中断 AgentTurn |
| 反馈创建复用 | [handler/session_feedback_service.go](../../../../services/workshop-api/handler/session_feedback_service.go) | 反馈、初始消息、通知及咨询会话关联 |
| 草稿数据模型 | [models/mcp_feedback_draft.go](../../../../services/workshop-api/models/mcp_feedback_draft.go) | 不可变草稿、内容校验值、有效期、提交编号 |
| 路由注册 | [router/router.go](../../../../services/workshop-api/router/router.go) | 仅 V2 feedback 认证路径注册 MCP 入口 |
| 可信身份 | [middleware/feedback_session.go](../../../../services/workshop-api/middleware/feedback_session.go) | 验证内部共享密钥与网关注入的客户范围 |
| Session 签发 | [handler/feedback_session.go](../../../../services/workshop-api/handler/feedback_session.go) | 项目成员校验，签发客户短期 fbs_ token |
| 数据库迁移与检查 | [database/db.go](../../../../services/workshop-api/database/db.go) | 创建草稿表；启用 MCP 时检查必要列和范围索引 |
| 生产配置 | [env.workshop.production.example](../../../../services/workshop-api/deploy/prod/env.workshop.production.example) | 启用开关、执行超时、请求体、并发容量及 Origin 配置 |
| 依赖版本 | [go.mod](../../../../services/workshop-api/go.mod) | 官方 MCP Go SDK 与服务 Go 版本声明 |

工具调用顺序：路由与 Session 认证 → MCP 协议封装 → Support 应用用例 → MCP 业务适配器 → 现有客服/反馈服务与数据库。启用配置和 HTTP handler 装配位于 `handler/mcp_backend.go`。

## Skill 交付索引

| 文件 | 用途 |
| --- | --- |
| [skills/arckit-feedback-mcp/SKILL.md](skills/arckit-feedback-mcp/SKILL.md) | 标准 Skill 入口，约束问答、草稿展示、明确确认、回执和重试 |
| [skills/arckit-feedback-mcp/agents/openai.yaml](skills/arckit-feedback-mcp/agents/openai.yaml) | Codex 宿主可选 UI 元数据与默认调用提示 |

## 测试入口

| 验证范围 | 文件 |
| --- | --- |
| 协议握手、工具 schema、身份上下文、超时和并发容量 | [mcp/server_test.go](../../../../services/workshop-api/mcp/server_test.go) |
| 应用输入、确认条件和取消检查 | [application/support/service_test.go](../../../../services/workshop-api/application/support/service_test.go) |
| 客户隔离、并发幂等、回滚、产品知识来源和会话关联 | [handler/mcp_backend_test.go](../../../../services/workshop-api/handler/mcp_backend_test.go) |
| 可信 Session 与官方客户端的 HTTP 反馈闭环 | [handler/mcp_http_test.go](../../../../services/workshop-api/handler/mcp_http_test.go) |
| 路由边界及默认关闭行为 | [router/router_test.go](../../../../services/workshop-api/router/router_test.go) |
| 数据库迁移与启用条件 | [database/migration_integration_test.go](../../../../services/workshop-api/database/migration_integration_test.go) |
