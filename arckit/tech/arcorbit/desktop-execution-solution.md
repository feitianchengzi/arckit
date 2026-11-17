# ArcOrbit Desktop Codex 会话、待办执行与用量可观测性方案

## 定位

Desktop Execution Plane 负责承载自由 Chat 与受监督待办执行共用的 Codex transport、持久 thread、消息投影和安全控制。Automation 把 Work Sync 发布的本地待办状态绑定到可恢复的执行会话，并把 Runtime 过程投影为可审查的 transcript、耗时与 Token 用量；Chat 在独立 session 中直接运行自由 Codex turn。共享 transport 不判断 Case 语义，不以固定 Token 总量或总轮次终止研发事项；Runtime 的停止与续接仍由 handoff、状态进展、人工决策和安全控制决定。

### 会话与归档的有界读取

高频 Chat 消息提交只复制当前 session metadata 与消息数组，沿用 Desktop Store 串行提交队列。消息分区可使用 `desktop-session-message-index/v1`：`base_file` 指向既有 `desktop-session-messages/v1` 基底，`session_files` 将 session id 映射到完整会话覆盖文件。覆盖文件、索引依次写入，control pointer 最后原子提交；成功后才发布内存 revision 并清理被替换的覆盖文件。失败保留旧 control 与内存状态。读取时按会话覆盖基底；通用跨会话 mutation 可以合并成单一基底，并在提交后清理旧索引及覆盖。旧读取器遇到不支持的消息 schema 报错，不将未知分区当空消息处理。创建、删除等低频全局 mutation 保留兼容路径。

Automation 历史读取以目标 run/session 为边界。按 run id 打开历史时先在运行索引中筛选，再读取目标 activity；任务会话只加载归属匹配的归档正文。`runs/conversation-index.json` 是可重建的归属索引，仅保存 project/session/task/thread 与文件大小、修改及变更时间指纹。旧 activity 的解析在 Node worker thread 完成，启动预热与查询共用 single-flight；索引重开后只重新解析指纹变化的文件，损坏索引可以重建。相同进程的刷新结果最多缓存一秒，目录变化提前触发刷新；正在运行的 run 仍从 live state 投影。首次旧数据建索引有一次性读取成本，不宣称首次查询完全不读取历史。

Workbench 对话首次挂载最近 80 条可见消息，向上滚动到已加载区顶部时再扩展 80 条；全部消息仍可达，不按窗口大小裁剪持久历史。阅读位置按消息 id 和偏移恢复，新消息到达不移走正在阅读的历史起点；切换会话保留已加载范围及阅读锚点。屏外布局延迟使用现有消息组件，不改变消息顺序、权限、内容或状态语义。

## 待办执行会话

Automation Store 为活动任务与最近完成项保存 `session_id`。Coordinator 在 Work Sync 的本地 Task Projection 发布 `in_progress` 后、首次 Runtime 启动前创建专属 session，并写入：

- 本地项目 ID、远端项目 ID 与远端任务 ID。
- 会话类型 `automation-task` 和任务标题。
- 创建时间与最后活动时间。

一个远端待办的初始 Runtime、自动续轮、跨进程恢复、人工介入和 Git 收尾共用该 `session_id`。不同远端待办不共用 session；Personal / Chat 的自由会话只服务人工普通对话，不作为自动化任务缺失归属时的兜底。

消息记录携带 `session_id`、`task_id` 和可选 `run_id`。Workbench 只根据活动任务或最近完成项的 `session_id` 读取消息；session 不存在或归属与任务不符时返回空 transcript 和可诊断错误，不读取项目首个 session。最近完成项保存最终 `run_id`、持久 `thread_id` 与 `session_id`，历史审查打开同一待办的完整执行链。

Desktop session 与 Codex thread 是不同层级：session 是面向用户的待办 transcript 容器，Codex thread 是 Codex 持久化的连续模型对话。一个待办从首轮、普通 Gap、Completion Review、finding 修复到 Git-only 收尾只有一个 thread；Desktop session 和 Codex thread 都可以跨 Runtime 进程延续，但只有 thread 承担 Agent 上下文连续性。

## Automation 执行恢复与 Case 续办

Automation 产品层维护 `arcorbit-execution-checkpoint/v1`，与 canonical Project/Case state 分离：`phase` 区分普通 Loop 和 Git 收尾；`case_id` 与 `case_chain` 保存当前可信绑定和有依据的前后 Case 关系；`pending_continuation` 保存收尾发现及来源；`trusted_ledger_changed_files` 保存本次执行累计接受的 Ledger 变更路径。该对象不携带下一 Gap、skill 或工作路径路由。

通用 `runStateDrivenSession` 只运行到可信 Case 完成，使用不含 Git 阶段的 `arckit-case-execution/v1`。Automation 的 `runAutomationSession` 持有整个任务唯一的 adapter/thread，在 Ledger 接受 Case 完成后，按 Coordinator 显式提供的 `delivery_policy` 调用 Git 交付；缺少授权策略不执行交付。`using-arckit` 提供通用 Loop 方法，`arckit-development-ledger` 接受状态变更，Git 交付直接请求同一会话的 Agent 使用原生能力完成；Automation 提供目标、授权范围和结果契约，不增加 Git skill 或能力绑定。场景配置只管理技能可发现性，不在每轮附加入口 skill input；普通 Gap 轮使用自然 `$using-arckit` trigger，Git 轮仅发送交付请求。Agent 返回带证据的 `resume_loop` 时，Host 将发现持久保存，恢复普通 Loop。Agent 在 fresh state 中选择或创建后续 Case；Ledger 接受后，Host 才更新当前 Case，保留前后关联。没有可信续办关系的多个 Case 回执仍视为绑定冲突；不取最后一个 Case 掩盖冲突，也不改写已关闭 Case 的历史验收。

Automation runner 与事件投影使用相同的确定性 checkpoint reducer；该 reducer 复用通用 Case 关联算法并保留旧 v1 持久格式，升级不丢失待续办发现。已完成交付的 checkpoint 直接恢复结果，不重复 Git turn。Ledger 回执和收尾结果事件本身就能更新恢复状态，不依赖最终 `result.json` 或后续 checkpoint 事件一定落盘。Coordinator 将恢复状态保存到活动执行，下一 Run 沿同一 thread 继续；每轮 prompt 都从最新 checkpoint 和 fresh canonical snapshot 生成。Host 恢复状态不代替 Case facts，也不扩大用户授权。

正常结束通知与启动恢复共用一个结果消费入口。结构有效性、业务等待与技术失败分别表达：`needs_human` 保留人的决定，`external_wait` 保留依赖与恢复条件，`resume_loop` 恢复普通执行，`failed` 进入技术恢复。UI 使用同一收尾契约解释消息状态。用户结束执行仍保留未完成义务，不等同于 Case 完成或远端待办完成。

## 自由 Chat 会话

自由 Chat 使用 `kind=chat` 的独立 Desktop session。每个 session 在首条消息提交时固定写入 `local_project_id`、Product Workspace 引用、规范化项目根、标题、创建/更新时间和非 ephemeral `thread_id`；它不携带 `task_id`、`feedback_id`、Case binding、Runtime context、task thread lease 或 Automation lane。一个 Chat session 只绑定一个工作区，改变工作区必须创建新 session。

Store 对 Chat 持久化以下状态：

- session metadata、Codex thread binding、最近 turn id 与 `draft/running/waiting_approval/interrupting/completed/interrupted/failed` 状态。
- transcript 消息、Composer 草稿、选中会话和每会话滚动锚点。
- 启动、恢复、失败与 thread recovery 诊断摘要；不持久化逐 token delta 或完整命令输出。
- 首条消息的幂等提交键，以及每次 turn 的稳定 request id，防止 Renderer 重试产生重复消息或 turn。

`ensureProjectSession` 不再为任意项目制造会进入 Chat 列表的默认 session。Automation Coordinator 显式创建 `automation-task` session；Chat Coordinator 只列出 `kind=chat` 且归属完整的 session。旧的无 `kind` 默认会话保持不可见，除非迁移证据能证明其确属自由 Chat；不能依据“项目第一个 session”推断归属。

应用启动恢复 session、消息、草稿和 thread binding。Store 中处于活动状态但 main process 没有对应活跃 turn 的记录原子改为 `interrupted`，原因标记为应用退出或进程丢失；系统不自动重放用户输入。下一条消息先执行 `thread/resume`。瞬时 resume 失败保留原绑定进入可重试恢复；只有 app-server 明确确认 thread 永久不存在时才建立替代 thread，并保存原 thread id、替代 id 与原因。

删除 Chat session 使用单一 main-process mutation。非活动 session 删除其本地 metadata、消息、草稿、turn refs 和 thread binding；活动 session 先发出 `turn/interrupt` 并等待 completed/interrupted/failed 终态，再执行同一删除。interrupt 或 Store mutation 失败时不删除任何本地部分。当前 app-server adapter 没有已验证的 thread 删除契约，因此删除只声明移除 ArcOrbit 本地记录与恢复能力，不声明擦除 Codex 自身持久化数据。

## 共享 Codex Conversation 层

`codex-app-server-adapter` 的通用职责形成可复用的 Codex Conversation 层：

- 启动并 initialize app-server stdio client，绑定规范化 project root。
- 以 `thread/start(ephemeral=false)`、`thread/resume` 和 `turn/start` 管理 thread/turn 生命周期，并在首个 turn 前通过 `onThreadBound` 持久化 thread id。
- 归一化 Agent message、reasoning、tool、file change、command、token usage、error、turn started/completed 与 thread recovery 事件。
- 以 `turn/interrupt` 停止当前 turn，并对活动 turn、client close 与进程异常给出可恢复终态。
- 处理 command single-flight、workspace roots、sandbox、approval policy 和用户 approval request。

### 显式 Agent 权限配置

Desktop Store 的 `settings.codex.yolo_mode` 是当前设备统一布尔开关，缺省或非法存量值归一化为 false，保存拒绝非布尔值。共享 ChatCoordinator 在消息接受时从当前设备设置捕获该值；Idea/Release 的私有会话 Store 不充当权限设置源。DesktopRunManager 在 Run 启动时捕获并保存 `yolo_mode`，以 `--yolo` 或 `--no-yolo` 传入独立 CLI，后者不读取 Desktop Store。终端接力在启动时捕获当前设备设置。

共享 adapter 统一将显式开启映射为 `approvalPolicy: never`，thread start/resume 的 `sandbox: danger-full-access` 和每次 turn/start 的 `sandboxPolicy.type: dangerFullAccess`。显式关闭时恢复 `on-request` 与场景显式沙箱（Idea 为 readOnly），无场景沙箱时使用 workspaceWrite、当前项目 writableRoots、无网络。每轮重新传递策略，避免 thread 复用或重启保留此前全权限。直接 adapter 调用可用布尔 `yoloMode`；未提供时保留调用方既有策略。单独 `approvalPolicy: never` 仍只是拒绝审批，不等价于 YOLO。终端接力开启传入 Codex `--dangerously-bypass-approvals-and-sandbox`，关闭显式传入常规审批和 workspace-write。

此开关仅控制 Codex 执行策略；动态业务工具仍在原 main-process provider 中核对授权和业务确认。停止、同线程恢复、场景 Skills 与可信 ledger 入口保持既有所有权。权限配置不能绕过宿主托管策略。协议依据为本机 `codex app-server generate-ts` 的 ThreadStartParams、ThreadResumeParams、TurnStartParams 与 SandboxPolicy；调用覆盖见 `arckit/cases/evidence/arcorbit-yolo/contract.md`。

### Codex Model / Level 接口调查（2026-09-05）

Codex app-server 提供 `model/list`，Level 对应 reasoning effort。请求在 `initialize` 响应及 `initialized` 通知之后发出，接受 `cursor`、`limit`、`includeHidden`；响应为 `data` 与 `nextCursor`。每个模型提供执行用 `model`、展示用 `displayName`、`supportedReasoningEfforts` 和 `defaultReasoningEffort`。级别选项包含 `reasoningEffort` 与说明，不能用一个固定全局 Level 枚举替代模型自身清单。默认查询只包含 picker-visible 模型；隐藏模型并不等于不存在。

本机 `codex-cli 0.153.4` 的 `app-server generate-ts` 产物确认上述契约；`TurnStartParams` 的执行参数是 `model` 和 `effort`，两者均可覆盖当前及后续 turn。生成的 `ReasoningEffort` 为字符串。证据来源包括 [OpenAI app-server 文档](https://learn.chatgpt.com/docs/app-server#list-models-modellist)，以及本机生成的 `v2/ModelListParams.ts`、`v2/ModelListResponse.ts`、`v2/Model.ts`、`v2/ReasoningEffortOption.ts` 和 `v2/TurnStartParams.ts`。

实际探测采用 ArcOrbit 的 `JsonRpcStdioClient` 启动 PATH 中的 Codex，只执行握手和清单查询，没有创建 thread 或模型 turn。查询参数为 `limit=2`、`includeHidden=false`，后续页使用前页游标；共返回四页、七个模型，末页游标为空：

| model | supportedReasoningEfforts | defaultReasoningEffort |
| --- | --- | --- |
| gpt-6-astra | low, medium, high, xhigh, max, ultra | medium |
| gpt-5.6-sol | low, medium, high, xhigh, max, ultra | low |
| gpt-5.6-terra | low, medium, high, xhigh, max, ultra | medium |
| gpt-5.6-luna | low, medium, high, xhigh, max | medium |
| gpt-5.5 | low, medium, high, xhigh | medium |
| gpt-5.4-mini | low, medium, high, xhigh | medium |
| gpt-5.3-codex-spark | low, medium, high, xhigh | high |

这是该版本和本机 Codex 上下文中的观察结果，不是产品内置清单，也不证明所有账户、provider 或安装版本均能执行这些模型。用户指定的 ArcOrbit 默认值 `gpt-6-astra / high` 存在于本次清单；它不同于清单推荐的 `medium`，不能被服务端推荐值静默替换。沙箱内首次探测在握手前退出，获授权在沙箱外重试成功；该结果不能归因为 API 不存在。

### Codex 配置与清单执行契约

`src/codex-model-settings.mjs` 统一定义 Desktop 默认 gpt-6-astra / high 与逐字段归一化。Desktop Store 独占 `settings.codex.chat.{model,reasoning_effort}` 和 `settings.codex.automation.{model,reasoning_effort}` 两组控制事实；读取旧版平铺字段时把有效值一次性归一化到两组，已有场景化字段按场景保留。保存 patch 验证文本类型、1–200 字符、无控制字符并 trim，未知模型和级别保留；更新一个场景或无关设置不清除另一场景的有效值。不写用户全局 Codex config。

`desktop-run-manager.listCodexModels` 在主进程解析当前 executable 和 PATH，并读取保存的代理 context。无参数 IPC `arckit:list-codex-models` 只调用该方法；Renderer 不提供 method、argv、cwd、environment 或凭据。`src/codex-model-catalog.mjs` 通过既有 `JsonRpcStdioClient` 创建独立 app-server，只执行 initialize、initialized、model/list，从不创建或恢复 thread。全查询超时 10 秒，每页请求 100 项，最多 50 页和 1000 个模型，检测游标重复及畸形页；只有分页完成才发布清单，任何失败均丢弃部分结果。finally 关闭 client；原始 stderr 不进入 Renderer，只投影固定非敏感恢复说明。

Renderer 的 `codex-settings-form.mjs` 为 Chat 与 Automation 两组配置提供可编辑 datalist，分别按模型更新 Level 候选并保留当前输入。清单与保存有独立反馈，打开周期和查询序号隔离过期响应；清单不成为设置事实源。“保存 Codex 配置”写四个场景字段和统一 YOLO 开关；“保存并同步”包含四字段、YOLO 开关和既有任务源/代理草稿。查询使用保存值而非代理草稿。

Chat session 与未发送草稿持有自己的 `model` / `reasoning_effort`，新建时继承 `settings.codex.chat`。Composer 使用原生 select，Model 来自既有清单，Level 依所选模型的 reasoningEfforts 投影；保存值不在清单时补入当前值，清单不可用仍保留配置。切换 Model 时若旧 Level 不兼容，选择可用的 medium 或首项。Composer 通过既有 typed Chat IPC 保存当前选择；发送被接受时 ChatCoordinator 捕获不可变配置快照，并作为 `model` / `reasoningEffort` options 提交共享 adapter，之后对同一 session 的编辑只影响后续 turn。session、thread 和配置是独立字段，改变配置不替换 thread。DesktopRunManager 在每次 Run 启动读取并固定 `settings.codex.automation`，将实际选择记录在 Run 的 `model` / `reasoning_effort`，通过 `--model` / `--reasoning-effort` 传至 CLI；显式调用参数仍优先于 Desktop 偏好。state-driven runner 持续复用启动 options，直至该 Run 结束，包括后续轮次和收尾。独立 CLI 不读取 Desktop Store。

共享 adapter 每次 turn/start 使用 `model` 和 `effort`，不通过替代 thread 实现配置变更。账号设置只改变新 Chat 会话与新 Automation Run 的默认值；Composer 只改变对应 Chat 会话后续发送。正在执行的 turn/Run 保持已提交参数，Chat 与 Automation 之间没有配置回写。交互式 CLI 接力继续 codex resume 原 thread，按接力启动时的 YOLO 开关显式设置审批和沙箱。清单成功不是执行授权，模型不支持、账户限制或执行失败仍走既有恢复路径。

行为证据由 `test/codex-model-settings.test.mjs`、`test/desktop-store.test.mjs`、`test/desktop-run-manager.test.mjs`、`test/chat-state-coordinator.test.mjs`、`test/chat-coordinator.test.mjs`、`test/codex-settings-electron.test.mjs` 和 `test/codex-app-server-adapter.test.mjs` 覆盖旧配置迁移、场景隔离、持久化、完整分页及失败、Composer 草稿保持、turn/Run 参数固定、参数贯通和同 thread 连续性。实际本机清单证据限于前述版本与上下文，不外推为其它账户、安装或 WSL transport 已验证。

2026-09-05 验证：完整 ArcOrbit check 在授权执行环境为 585 passed、26 skipped、0 failed；新增真实 Electron 设置页行为测试通过，覆盖候选、草稿、保存恢复与失败重试；补充可信查询上下文测试后的定向套件 24 passed、0 failed。本机新清单实现只读查询返回 7 个模型，Astra 支持 high。沙箱内两个既有 Electron 进程被终止及 Codex 查询不可用分别经授权重跑确认，未作为功能成功证据。

### Windows Codex executable 边界

Windows Desktop 对 Codex executable 使用单一、可验证的解析结果。常规检查中，显式 `ARCORBIT_CODEX_BIN` 优先，其后是 `PATH` 中的原生 `codex.exe` 或 npm `codex.cmd`、`%APPDATA%\npm\codex.cmd`、官方 standalone installer 使用的 `%USERPROFILE%\.local\bin`，最后是 Codex Desktop 在 `%LOCALAPPDATA%\OpenAI\Codex\bin` 准备的 versioned per-user runtime 和无版本 fallback。安装、更新或显式迁移完成后的 fresh discovery 临时把 standalone 候选置于首位，以验证 ArcOrbit 已实际切换到受管理 executable；其它候选仍按常规顺序作为失败回退。每个候选必须先通过 `--version`；不可访问的商店 package 目录、缺失文件和启动失败候选只形成诊断，不得被保存成 ready binding。

`codex.exe` 直接启动。`.cmd` 通过 Windows PowerShell 5.1 可执行的静态脚本启动，命令路径与参数数组分别经环境变量传递；JSON 数组必须保持为 PowerShell object array，不能先通过 array subexpression 强制转换成单个字符串。版本探测、Setup Readiness 的认证命令和 App Server 启动都遵守同一参数边界，使 `login status`、`login --help`、`app-server --stdio` 等多参数调用保持独立 argv。Setup Readiness 与实际 Chat/Automation 共用同一 resolver，避免版本检测成功而后续子进程启动失败。

仅安装 Codex Desktop、未安装独立 CLI 时，ArcOrbit 可以复用已经落到用户可访问本地目录且通过版本探测的 Desktop runtime。该 fallback 是对已验证本机布局的兼容层，不把 OpenAI 未承诺的固定路径当成协议；找不到可运行候选时必须保持 `CODEX_UNAVAILABLE`，不得扫描后直接执行访问受限的 `Program Files\WindowsApps` binary，也不得在 Runtime 内静默安装 CLI。

Runtime 与 Chat 复用上述 transport 和基础事件，不复用语义 orchestration。State-driven Runtime 继续在其上叠加 `$using-arckit` prompt、`arckit-agent-loop-result/v1` output schema、Project/Case fresh snapshot、trusted ledger、Gap Loop、Automation lease 和 closeout。Chat Coordinator 直接提交用户文本，不设置 Agent Loop output schema，不调用 state-driven runner、Agent orchestrator、trusted ledger 或 Automation Coordinator。

现有 adapter 实例只支持一个活动 turn 并固定绑定一个 project root。Chat Coordinator 因此按活动 Chat session 懒创建 adapter owner；同一 session 串行 turn，不同 session 与不同项目使用独立 owner。owner 空闲或应用退出时可以关闭 app-server client，下一次通过持久 `thread_id` resume。自由 Chat owner 独立；关联待办的 Chat 与 Automation 使用同一 task/thread lease，执行者可以变化但持久身份不变。

通用事件先进入 `Codex Transcript Projector`。该 projector 只产生用户消息、Agent 正文、非空折叠 reasoning、工具活动、权限请求、错误、interrupt 与 token usage 等中性消息。Renderer 的 `Conversation Surface` 是这些中性消息唯一的 DOM、Markdown、代码复制、reasoning、工具/权限、流式更新、滚动锚点和“回到最新”实现；Chat 与 Automation Workbench 只提供各自的消息集合、Composer policy 与受限动作 handler，不实现第二套 message renderer 或 scroll controller。

Runtime Projector 在中性消息之外维护 Loop status、structured Agent result、ledger closeout、fresh-read 和 task control 语义。统一待办 Chat 把执行进展与结构化结果作为可折叠次级消息；诊断面继续保留完整证据。任何一方都不从另一方的 transcript 反推 session 类型、Case 或执行状态，共享呈现组件也不拥有 Automation lease、Chat owner、session 查询或 IPC 权限。

现有 approval handler 在 `on-request` 下直接接受请求，不满足 Chat 的用户可见审批语义。共享 Conversation 层使用异步 `approvalProvider` 把命令、文件变更和 permissions request 投影给 main-process Chat Coordinator；Coordinator 通过 request id 等待受限 Renderer 决定并返回 app-server 所需响应。窗口关闭、超时、session 不匹配或 Renderer 拒绝均 fail closed。Automation 可以继续使用自己的受监督 approval provider，但不能复用 Chat 的待决审批。

## Chat turn 数据流

1. Renderer 通过类型化 IPC 提交 `session_id + client_request_id + text`；main process 校验 session、工作区、空白输入、重复键和同 session 活动 turn。
2. Chat Coordinator 原子保存用户消息与 turn request，再创建或恢复对应 adapter owner。
3. `onThreadBound` 在 `turn/start` 前把 thread id 写入同一 session；持久化失败时不开始 turn。
4. app-server 事件经通用 projector 更新内存投影，并只在语义消息边界、人工控制、错误和 turn 终态持久化。
5. main process 将同一消息 item 的 raw delta 合并为有界 `chat.message.changed` 局部投影，payload 携带该 item 最新的公开消息形态；Renderer 只把局部投影合并到当前选中 session，不读取 raw JSON-RPC，也不为流式更新重新拉取 snapshot。非流式 session/message 边界使用失效通知，Renderer 以 single-flight + trailing refresh 合并读取最新 session snapshot。
6. turn completed/interrupted/failed 后，Coordinator 持久化终态并释放该 session 的活动 owner；下一个用户输入复用同一 thread。

Chat 消息采用与 Run message 相同的稳定角色、actor、kind、content、status 和时间字段，但归属键为 `session_id/thread_id/turn_id/item_id`，不伪造 `run_id/task_id/round_index`。流式 delta 更新同一 item；应用异常时允许丢失尚未形成语义边界的瞬时字符，但保留已提交用户消息、thread binding 和最后持久消息。

Renderer 的 Chat 控制面与流式数据面分离。会话选择、创建、删除、审批、错误和 turn 终态可以改变结构，进入可合并的 snapshot 刷新；当前 session 的流式消息只更新稳定 message id 对应的消息节点，不重建会话列表、项目选项或完整 transcript。后台 session 的流式投影不改变当前页面，也不触发 snapshot。Conversation Surface 以调用方提供的 session context 隔离“跟随最新”、detached 阅读位置与待执行自动滚动；切换 context 先保存原 session 状态并使其未执行 frame token 失效，再恢复目标 session 状态，首次进入才默认跟随最新。`wheel/touch/pointer/key` 用户意图立即撤销当前 session 待执行的自动跟随，此后该 session 的流式渲染不得写 `scrollTop`，直到用户回到底部或显式点击“回到最新”。

### Acceptance Feedback Record 与独立队列

Desktop Store 持久化 `acceptance_feedback_items`，它与远端任务 snapshot、普通 pending queue 和 `active_executions` 分离。每条记录至少包含稳定 `feedback_id`、原始反馈、创建/更新时间、状态、来源 project/task/completion/run/case、local project、task session、Codex thread、ready 时间、当前 run、新 Case、最近进展、证据摘要、阻塞原因和幂等提交键。状态只允许 `queued`、`running`、`awaiting_human`、`blocked`、`resolved` 和 `cancelled`。

创建流程先以幂等键原子写入反馈记录，再向来源 task session 追加带 `feedback_id` 的 user message。任一步重试都按同一键返回现有记录，不重复消息或 Run。来源任务必须是 completed 或 accepted，并且项目、工作区、session 与 thread 引用完整；创建反馈不调用任务源状态更新。

反馈执行复用来源待办的 task session 和持久 Codex thread，但启动新的 Run。该 Run 的 Runtime context 携带 `kind=acceptance_feedback`、`feedback_id`、source task/run/case/completion refs；fresh `$using-arckit` turn 从反馈原文创建新的 Case，并把新 Case id 回写反馈记录。旧 closed Case 只作为证据引用，不重开、不变更。反馈 Case resolved、Git closeout 完成后，反馈记录进入 resolved；它不触发来源待办的完成写回。

普通待办队列与验收反馈队列各自派生 ready 项，并按规范化本地项目身份分入 workspace lane。每个 lane 的 execution arbiter 只在该 lane 没有活动执行时比较两个队首的 `ready_at`，再以来源 lane 和稳定 id 打破平局；选中反馈时获取 workspace 与 task thread lease，并把记录原子推进为 running。租约冲突只保留 queued/blocked 进展。当前执行不被抢占，两条队列也不互相改写排序字段。

Automation Supervisor 以稳定 `lane_id=local_project_id` 管理 workspace lane，并最多允许三个 lane 同时拥有活动 Runtime/CLI owner。多个远端项目映射到同一 `local_project_id` 时共享一个 lane；本地项目身份来自规范化项目根，不能由 Renderer 提供任意路径。全局 dispatch mutex 只负责从空闲 lane 的候选队首中确定性建立租约和填满并发名额，不把不同 lane 的 Runtime 生命周期串行化。

Automation Store 使用 `active_executions` 映射保存每个 lane 的唯一活动执行。每项包含随机生成的稳定 `execution_id`、lane/local/remote project 与 task 组合身份、执行来源、session/thread/Run、Case binding、phase、恢复与三个完成检查点。Store schema 从旧版单 `active_task` 升级时，把该对象无损迁移到其 `local_project_id` 对应 lane；无法恢复 lane 身份时保留为 global recovery，不猜测工作区。首次持久化新 schema 后不再写回 `active_task`。

Automation Snapshot 分别投影 `todo_queue`、`acceptance_feedback_queue`、各自计数、`active_executions` 数组、每 lane 队首和全局并发占用。completed/accepted 任务投影 `acceptance_feedback_items` 摘要，Renderer 只消费这些结构化字段，不从 transcript 或 Case 文本反推反馈状态。停止、介入、恢复、CLI 接力和审批类 mutation 必须携带 `execution_id`；main process 再校验 task、lane、session、thread 与 Run 归属，页面选择或裸 task id 不能充当执行授权。应用重启从 Store 恢复未终结反馈和活动执行，对 running 记录核对 Run、workspace/thread lease 和 Case 后按 lane 恢复、阻塞或重排队，不能丢弃用户原文。

### 统一消息投影

Run Projector 把 Runtime、Agent、工具与 operator event 归一为 `desktop-run-message/v1`。消息至少包含稳定 `id`、`role`、`actor`、`actor_label`、`kind`、`content`、`status`、时间、`run_id`，并可携带 `round_index`、`task_id`、`thread_id`、`turn_id` 与 `item_id` 作为诊断归因。schema-bound Agent 输出额外携带 `structured_data`，其中保存原始 schema version、解析后的原值和原始文本。Renderer 只按时间读取消息，不按 Run 建立平行 transcript，并把消息进一步投影为 `loop-status`、`reasoning-disclosure`、`agent-message`、`structured-result`、`tool-activity` 或 `user-message` 六类可见行。

流式 Agent 和 reasoning delta 通过稳定 item/turn 消息 ID 更新同一个内存对象。Reasoning summary 可以是字符串或数组；Projector 只提取其中由 Codex 提供的非空文本，流式时标记为展开态，`item/completed` 后标记为默认收起态，空数组、空字符串和空白内容不创建消息。命令、文件变更和其他工具 item 使用 `item_id` 稳定标识，started、completed 与 failed 更新同一条 `tool-activity`；output delta 只进入运行证据和活动摘要，不形成逐块消息。`item/completed`、Agent Loop result、Runtime round、Gate、ledger、compaction、warning、error 和 operator input 形成可持久化的语义消息边界。

Agent message delta 若形成带 `schema_version` 的 JSON 对象，Projector 将其识别为 structured result，并在完成时同时保存解析对象和未经改写的原始文本；该文本不再作为普通 Agent message。`arckit-agent-loop-result/v1` 和 `arckit-task-closeout-result/v1` 的 Runtime 语义事件仍以其原始 `summary` 字段产生独立正式 Agent 消息。Renderer 的 schema viewer 只选择并标注原始字段值以建立可扫描层级，未知 schema 使用通用树与原始数据展开，不生成替代 summary，也不修改上游 payload。

Renderer 的工具摘要是展示投影，不修改上游消息、Agent 上下文或 Runtime 证据。读取类从结构化 action 或命令中提取相对文件路径并显示“读取 <path>”；编辑、搜索、构建和测试显示稳定动词、目标及完成状态。无法可靠分类时显示工具名和有界目标，不回退渲染完整 `content`、`detail`、aggregated output 或协议 payload。

Conversation Surface 接受统一的 presentation message 列表。Chat 的 message kind 直接进入该列表；Automation 在进入组件前只保留 `user`、`agent`、`reasoning`、`tool`、`approval` 与 `error`，待办 Chat 显式启用折叠执行进展，其他普通 Chat 仍过滤 Runtime 专属种类。过滤基于结构化 kind/type，不解析自然语言正文。共享组件负责同一套事件绑定和浏览状态，consumer 只通过显式 callback 处理 copy、approval、external link、retry 和 jump-to-latest。

Conversation Surface 的布局边界由 consumer 父视口决定。Chat view、右栏 grid item、transcript、消息、Markdown 内容与代码块形成连续的 `min-width: 0` 收缩链，祖先容器不采用消息的最小固有内容宽度。JSON、代码和表格查看器限制在消息可用宽度内；代码查看器同时限制高度并以自身 `overflow: auto` 承担横向与纵向滚动，页面与 transcript 不接管其横向 overflow。

### Automation 执行全貌投影

Run Activity 保存 append-only 的 `gap_rounds` 摘要。`runtime.session_round.started` 以 `run_id + round_index` 建立一轮并记录开始时间；`runtime.round_selection` 写入 selected gap id、goal 与 comparison summary；`runtime.agent_loop.completed` 写入 Agent 自然语言工作摘要；`runtime.round_closeout` 写入 trusted accepted status、accepted outcome、Case/Project revision 与结束时间。未收到 closeout 的 round 保持 running、awaiting_human、interrupted 或 failed，不由 Renderer 猜测 accepted。

Workbench 以 task session 内全部 Runtime runs 的结构化 activity 生成一个只读 `AutomationExecutionSummary`：

- `started_at` 取该 task session 最早 Runtime run 的开始时间；活动执行的 `ended_at` 为空并以当前时间持续计算，最终状态取最后一个终态 run 的结束时间。
- `elapsed_ms` 是 `started_at → now/ended_at` 的墙钟时间，不使用模型、命令或各 Run duration 求和替代。
- `gap_count` 等于稳定去重后的 `gap_rounds` 数量；repair、compaction、人工输入、Chat turn 与 Git-only closeout 不创建 gap round。
- `gaps` 按 run 开始时间与 round index 排序，显示 stable key、Gap id/goal、Agent 工作摘要、当前状态和 trusted closeout 结果，并保留定位关联 Agent 消息所需的 run/round/turn refs。

该摘要只读取结构化 Run Activity，不解析 transcript 文案或 ledger Markdown。旧 activity 没有 `gap_rounds` 时允许从同一 activity 中仍保留的结构化 round selection/closeout message payload 做一次兼容投影；无法确认的字段显示“未记录”，不得用当前 selected gap 伪造历史轮次。

### Desktop State Kernel 与版本化投影

Electron main 进程中的 `Desktop State Kernel` 独占 Desktop 本地控制状态。Kernel 启动时读取并规范化一次持久 control snapshot，随后以单调 `state_revision` 持有当前 immutable state view；普通 query 不重新读取持久文件。所有 control mutation 进入同一串行事务边界，从同一 observed revision 计算 next state，原子持久化成功后才替换内存 view 并发布 change set。失败 mutation 不改变内存 revision、持久事实或订阅者状态。

Kernel query 只返回受限 projection，不暴露可变 Store 对象：

- `captureStateView()` 在一个 query 开始时固定 `{revision, state}`；该 query 的全部 overview、lane、queue、health、session 和 Run summary 派生都使用同一 view。
- `AutomationSnapshotQuery` 对同一 state view 只构造一次全局目录和 Run summary index，再以纯 selector 产生 workspace lane 投影；lane 不拥有 Store proxy，不读取磁盘，也不 `structuredClone` 完整全局状态。
- `ActiveRunProjectionQuery(run_id)` 优先读取 Run Manager 的内存 activity；只在进程恢复且该 run 不在内存时读取一个持久 detail。
- `HistoricalTranscriptQuery(session_id)` 是显式 evidence 查询，只加载目标 session/run 分区，不参与 Automation Control Snapshot。
- query 结果携带 `state_revision` 和必要的 domain/entity revision；相同 query key 在同一 revision 上可以复用有界缓存，但缓存不能成为控制事实。

成功 mutation 发布 `desktop-state-change/v1`，包含 `state_revision`、`domains` 和稳定 `entities`。change 只描述失效或受限 patch，不携带 token、凭证、完整 Store、历史 transcript 或 raw Runtime event。订阅者按 revision 单向采用；收到晚到 revision 时忽略，发现 revision 跳跃且缺少可合并 patch 时读取一次对应 detail/full snapshot 建立新基线。

`run.activity_changed` 投影为 `run.activity.patch/v1`，携带 `run_id`、`base_revision`、`revision`、受限 changed fields、message upsert/removal 和稳定 owner。Run activity revision 独立于 Desktop control `state_revision`，不能用一个 revision 推断另一个状态域。Renderer 通过严格 single-flight 队列串行采用 patch；新 delta 到达时只更新 pending latest revision，不创建重叠 Snapshot。Renderer 仅在当前 Command Center/Workbench owner 与 `run_id` 匹配时采用 patch；隐藏页面、不相关 Run 和旧 owner epoch 直接忽略。

### 分层持久化与刷新

每个 Run 只维护一个紧凑 `messages.jsonl` 消息记录、一个收束后的 `activity.json` 投影和一个错误专用 `stderr.log`。Desktop 不再同时复制完整 stderr event stream 与 JSON wrapper，也不创建 `raw-events.jsonl`。`messages.jsonl` 允许同一消息 ID 出现状态更新记录，读取方以最后一条为准；它不保存逐 token、逐字符或命令输出 delta。

Desktop control snapshot 只保存恢复执行与用户配置所需的有界控制事实，不内嵌 Chat/Automation 历史消息、完整 Run activity、Task 列表或远端 section cache。当前物理格式为 Store v17：`desktop-store.json` 保存 `desktop-state-partitions/v1` manifest 和 control state，session messages 保存为 `desktop-session-messages/v1` 分区，Task Projection 保存为 `desktop-task-projection/v1` 分区，Run evidence 继续按 run 分区。manifest 通过 partition ref 指向已提交 generation；写入先落新分区、最后原子替换 control manifest，失败时删除未提交分区并保持旧 manifest 可恢复。旧单体 Store 在首次启动时一次性迁移，不保留两个可接受 mutation 的长期双写 Store。

Desktop 仍实时解析 Runtime stderr 以维护内存中的 activity、Token、耗时与控制状态，但 IPC 只发送合并后的 activity patch。单次 delta 不触发独立 IPC、control snapshot 写入、磁盘 append 或 DOM 节点；Chat 的合并流式投影同样是 session-scoped patch。Run/Chat turn 结束、错误、人工控制和语义消息完成时立即刷出必要 evidence；进程异常时允许丢失尚未形成语义边界的瞬时 delta，不影响 canonical Case/ledger 恢复。

`run.activity_changed` 是携带 `run_id` 和 revision 的局部 change，不是全局应用失效信号。Renderer 只更新当前目标 Run 的 Automation projection；正常连续 revision 不调用 Automation、Platform、认证、Chat 或 Work Snapshot，revision gap 也只读取目标 Run activity snapshot。首次进入 Automation owner、结构化 control change、恢复或显式全局一致性动作才调用 Automation Snapshot；响应只更新 Automation state，并分别调用 `renderCommandCenter` 或 `renderWorkbench`。全局 `render()`、隐藏页面 DOM 和 route authentication 不参与 activity 节奏。Run started/finished、人工消息、command result 和 Automation 控制事实变化继续发布对应 domain change，因为这些事件可能改变导航、队列、恢复或跨页面状态。

Run 查询采用 summary/detail 分层，raw evidence 与控制面读模型不能共享全量加载路径：

- `RunSummaryProjection` 随 Run 创建、完成和 ledger command result 更新，持久化状态、起止时间、消息数量、Token 汇总及模型/命令耗时；它不包含 messages、timeline、controller frame、结构化结果、命令输出或完整 activity。
- Automation Control Snapshot、最近完成项关联与 usage baseline 只读取 Run metadata 和 `RunSummaryProjection`。该查询不打开历史 `activity.json` 或 `messages.jsonl`，成本只随有界 summary 数量增长。
- 每个活动执行按稳定 `run_id` 单独读取自己的 `ActiveRunProjection`。正常流式运行直接返回内存 activity；重启恢复对每个 lane 至多读取一个 Run 的持久 activity/detail，不扫描历史 Run。
- Automation Coordinator 的人工介入、验收反馈来源绑定、CLI handoff、recovery feedback、detached completion、canonical Case 对账和 same-thread closeout 都通过稳定 `run_id` 读取单个 Run detail。项目级 hydrated `listRuns` 不属于控制路径；它只保留为旧 adapter 的兼容 fallback 和 Renderer 显式历史 transcript 查询。
- Workbench 历史审查和 task session transcript 是显式 detail 查询，按目标 run/session 加载 activity 与消息；打开一个历史对象不能隐式水合所有 Run。
- 旧 Store 中没有 summary 的已完成 Runtime Run 在窗口创建前执行一次有界 warmup。warmup 最多读取最近 20 个 `activity.json`，逐项让出事件循环，不读取 `messages.jsonl`，并一次写回 summary index；单个损坏旧 activity 只缺失该样本，不阻止 Desktop 启动或 detail 恢复。

`RunSummaryProjection` 是可重建的查询投影，不是 Runtime Kernel 状态或 canonical ledger。summary 缺失、warmup 失败或 UI 未读取 detail 都不能改变 workspace/task/thread lease、每 lane 单 active execution、全局并发上限、Gap Loop、trusted ledger、fresh-read、human Gate、恢复、same-thread closeout 或远端完成判定。Kernel 控制路径继续使用权威 Store、Run detail、Runtime result 与 Project/Case State；查询优化不得从 summary 推断 Case、handoff 或完成状态。

## Codex Thread 边界

Automation Store 以本地项目身份和远端项目/任务组合身份为键保存唯一 `thread_id`、绑定状态、最后 turn、最后压缩检查点与更新时间。首次 `thread/start` 使用非 ephemeral 模式；Desktop 必须在首个 `turn/start` 前持久化返回的 id。Run Manager 为每个活动执行持有 workspace lease 与 task thread 单 owner lease，阻止同一工作树或 thread 被 Runtime、CLI、重复恢复并发使用；不同 workspace lease 可以同时存在。

进程重启时，Run Manager 把已持久化 `thread_id` 传给 Runtime；Codex adapter initialize 后先执行 `thread/resume`，再 fresh-read Project/Case State 发起下一 turn。瞬时 resume 失败保持原绑定进入 recovery；只有 Codex 明确确认 thread 永久不存在时，才记录可审计的 `thread_recovery_fallback` 并从 canonical state 创建新的持久 thread。canonical facts 不足时暂停并要求人工介入。

当前 turn 的 trusted ledger snapshot receipt、revision、candidate catalog 与授权覆盖 thread 中冲突的旧事实。首个 turn 携带完整待办意图；后续 turn 只携带任务标识、当前增量、fresh snapshot 投影、授权与输出契约，不重复历史 prompt、状态正文或旧报告。每轮启动时 Desktop 展示 persisted catalog；Agent result 到达后展示其 persisted/fresh comparison trace 与 selected gap，Runtime 不重新排序。写回后 Desktop 先展示 ledger `round_closeout`，再展示 post-commit `fresh_read` receipt；Runtime 不自行生成这两者的 canonical 语义。Completion Review 是唯一显式语义自查；Case resolved 后的 Git closeout 仍复用同一 thread，但只允许 commit/no-op，不再验证、编辑或修复。

每次成功 ledger 写回后、下一 gap 前，Coordinator 读取最新请求的 `inputTokens / modelContextWindow`。达到 80% 且上一个 Agent turn 后尚未压缩时，调用同一 thread 的 `thread/compact/start`，等待压缩完成并保存 checkpoint，再继续 fresh-state loop。累计 Token 只用于观测，不触发压缩或停止。

Automation 的 schema-bound Agent 输出具有独立于上下文 Token 占用的字符健康边界。结构化结果最多累计 1 MiB，其他 Agent 正文最多累计 8 MiB，任意连续尾部空白达到 64 KiB 时视为异常生成。adapter 在 `item/agentMessage/delta` 和 `item/completed` 两条路径持续计算累计字符与尾部空白；触发边界时立即向当前 thread/turn 发送 `turn/interrupt`，返回带观测值、阈值和修复要求的 typed error。该熔断不依赖 app-server 是否开放 `max_output_tokens`，也不等待 80% context compaction 门槛。

进入持久 Automation thread 的新 turn 前，adapter 通过 `thread/read` 检查单个历史字符串和尾部空白。发现超过 8 MiB 或 64 KiB 连续尾部空白的首个 Turn 时，在 `turn/start` 前调用 `thread/revert(beforeTurnId)`，删除该 Turn 及其后续失败重试，再次读取验证健康；thread id、workspace 文件和 task binding 保持不变。预检或回退失败时进入 `thread_history_repair_failed`，只允许人工阻塞处置，不执行确定性盲重试。Responses 返回的 `input[n].content[m].text string too long` 被分类为 `codex_history_item_too_large`，保留 input/content index、实际长度和最大长度。

Run event 只保存最长 256,000 字符的文本预览；`item/completed` 不得以完整正文覆盖流式截断结果。截断事件同时保留原长度和截断标记，运行投影记录 `agent_output_guard` 或 `thread_history_repaired` warning，不在 activity、messages 或日志中复制超长原文。合法 schema-bound 结果继续通过独立结构化 Runtime result 保存解析语义。

## 命令单飞与等待

Codex adapter 对需要批准的 command 以规范化 `cwd + command` 建立进程内指纹。`cmake --build` 的并发度参数不参与指纹，因此同一 build tree 与 target 的 `-j4`、`-j2` 或 `--parallel` 仍视为同一活动构建。指纹从批准开始保持到对应 command item 完成或 turn 结束；相同指纹仍在执行时，后续请求被拒绝并产生 `duplicate_command` 软异常，不启动第二个进程。

命令开始、输出、完成与耗时通过现有 app-server item 事件持续投影。模型不需要通过重新启动同一构建或测试来确认进度；被抑制的调用可以观察当前活动 command 的 item ID、开始时间和已有输出。不同命令、不同工作目录以及前一命令完成后的再次执行不受影响。

## Token Usage 投影

`thread/tokenUsage/updated` 被归一化为可持久化的 `token_usage` 投影。每条快照至少包含：

- `thread_id`、`turn_id`、当前 round 与 lane。
- 逻辑总 Token、输入、缓存输入、非缓存输入、输出与 reasoning output。
- 最近一次模型请求的输入、缓存输入、输出和 `modelContextWindow`。
- 最新请求上下文占用比例与事件时间。

Lane 固定为 `agent`；gap 执行、Completion Review、finding 修复、compaction 和 Git-only closeout 用 stage 区分，不拆成多个 Agent lane 或 Run。Runtime 不保留旧 `controller`、`builder`、`verifier`、`delegated`、`commit` lane 的兼容分支。

app-server 的 `tokenUsage.total` 是 thread 累计快照。Projector 对每个 thread 只保留最新累计值，Run 汇总为各 thread 最新值之和，不累加每次 notification。Turn 用量通过当前累计值减去该 turn 首次事件前的 thread 基线得到；同一 turn 的重复快照只更新结果，不重复计数。

Workbench 默认展示 Run 级逻辑总量、缓存输入、非缓存输入、输出和缓存比例，再按 lane、round、turn 下钻。逻辑总量用于理解模型工作规模，缓存与非缓存输入必须分列，不能把缓存命中伪装成同等新增上下文成本。

Automation Snapshot 从同一本地项目最近 20 个已完成 Runtime Run 计算逻辑总量、缓存/非缓存输入、输出和耗时的中位数基线，排除当前活动 Run。Workbench 显示样本数与相对中位数倍数；该基线用于趋势判断，不因任务复杂度不同而自动得出浪费结论，也不作为执行门禁。直接 Codex CLI 的可比真实任务样本可以进入后续外部基准，但不会被 Runtime 伪造或从缓存比例推断。

## 时间投影

Projector 记录每个 round、模型 turn 和 command item 的开始、结束与持续时间。Run activity 汇总模型 turn 累计耗时与 command 累计耗时，并保留最慢命令的命令、工作目录、lane 和 turn；进行中的命令保持无结束时间，Workbench 以活动状态持续展示。Workbench 另以 task session 首次开始和最终结束计算完整墙钟时间，避免把模型/命令累计耗时误作用户等待的完整执行时间。该投影用于区分整体等待、模型思考、工具执行和外部构建等待，不通过额外模型调用轮询进度。

## 软异常

Runtime 保存可解释、非阻断的 `usage_warnings`。首批检测包括：

- 相同工作目录的等价 command 在前一实例完成前重复请求。
- 最近模型请求的输入接近模型上下文窗口。
- Agent transition 结构不合法或因 stale revision 被拒绝。
- 同一待办 Agent thread 的目标、授权或 canonical refs 发生异常漂移。

警告包含类型、lane、thread/turn 或 command item、检测时间和证据摘要。警告不改变 round outcome、Case resolution、`max_auto_rounds` 或 handoff，不触发基于固定 Token 总量的中断。后续治理可以基于历史分位数和直接 Codex CLI 基线增加趋势告警，但基线属于比较证据而不是执行门禁。

## Desktop IPC 与 Renderer

Preload 只暴露 Automation 与 Chat 各自的类型化查询和动作。Automation Snapshot 的活动执行和最近完成项携带 `session_id`；Run activity 携带 `token_usage` 与 `usage_warnings`。Automation 执行控制 mutation 要求稳定 `execution_id`，Chat mutation 要求明确 `session_id` 和适用的 request id；Renderer 不能传入 cwd、thread id、Codex executable、任意 method 或 shell command。Chat IPC 的 `select` 只持久化已验证 Chat session 的 `selected_session_id`，不改变草稿、thread 或 session `updated_at`。main process 从已验证 Product Workspace 解析项目根和权限边界。Renderer 不自行解析 raw JSONL、Codex JSON-RPC 或本地 Store，也不估算 Token。

`chat.snapshot` 返回授权范围内的自由 Chat 与待办 session、可见消息、草稿、活动状态和脱敏诊断摘要。`chat.changed` 是失效通知而不是状态真相；Renderer 收到后重新读取 snapshot。Chat 与 Automation 保留类型化 IPC；待办 Chat 输入由 main-process 统一会话边界按真实活动执行路由，Automation 控制仍解析并核对 execution id。

### Renderer Chat 状态协调

Renderer 使用单一 Chat 状态协调边界拥有本地 snapshot projection、当前 owner identity、Composer 草稿、失败重试身份、发送提交状态、owner epoch 和草稿持久化队列。页面级全局状态不保存这些字段的平行副本；DOM handler 只读取协调器投影并发出语义命令，不选择异步 freshness 原语、snapshot preservation flags 或持久化时序。

页面导航与 snapshot freshness 解耦。进入或重新进入 Chat 时 Renderer 先以协调器当前投影同步渲染 Chat 壳，再启动 owner-preserving background refresh；协调器公开有界的 refreshing/error 投影供页面显示同步状态。fresh 响应继续受 owner epoch 和 session identity 约束，失败只更新同步错误并保留当前会话、消息与草稿，不阻塞路由也不恢复上一个页面。

Owner identity 是以下互斥状态之一：

- `session owner`：包含已验证的 Chat `session_id` 及其固定 Product Workspace。
- `draft workspace owner`：`session_id` 为空，并包含首条发送将绑定的 Product Workspace。

选择会话、新建对话、切换草稿工作区、删除会话和首条发送属于 owner-changing transition。每次 transition 创建新的 owner epoch；只有同一 epoch 的响应可以采用 snapshot。重命名、停止、审批、已有会话发送和 background refresh 属于 session-scoped observation；响应还必须匹配发起时的 session owner，不能把旧 session transcript、状态、标题或错误投影到后续选择。

Snapshot adoption 由 transition 类型确定，而不是由调用点传入通用 flags：

- authoritative adoption 用于启动恢复、显式选择、删除结果和重置 owner 的刷新。
- owner-preserving adoption 用于 background refresh 与 session-scoped mutation，保留当前 owner 和 Composer 草稿。
- first-send adoption 接受新建 session owner，同时保留 IPC 在途期间输入的下一条草稿。

Composer 输入在协调边界内捕获输入时的 owner，并进入串行 debounce 队列。Owner-changing transition 在调用 main-process mutation 前 flush 已捕获的旧 owner 草稿；首发建立 session 后，非空在途草稿在同一 transition 内重新绑定并 flush 到新 session。持久化响应不参与 Renderer 投影，不能覆盖较新的 owner 或草稿。

Renderer Chat transition 的模型级测试以倒序完成覆盖会话选择、草稿工作区、background refresh、session mutation、首发 owner adoption、在途输入与 retry identity。测试同时验证调用点只使用语义命令，且不存在并行 Chat owner/draft 状态或调用点 preservation flags。

Intervention Workbench 展示当前任务 ID、task session 和 Run 边界，并把 session message 与各 Run 的 projected messages 按时间合并。Workbench 根容器使用受限视口高度和 `min-height: 0` 的三栏 grid；左右栏各自可滚动，中间栏由固定 header、`overflow-y: auto` 的 transcript 和固定 composer 组成，页面根不随 transcript 增长。

Renderer 在刷新前记录 transcript 是否位于底部阈值内。位于阈值内时渲染后滚动到最新；用户主动上滚时保留相对阅读位置并显示回到最新入口。Token Inspector 展示分项汇总、lane 明细、上下文占用和软异常。普通只读审查不创建消息；活动执行中的人工提交仅写入当前 task session 和当前 Run message projection，并进入当前活动执行的 steer 或 fresh continuation。completed/accepted 结果审查提交验收问题时走幂等反馈创建流程，追加带 `feedback_id` 的来源 task session 用户消息，并等待独立反馈队列启动新 Run。

## 交互式 Codex CLI 执行权接力

Automation Coordinator 为每个活动执行持久化可选 `case_id`、`case_binding_source=runtime_ledger`、`case_binding_run_id`、`case_bound_at` 和本地 `phase=cli_handoff`。只有目标任务 Run 已成功写入 trusted ledger，并由该写入结果返回唯一 `case_id`，才能建立任务到 canonical Case 的权威绑定。绑定只表达任务身份，不把 Run、Desktop phase 或 CLI 会话写入 Case State。Run 是可丢弃的执行实例，Case 是 Runtime、CLI 和重启恢复共享的语义事实。

`run.case_id`、activity 或 Controller frame 中的缓存字段、未经 ledger 接受的 Agent result、仓库里“唯一/最新/唯一可读”的 Case，以及 CLI 前后 Case 集合差都不是绑定证据。旧 Store 中只有裸 `case_id` 而没有绑定来源的记录按未绑定处理，并在对账时清除。一个任务 Run 若出现多个互相冲突的 trusted ledger Case ID，Coordinator 进入 `case_binding_conflict` recovery，不自行挑选其中任何一个。

Case control 支持两种互斥语义：`create_case` 创建并注册新的 active Case；`bind_closed_case` 为当前待办复用一个已完整覆盖工作的 closed Case。后者由 Agent 提供精确 `case_id`、observed `updated_at`、Case 源文件 SHA-256、coverage reason 与 evidence refs；trusted entrypoint 在 Project commit lock 内只查找该显式 ID，要求唯一文件、`status=closed`、`case_resolution.status=resolved`、时间戳和 digest 全部匹配。验证成功不修改 canonical Case，而是返回 `written=true`、`binding_kind=completed_case_reuse`、`changed_files=[]` 的幂等 case-control receipt；任何 stale、active、unresolved、缺失、歧义或 digest mismatch 均 fail closed。

State-driven runner 维护 `authoritativeCaseId`，仅从 Runtime context 或 accepted ledger receipt 更新。`round_result=done` / `next_responsibility=none` 若仍无该身份，stop reason 固定为 `case_binding_required`，且不调用 same-thread closeout。复用收据写入 Run activity 后才允许返回 completed；Automation 再从 append-only receipts 投影 `case_binding_source=runtime_ledger`。因此持久顺序为 receipt activity → task binding projection → closeout checkpoint → Work Sync completion，启动 detached reconciliation 可从第一步重建后续步骤。

首次 Runtime 启动不携带预选 `case_id`。Agent 根据待办意图、fresh Project State 和全部 active Cases 语义选择现有 Case；没有合适 Case 时通过 trusted ledger 创建独立 Case。Runtime 只观察被 ledger 接受的结果。CLI 是已建立身份后的执行权接力通道：权威绑定尚未形成时，Desktop 拒绝 CLI handoff 且不 interrupt 当前 Runtime，待 Agent 完成首个 trusted ledger checkpoint 后再允许切换。

已绑定任务的 `handoffToCodexCli` 采用串行控制：先向当前 Runtime run 发送 interrupt，再等待 Desktop Run Manager 释放 thread lease；停止超时则进入恢复状态且不启动 CLI。停止成功后，主进程通过平台终端启动器打开新终端，工作目录固定为绑定项目，并执行交互式 `codex resume <thread_id>`。启动器以参数数组和平台级转义生成命令，不经 Renderer shell；Renderer 只调用有界 IPC。

CLI resume 后追加一条自然 `$using-arckit` 指令，包含已知 `case_id` 和“从 fresh Project/Case State 自动推进，仅在需要人工介入时暂停”的要求。它不重复待办全文，不包含 raw event、隐藏 transcript 或未写回 claim；Agent 从同一 thread 与 fresh canonical state 继续。

CLI 启动成功后，目标活动执行进入 `cli_handoff`，远端任务保持 `in_progress`，对应 workspace lane 的下一项继续冻结，其他 lane 不受影响。Desktop 不读取终端 transcript，也不把终端关闭视为执行结果；“重新打开终端”只重复同一有界启动动作。

Case Reader 只在权威绑定已经存在时根据 `case_id` 匹配 Project `advancement.active_case_refs`，或在 `arckit/cases/closed/` 中查找同一 Case，并返回完整 `development-case-record/v5`。不匹配当前协议的记录不进入自动恢复。Coordinator 在同步和“恢复自动执行”时使用该 fresh record 对账：

- `active` 且 handoff 由 Agent 负责：显式交还执行权后启动 fresh Runtime run。
- `active/handoff` 且需要 human：创建 attention item。
- `closed` 且 Git closeout checkpoint 已完成：进入远端完成写回。
- `closed` 且 Git closeout 尚未完成：resume 同一 thread 执行 closeout turn。
- 权威绑定缺失、冲突，或 Case 缺失、解析失败、状态歧义：进入 recovery，不得扫描仓库、依据旧 run 或利用候选数量猜测身份与完成状态。

`cli_handoff` 本身阻止 Runtime presence recovery 将其误报为丢失进程，也阻止同步自动启动并发 Runtime。只有用户显式“恢复自动执行”或 fresh Case 已 resolved 才结束 CLI 所有权；后者可安全收尾，因为 canonical Case 已声明研发闭环完成。

### 不可自动推进事项的责任投影

Runtime 的有效结果要求外部等待时，Coordinator 保留 external 责任和具体恢复条件，使用 `phase=waiting_external`、`intervention_kind=external_dependency` 保存原因与开始时间；该 execution 继续持有 lane，但不占 Runtime 进程槽位。界面显示“等待外部结果”并提供“已处理，重新检查”，创建 attention item，不制造 recovery item。确需人的业务决定使用 `awaiting_human`，技术故障使用 recovery；普通 Loop、Git 收尾和应用重启恢复采用相同分流。

类型化 `confirm-external-dependency` IPC 只接受稳定 `execution_id`；main process 校验 lane/task/session/thread 与介入类型后清除 attention 投影并启动 fresh Runtime run。Run Manager 复用原 task session 和持久 thread，由 Agent fresh-read canonical Case 决定完成、继续推进或再次请求介入。该确认动作不接收用户正文；需要授权、事实或决策的其他介入仍通过既有有正文 Intervention 流程恢复。

同一顶层责任规则覆盖 recovery item、配置缺口和 CLI 接管：内部继续保留各自 phase、原因与专用处理入口，但只要恢复必须由操作者动作触发，health 与 Inspector 都投影为 Human responsibility。`remote_completion_pending` 等 Coordinator 能自动监听、对账或重试的状态仍属于 Automation responsibility，不能因为依赖任务源就误报人工介入。

### 本地优先恢复与收尾检查点

Automation Store 把每个活动执行收尾拆成 `case_status/case_resolved_at`、`closeout_status/closeout_completed_at` 和 `remote_completion_status` 三个持久检查点，并始终保留 `thread_id`。`phase` 只投影当前控制动作，不承担全部完成事实。Coordinator 只能从目标执行 Run 的 trusted ledger write 恢复 `case_id` 及绑定来源；收尾完成只接受同一 thread 的结构化 success/no-op 结果；合法等待和续办分别保存在执行 checkpoint 中，不冒充完成或格式失败。

### Agent 语义命令与 Ledger 确定性物化

Agent Loop 的状态输出是 `Semantic Case Command`，不是 `development-case-record` 或内部 Case Transition 的存储补丁。Agent 根据当前操作者输入、fresh snapshot、完整候选比较、实现与验证证据完成所有业务判断，并显式声明：选择哪个候选、接受或取代哪些事实、解决或新增什么 Gap、哪些 Project 决策或不变量受到何种影响、每项判断的理由与证据。事实陈述、Gap 目标、影响方向、invariant disposition 和是否更新某个 Project 决策都属于 Agent 语义，Runtime 与 Ledger 不补写、不改写，也不从自然语言猜测。

命令使用 snapshot token、canonical candidate ref、既有稳定 ref 和仅在当前命令内有效的 local handle 表达语义关系。新事实、新 Gap、新影响和其他新增实体使用 local handle 相互引用；Agent 不分配 canonical id，不填写内容 revision，不复制 selected Gap，不预测 Project 决策更新后的 revision，也不维护同一关系的反向存储字段。Agent 仍完整评估当前 invariant catalog，并为每个 judgment 提供 disposition、理由、证据以及显式事实/Gap 关系；local handle 只替代机械身份，不替代语义关系。

`arckit-development-ledger` 的 manifest-declared trusted entrypoint 在 Project commit lock 内完成唯一的 `Command Materializer`。Materializer 只执行以下确定性工作：验证 snapshot/candidate freshness；校验 stable ref 与 local handle 可解析且作用域正确；分配无冲突 canonical id 和 revision；从 canonical state 读取当前 Project/Case revision；把 Agent 已声明的单向权威关系展开为反向索引；把命令编译成内部完整 Case Transition；对完整 projected Project/Case/Iteration 执行交叉校验；最后原子提交或不写入。Materializer 不根据 statement、reason、文件内容或字段缺失选择业务 target、effect、disposition、Gap 责任或下一步工作。

内部 Case Transition 保留为 Ledger 的 canonical commit protocol 和直接 Agent 的可信入口，但不再作为 ArcOrbit Agent output schema。Runtime 只做传输、shape validation、artifact ownership 扫描和结果投影，不持有第二份命令到 Transition 的转换规则。Command Materializer 返回 accepted command receipt、内部 transition receipt、canonical id mapping、round closeout 与 post-commit snapshot token；这些 receipt 是 append-only Run 事实，latest activity 只是投影，不能覆盖先前成功 receipt。

拒绝按责任边界分类，而不是统一消耗 Agent repair：

- `claim_invalid` 表示 Agent 显式语义主张自相矛盾、引用不存在或缺少语义关系；返回一次完整 preflight 的全部 issue paths，同一 thread 修正完整命令并计入 repair budget。
- `snapshot_stale` 表示 snapshot、candidate 或 canonical revision 已变化；丢弃旧物化结果，fresh-read 后重新规划，不计入 claim repair budget。
- `protocol_incompatible` 表示 canonical protocol 无法由当前 Ledger 解释；进入 trusted reconciliation，不要求 Agent 伪造普通 Case 命令。
- `materialization_failed` 表示 handle 分配、关系投影或内部 Transition 编译违反 Materializer 自身保证；责任属于 Ledger/Runtime，fail closed 且不得要求 Agent 猜测存储字段修复。
- `infrastructure_failed` 表示进程、I/O、锁或 adapter 失败；保留 canonical state 与已接受 receipt，进入 Runtime recovery。

只有 `claim_invalid` 进入 `arckit-agent-repair-instruction/v1`。同一 persistent Agent thread 的下一 turn 获得全部 issue paths、被拒语义命令、`write_accepted=false`、fresh trusted snapshot 和修正约束；已完成实现不重复执行。Runtime 不静默删除 evidence、改变 effect/disposition、选择替代 target 或构造缺失关系。State-driven runner 在 `writeback_required=true` 时只接受 `written=true`；未接受写回不得采用 Agent 的 terminal handoff、不得返回 completed、不得启动 Git-only closeout。

Automation Coordinator 从 task session 的 append-only accepted ledger receipts 建立 Case binding。每个成功 case-control 或 case-command receipt 立即成为可恢复事实；后续 repair、失败 round 或 latest activity 更新不得使它消失。多个 accepted receipts 指向同一 Case 时保持绑定，指向不同 Case 时进入 `case_binding_conflict`，Coordinator 不按时间或数量猜测。

`case_binding_required` 投影为专门 recovery，而不是通用成功或无界重试。Renderer 暴露 `retry_case_reuse`、`retry_as_new_case`、`feedback_continue` 和 `mark_blocked`；前两者复用持久 task session/thread，并把恢复约束作为新 Run 的 operator task suffix。复用路径只授权 Agent 提交 fresh `bind_closed_case`，新事项路径只授权创建独立 Case，Coordinator 本身不从标题、文本或仓库结构决定等价性。

启动同步先执行 detached Run、持久 thread binding、权威 Case binding 与 canonical Case 的本地对账，再创建任务源 adapter 或检查认证。该阶段不调用远端 API：已绑定的 active Case resume 同一 thread 继续 loop；已绑定的 closed/resolved Case 若未 closeout 则 resume 同一 thread 执行收尾，已完成 closeout 时进入 `remote_completion_pending`。任务源未配置、未登录、认证失效或不可达都不能跳过或回退该对账。未绑定任务不能因仓库碰巧只有一个可读 Case 而进入收尾；`retry_start` 会清除陈旧的 closeout phase/checkpoint 并启动正常 Runtime，让新的 trusted ledger write 建立绑定。

认证和 Work Sync 本地 Task Projection 就绪后，Coordinator 再执行允许任务状态动作的对账。完成要求任务已有权威 Case binding，并 fresh-read 到该 Case 的 canonical `closed/resolved` 状态；仅有 `closeout_status=completed`、裸 `case_id` 或 Agent 完成声明都不足以向 Work Sync 提交 `in_progress -> completed`。Work Sync 发布本地 `completed` 后清理对应 lane 的活动执行并立即允许该 lane 重新仲裁。closeout 状态先持久化再提交 Work Sync，因此应用退出、401 或网络失败后不会重复 Git 操作。`remote_completion_pending` 不属于 Runtime process ownership，Presence Recovery 不得生成 Runtime 丢失错误，也不占用 Runtime 并发进程名额，但在远端完成确认前继续持有 workspace lane 的串行租约。

## 恢复

Chat session 或 thread 创建成功但首个 turn 启动失败时保留本地用户消息、幂等键和 thread binding；用户重试复用同一 session/thread，不重复首条消息。活动 Chat 在应用退出时先 interrupt；下次启动把缺少活跃 owner 的非终态 turn 标记为 interrupted，不自动继续。自由 Chat 的恢复、删除和停止不操作 Auto。待办会话删除只隐藏入口；停止 Auto 由受控 stopCurrent 处理，释放遵循同一任务锁，不绕过 Case 或 human Gate。

session 或 thread 创建成功但 Runtime 启动失败时保留绑定，`retry_start` 必须复用它。任务完成后 session、thread id 与消息留作审查；删除项目时沿用项目级清理规则。退出登录只清除远端身份与快照，不删除本地 task session、thread binding、Run activity 或用量历史。

Automation 启动恢复以持久 `active_executions`、Work Sync 本地任务状态、Run Manager 的实时 ownership、workspace/task thread binding 和 canonical Case checkpoint 的组合为权威事实。`phase`、attention 与 `recovery_items` 是可重建的控制投影，不能单独决定任务是否可恢复。Coordinator 按 lane 独立对账：活动任务仍为 `in_progress`、没有存活 Run、没有该 lane 的 attention 或其他要求人工处理的恢复项，并且 phase 表明执行在 `starting`、`running`、`continuing` 或 `recovery` 中被中断时，确定性重建 `runtime_process_missing`，再以原 task session 和持久 thread 启动替代 Run。`awaiting_human`、`cli_handoff` 与远端收尾 phase 都不是进程丢失候选；旧 `external_wait` 在状态规范化时先迁移为带 attention 的 `awaiting_human`。不同 lane 的恢复并行成立；同一 lane 发现多个进行中任务时只产生 lane-scoped conflict。

恢复标记是启动事务的持久意图：Coordinator 在替代 Run 的 `run_id`、`thread_id` 和运行 phase 写入 Automation Store 前不移除它；替代 Run 绑定成功时在同一次 Store mutation 中消费标记。启动失败时，同一次失败收束把临时标记替换成唯一可操作的 `start_failed`，保留同 thread 重试与人工反馈入口。应用在上述任意检查点再次退出后，下一次启动仍能从持久状态重建或继续同一恢复动作。

恢复路径先检查当前 Run ownership，存活 Run 继续拥有任务时不得创建替代 Run。任务存在 attention、Case binding 冲突、CLI handoff、远端状态漂移或其他持久恢复决策时，启动同步保留该决策并停止自动恢复；不能用重建的通用进程丢失项覆盖或绕过更具体的人工处置边界。

绑定活动任务与持久 `thread_id` 的 Runtime 恢复项同时提供 `feedback_continue`。Coordinator 要求非空用户原文，校验 recovery、active task、task session 和 thread 归属一致，再用该原文作为新 Run 的唯一 task 内容 resume 同一 thread；新 Run 关联来源 recovery、失败 Run、result 与 activity refs。Run 成功建立后，原文以 `role=user`、`kind=recovery_feedback` 写入同一 Desktop session，恢复项才移除；启动失败时恢复项和 recovery phase 保留。Workbench 合并 session 用户消息与所有同 session Run 投影，因此反馈在提交后立即作为“你”的消息出现在当前待办对话，而不创建新对话或覆盖 canonical Case facts。

输出熔断或底层 text-too-long 失败投影为 `thread_history_repair_required`；其同线程重试在新推理请求前执行上述预检和回退，因此不是对相同 payload 的原样重放。若预检、回退或回退后验证失败，恢复项改为 `thread_history_repair_failed` 并移除普通 retry/feedback action，避免同一确定性故障循环消耗 Run。

## 验收口径

- 新建自由 Chat 在首条非空消息前不产生空 session；首条消息只创建一个 `kind=chat` session、一个持久 thread 和一个可见用户消息。
- Chat session 固定绑定一个 Product Workspace 和规范化项目根；切换工作区创建新 session，Renderer 不能覆盖 cwd 或 thread id。
- 同一 Chat session 的连续消息 resume 同一 thread，活动 turn 期间第二个 send 被拒绝；不同任务不共享 owner；同一任务的 Chat 与 Auto 串行使用相同任务锁，禁止同时写入。
- 人工 Chat 默认不设置 Loop output schema；用户显式技能/原生待办授权可执行相应能力，打开或普通讨论不启动 Automation。
- Agent 正文、reasoning、工具与权限状态按稳定 item 更新；raw JSON-RPC、完整 stdout/stderr 与文件正文不进入普通 transcript。
- 用户可在 starting、running 或 waiting approval 状态停止；interrupt 后保留部分输出并标记 interrupted，下一次继续是同 thread 的新 turn。
- 会话切换和页面切换不隐式停止 turn；应用重启把丢失 owner 的非终态 Chat 标记为 interrupted，不重复用户请求。
- 删除非活动 Chat 只移除目标 session 的本地状态；删除活动 Chat 先完成 interrupt，任一步失败都不产生部分删除，并明确不承诺擦除 Codex 底层 thread。
- Chat approval request 通过异步、受限、fail-closed provider 返回；Renderer 关闭、超时或 session/request 不匹配均拒绝，不自动批准。
- Chat IPC 不能接收任意 cwd、thread id、Codex method、命令或文件路径权限；待办 session 通过权限检查后可在 Chat 操作；执行控制必须解析真实 owner，不能仅凭 Renderer 提供的 id 放权。
- 两个连续远端待办在同一项目中获得不同 `session_id`，Workbench transcript 不交叉。
- 同一待办的 intervention、continuation、普通 Gap、Completion Review、finding 修复和 Git-only closeout 保持同一 Desktop session 与 Codex thread。
- 已绑定持久 thread 的 Runtime 失败项可接收非空用户反馈；反馈启动同 thread 的新 Run、保留来源 refs，并在同一 Workbench transcript 中显示，失败时不提前移除恢复项。
- 电脑断电或 Desktop 进程异常退出后，每个 lane 中仍为 `in_progress` 且没有存活 Run 的活动任务会从持久事实重建恢复项，并以原 task session 和 thread 启动替代 Run；缺失 `recovery_items` 不会让任务永久停滞。
- 恢复标记只在替代 Run 绑定成功的同一次 Store mutation 中消费；启动失败保留唯一可操作恢复项，存活 Run 或需要人工处理的恢复决策都不会被自动恢复绕过。
- thread id 在首个 turn 前持久化；进程重启和 Runtime Run 切换都 resume 同一 thread。
- 不同待办不共享 Codex thread；同一待办不会创建 Controller、Worker、Review 或 commit thread。
- 同一 `cwd + command` 的并发请求只批准一个进程，并留下可审查软异常。
- Token 快照按 thread 最新累计值去重，Run 与 lane 汇总可由 turn 明细重算。
- Round、turn 与 command 耗时可重算，Workbench 能指出最慢活动而不重复启动命令。
- Workbench 区分缓存输入、非缓存输入和输出，并展示上下文窗口占用。
- Workbench 的页面根、左右栏和 Composer 不随 transcript 增长；只有中间消息列表滚动，用户阅读历史时新消息不会强制改变位置。
- Chat 与 Automation Workbench 由同一个 Conversation Surface 渲染 Agent、用户、reasoning、tool、approval 和 error 消息，并共用 Markdown、代码复制、事件绑定、流式更新与滚动控制；源码中不存在第二套 Automation message renderer。
- 超长单行 JSON、代码或表格不会扩大 Chat view、右栏、transcript 或消息宽度；代码查看器存在超宽与超高内容时同时产生可操作的内部横向、纵向滚动。
- Renderer 将 Agent 正式输出作为共享消息主要信息，把非空可折叠 reasoning 和每个 tool/approval item 的原位单行活动作为次级信息；待办执行进展与结构化结果在 Chat 折叠展示，详细诊断留在专门查看器。空 reasoning 不产生消息，文件正文、完整 diff、stdout/stderr 与 raw payload 不进入普通消息正文，但原始结构化 payload 保真进入侧栏查看器并继续保留在上游上下文或诊断证据中。
- Workbench 从同一 task session 全部 Runtime runs 的结构化 `gap_rounds` 生成完整执行时间、准确 gap 总数和逐 gap 目标/工作/结果；进行中时持续计时，终态后固定，不解析消息文案猜测历史。
- warm main process 中的 activity patch 处理不读取 Desktop control snapshot、历史 message、Task Projection 或 Run detail；Automation Snapshot 对一次请求只捕获一个 state view，磁盘全量读取数为零。
- overview 与任意数量 workspace lanes 从同一 state view 和同一 Run summary index 派生；lane 数增长不会增加 control Store 读取次数，也不会复制完整全局状态。
- 同一 Run 的 activity 同步保持 single-flight；连续一百个 invalidation 在前一响应未完成时最多保留一个 pending latest revision，不产生重叠 Snapshot 或乱序采用。
- 50 MB 历史 message/evidence fixture 不增加 warm Automation Control Snapshot 的输入规模；历史增长只影响显式目标 session/run detail 查询。
- 三个 workspace lane 连续流式运行三十分钟时，参考验收环境中的 Electron main CPU p95 低于一个逻辑核心的 20%，event-loop delay p99 低于 50 ms，内存不会随 invalidation 数持续增长；报告同时记录机器、构建、Store fixture、事件频率和采样命令。
- crash-restart 在任意 control commit、message append、Run evidence flush 和 Renderer revision gap 边界恢复后，workspace/task/thread lease、Case binding、human Gate 与三个完成检查点保持原事实；可重建 projection 缺失只触发重建，不能改变授权或完成状态。
- Automation Control Snapshot 不读取历史 Run 的 `activity.json` 或 `messages.jsonl`；每个活动执行至多水合自己的一个 Run，usage baseline 从 `RunSummaryProjection` 读取最近 20 个有效样本。
- 旧 Run summary warmup 有明确 20 项上限且不读取 transcript；warmup 前后 task/thread、Gap、ledger、Gate、恢复与 closeout 结果一致。
- `run.activity_changed` 在隐藏页面或非目标 Run 上不发起查询；可见且 revision 连续时只采用局部 activity patch，revision gap 才读取一次目标 Run 的 `run.activity.snapshot/v1`，不调用 Automation、Platform、认证、Chat、Work query 或全局 render。
- Automation 的介入、恢复、CLI 接力、Case 对账、detached completion 与 closeout 按 `run_id` 水合至多一个 detail，不通过项目级历史列表寻找目标 Run。
- 任意用量警告都不会自动设置 Token 总上限、硬总轮次或终止 Case。
- 目标 Runtime 可以在确认安全停止后打开用户可见且可输入的交互式 Codex CLI；两者不会并发拥有同一活动执行的 workspace/thread lease，其他 workspace lane 可以继续运行。
- 不同规范化本地工作区最多三个 lane 并行运行；同一本地工作区即使绑定多个远端项目也始终只有一个活动执行。
- attention、claim/start/closeout recovery 和 CLI handoff 只冻结目标 lane；认证、Store、Runtime host 与应用退出边界才冻结全局。
- Automation Store 从单 `active_task` 无损迁移到 `active_executions`，并在重启后分别恢复各 lane 的 task/session/thread/Run/Case 与收尾检查点。
- 首次 Runtime 不预选 Case；Agent 语义选择现有 Case 或通过 trusted ledger 创建新 Case，未形成权威绑定时 CLI handoff 不会中断 Runtime。
- CLI 与 Runtime 通过同一持久 thread 和 canonical Case State 接力；关闭终端不推断完成，恢复自动执行前读取 fresh active/closed Case。
- 任务到 Case 的绑定只接受当前任务 Run 已成功写入的 trusted ledger 结果；缓存字段、Agent 声明、仓库 Case 数量与 CLI 集合差均不能建立绑定，可信结果冲突时进入 recovery。
- Agent output 只携带语义命令、stable refs 与 command-local handles；canonical id、revision、selected Gap 副本、反向关系和内部 Transition 由 trusted Ledger 确定性物化，Runtime 不复制物化逻辑。
- 相同语义命令在相同 snapshot 上产生相同作用域解析和 projected validation 结果；Materializer 不读取自然语言来选择 target、effect、disposition、责任或后续 Gap。
- claim、stale、protocol、materialization 和 infrastructure rejection 按责任分类；只有 `claim_invalid` 消耗 Agent repair budget，单次 preflight 返回全部可定位问题。
- accepted ledger receipts 在 task session 内追加保存；后续失败或 latest activity 投影不会清除成功 Case binding 证据。
- 缺少权威 Case binding 的任务不会启动 Git closeout 或远端完成；远端完成前还必须 fresh-read 到绑定 Case 的 canonical resolved 状态。
- `writeback_required` 的 validation/Gate/transition 拒绝不会进入 completed 或 Git closeout；可修正错误先进入同-thread Agent repair，live 与 detached recovery 只处理 repair 预算耗尽或不可修正的最终失败，并展示结构化 rejection reason。
- 未登录或认证失效的启动路径仍先读取本地 canonical Case；closed Case 显示为等待远端收尾，不显示 Runtime 仍在执行。
- closeout completed checkpoint 只能由同一 thread 的结构化 success/no-op 结果形成；认证恢复后只重试远端完成写回，不重复 Git closeout。
- 最新请求上下文占用达到 80% 时，Runtime 在 gap 间压缩同一 thread 并保存 checkpoint；压缩不创建新 thread。
- 异常结构化输出在 1 MiB、其他 Agent 输出在 8 MiB、连续尾部空白在 64 KiB 边界触发同 turn 中断；运行事件和 completed message 均不会持久化超过 256,000 字符的文本副本。
- 持久 Automation thread 在 `turn/start` 前发现不健康历史时回退首个异常 Turn 并复用原 thread id；回退后验证失败不会继续提供普通重试。

## 执行结果与 Case 完成边界

State Driven Loop 保持一轮一个 Gap、可信写回、post-commit fresh-read 和同一持久 thread。Agent 负责语义判断，Ledger 负责正式事实，Runtime 负责执行会话。三者的状态互不替代。

单独 Agent handoff 的 none 表示执行停止，保存未完成义务；可信 Ledger 的 resolved 才代表 Case 完成。停止记录持久化为 stopped_executions，清除该执行的恢复项与占用，不自动修改远端待办，不在重启后重新领取；用户将待办重新设为待处理后可再次启动。

人工决定、外部等待和执行故障分别展示。外部等待保留 external 责任和恢复条件，使用 waiting_external 阶段；Runtime 故障进入执行恢复，不推导人工业务决策。中断进程与 Agent 明确停止相互区分，意外中断仍可恢复。

继续执行携带任务身份、Case 绑定及可信来源、原任务、用户增量和来源 Run 引用。Prompt 提供 Host 上下文与输出契约，单 Gap 工作方法由 using-arckit 提供，不重复维护引用枚举与语义流程。

## 待办统一会话与执行接力

`task-conversation.mjs` 是 Chat/Auto 公共产品边界。`createSession` 在 store mutation 内按 project/task 重用既有 session，可信 task binding 保存同一 opaque thread。`chat-native.openTask` 只选择身份；`chat-coordinator` 无论最初 session kind 是什么，回合结束都重读实际 task 关联，先 await adapter.close（等待进程 exit、超时终止），确认后才调用 settled 释放锁。关闭失败保留锁与可见错误，不能抢占仍存活的 writer。

统一 snapshot 将 Chat store 消息、同任务 Run 的 append-only messages、活动投影与输入 outbox 合并；使用 client_request_id 或 thread/turn/item 身份去重。Run index 截断后仍按 session/project 或历史可信 thread/task 读取归档。活动消息缓存随持久边界更新，已结束归档缓存；只对当前选中任务查询完整历史，不把历史灌入 Automation control snapshot。

Auto 活动时 `chat.send` 校验账号、项目及补充上下文后交给该 Run 的 `inputs.json` outbox；以 client_request_id 持久化后再通过 parent port/stdin 发送结构化 steer（携带 expected_turn_id）。adapter 明确返回 queued/delivered/failed，回合间隙等待下一 started；15 秒未确认显示 unknown。重启/结束将未发项标 failed、在途项标 unknown，不盲目重放；跨执行结束重试同一 request id 仍幂等。delivered 只证明 turn/steer 接受，不证明语义要求已完成。

Chat 中的暂停解析真实活动 run 对应的 execution，调用既有 stopCurrent；没有活跃 Run 的合法暂停态允许自由讨论。继续 Auto 使用 fresh scene revision 的 auto.resume，保留既有恢复、Loop、检查点和 Git 收尾。Chat/Automation 模型、技能场景、审批参数仍在各自 turn/Run 开始时固定；共享身份不改变这些授权。

Run 变化通知统一会话，Renderer 只刷新可见 Chat 或 Workbench 的当前投影；Automation 队列、状态与诊断继续沿用原控制投影。Work/Thing 对话导航进入 Chat；Automation 的查看对话进入自身 Workbench，保留左右面板及介入控制。`arckit:list-messages` 通过 `chatCoordinator.readConversation` 读取同一授权会话投影，允许读取当前账号隐藏的任务会话但不取消隐藏、不选择 Chat、不调用 openTask 或同步。Workbench 合并活动通知刷新，使用请求序号拒绝过期读取；高频进度只更新当前运行信息，语义未变的操作按钮保留 DOM。项目事情台的旧输入转移为 Chat 草稿。验证载体为 `runtime/arcorbit/test/task-conversation.test.mjs`、协调器/Run Manager 集成测试及 `test/fixtures/unified-conversation-electron.mjs`。


### Chat 与主待办绑定

ChatNative 仅在会话允许自动关联且尚无主待办时，在普通 turn 的上下文准备阶段先验证账号与唯一可访问远端项目，再以持久的 main_task_creation 标识创建主待办。内容与 request_id 在远端写入前保存；成功后关联既有 session，已有 thread 通过不可替换的 task thread binding 保存。停止发生在异步上下文准备期间时，返回前复核取消标记，不再启动 Agent。绑定失败保留原消息和草稿；旧 Chat 下一次提交时保留历史与 thread，不批量自动创建远端工作。

草稿与 session 保存布尔 `auto_associate_task`，缺失值按 true 兼容旧数据。新草稿默认 true；Renderer 保存与恢复该字段，发送时显式传递；未显式传递时 Coordinator 继承当前草稿选择，并在首条消息创建 session 时固定保存。失败重试与刷新保留草稿选择，已有 session 使用自身策略，不被新的草稿覆盖。false 只阻止隐式主待办创建，不阻止正常 Agent turn 或用户明确要求的 task.create。无主待办时上下文不注入正文维护与 review 要求，false 会话额外明确禁止因执行或整理自动建待办。

