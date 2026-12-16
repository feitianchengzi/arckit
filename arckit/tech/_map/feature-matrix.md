# Tech Feature Matrix

| Path | Status | Summary |
|---|---|---|
| `arcorbit/solution.md` | ✅ | Runtime Kernel、Automation Supervisor、Codex adapter、trusted ledger 和同线程生命周期。 |
| `arcorbit/installer-supply-chain.md` | ✅ | 人工 GitHub 出包、ArcForge embedded provider、Product Workspace 项目 targets、用户级 managed 迁移、离线 provisioning、签名和升级回滚。 |
| `arcorbit/state-condition-ledger-solution.md` | ✅ | Project/Case ledger、fresh snapshot、Transition v8、Closeout v2 和完整 invariant assessment；定义场景替换边界、Gap 前置资格、探索结论与剩余义务承载、局部证据范围和实现载体识别。 |
| `arcorbit/desktop-execution-solution.md` | ✅ | 自由 Chat 与 Automation 隔离、共享 Codex transport/Conversation Surface、场景化 Model/Level 默认值与旧配置迁移、Chat 会话选择、turn/Run 参数固定、Work 本地任务状态驱动、Desktop session、执行租约、thread/Case binding 和恢复。；同一待办 Chat/Auto 连续消息、补充送达、暂停接管与显式恢复 |
| `arcorbit/platform-composition-solution.md` | ✅ | Product Workspace、独立组织治理、多产品 workset、Work 本地 Task Projection、持久化 Inspector 宽度与紧凑分区、多维任务树与评论附件契约、受限 IPC 和双反馈线。 |
| `arcorbit/realtime-synchronization-solution.md` | ✅ | PostgreSQL 持久项目事件、项目 WebSocket 游标恢复、Work-owned REST/mutation 同步、本地任务状态发布、Automation 消费和人工 Gate 隔离。 |
| `arcorbit/product-feedback-integration.md` | ✅ | ArcOrbit 自身 Project 107、Feedback SDK WebView V2、受限 Electron WebContents、内置静态 API Key、稳定 Workshop 用户身份、未读事件/角标和失败关闭。 |
| `repository-governance/monorepo-solution.md` | ✅ | Todo/Feedback 源码目录、过滤历史、多许可证优先级、公开配置契约、私有 arckit-ops 边界和安全门禁。 |

| Product / Idea / Today 续接 | ✅ | 产品目录与详情、空白/材料接入、双区协作、显式状态、Git 共享冲突与来源恢复。 |

Release 本地交付工作台：产品源为 arckit/spec/agentic-software-development/arcorbit-release-workspace.md，技术源为 arckit/tech/arcorbit/release-workspace-solution.md，页面源为 arckit/interaction/release-workspace/interaction.md。项目工作树提供发布定义，Chat 与 Release 共用发布服务和本机历史；工作区工具复用已有项目绑定与会话基础层。

Engineering / Chat skills：✅ 已实现；技术源为 `arcorbit/scene-skills-solution.md`，包含可信内置 inventory、受限 mutation、受保护核心、场景绑定和 Codex 原生用户 Skills 隔离；安装与旧项目清理由 Setup Readiness 承担。

| `arcorbit/project-workbench-solution.md` | ✅ | 独立事情台、主会话与新旧页面过渡。 |

无标题栏主窗口：interaction/CONVENTIONS.md、visual/_library/brief.md 及 AppShell、tech/arcorbit/solution.md 共同定义独立窗口控件、局部避让和底部设置同步时间戳。生产无标题栏与底部同步投影已更新；实现及验证范围见 arckit/cases/evidence/CASE-20260917-003/implementation-verification.json，Windows/Linux 原生执行与 macOS 原生悬停面板未人工验证。历史页面线框中的标题栏不作为当前窗口外壳验收依据。

- Work 待办详情 → Chat 绑定会话 → 右栏会话列表/同源待办详情切换；原生 read/update 与 Work 同步共享业务事实。参见 `../arcorbit/project-workbench-solution.md`。

- Chat 项目文件工作区：行为、实时交互原型与技术接入约定已建立；共享 workspace 身份、目录观察/失效对账、既有 Git 状态到文件及祖先的投影、全部目录项、常见文件操作、相对路径引用和 Monaco 状态恢复见 `../arcorbit/project-workbench-solution.md`。生产目录观察、缓存对账及真实 Electron 外部创建／重命名／删除、隐藏侧栏、项目切换验收已完成，证据见 `arckit/cases/evidence/CASE-20261010-002/file-tree-live-production/`；文件与祖先 Git 状态投影仍待实现和验收。

- ArcOrbit 独立代理：arcorbit/installer-supply-chain.md 关联 spec/arcorbit-distribution.md 和 interaction/chat-workspace/interaction.md，约定应用/Agent 隔离、系统读取缓存、PAC 拒绝转换、迁移与新进程生效。

- `arcorbit/auto-execution-solution.md`：承接 Automation Auto 产品规格，定义技能组配置、状态读取、回合续跑与交付恢复；与 desktop-execution-solution 共用运行与消息层。
