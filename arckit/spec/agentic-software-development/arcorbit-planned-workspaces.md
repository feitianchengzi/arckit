# ArcOrbit Chat 与计划工作空间能力规格


## 文档定位

本文定义 ArcOrbit 的真实 Chat、Operations 计划工作空间和 Engineering 内置 Skills 管理页面，并说明它们与现有 Today、Work、Automation、Feedback 和 Organization 的关系。

Chat 是由 Codex app-server 驱动、与待办共享身份的项目协作工作空间。Operations 是产品方向的可交互展示面，不因此宣称新的市场或监控平台已经接入。Engineering 真实管理 ArcOrbit 随包安装 Skills 的 Chat / Automation 使用方式，不管理用户自行安装的其他 Skills。

## 主导航信息架构

左侧主导航保留既有职责组并增加 Product 入口，并在英文界面中保持统一英文入口名：

1. `PERSONAL`：Today、Chat。
2. `PRODUCT`：Product。
3. `PRODUCT LIFECYCLE`：Idea、Work、Automation、Release、Operations、Feedback。
4. `ORGANIZATION`：Organization、Engineering。

中文语义分别为“个人”“产品全生命周期”“组织能力”。`发布` 在英文界面中显示为 `Release`，`运营` 显示为 `Operations`；同一界面不混用中英文入口名。

Today 仍是跨产品的今日推进摘要。Chat 位于 Today 下方，提供同一待办内的人工讨论与显式 Auto 接力；普通讨论不要求创建 Case。

Idea 位于 Work 上方，作为产品全生命周期的起点。Work、Automation 和 Feedback 保留既有真实能力；Release 和 Operations 位于 Automation 与 Feedback 之间，表达研发完成后的发布与外部运营阶段。

Organization 保留组织治理职责。Engineering 位于其下方，是本机 ArcOrbit 内置 Skills 的安装后管理入口；组织级 Domain Profile 不属于当前能力。

## 统一工作空间边界

所有页面都满足以下边界：

- Chat 会话列表直接按本地 Product Workspace 分组，不要求先选择项目；新对话在首条消息发送前显式显示并允许切换目标工作区。没有可用本地工作区时保留草稿，但不启动对话。
- Chat 会话、消息和 Codex thread 本地持久化；主待办由 Workshop 维护，创建或讨论不加入 Automation queue，也不自动写 Project/Case。
- Chat 中的工具和文件操作继续受 Codex sandbox、workspace roots 与 approval policy 约束；Renderer 不获得 Codex 进程、凭据、文件系统或通用 RPC 权限。
- Operations 的标题、摘要、卡片、状态、时间线和动作可以使用可信的计划示例，帮助团队讨论目标形态。
- 计划示例优先来自 ArcOrbit 当前真实对象与约束，不虚构已接入的远端接口、权限或自动化结果。
- 未建立真实写入合约的计划动作以“计划动作”“示意”或不可用状态表达，不产生远端记录、Runtime Run、Project State transition 或发布授权。
- Chat 支持原生待办创建、主待办关联、来源与版本化读写；关联保留同一会话与 thread，不自动启动 Automation。
- Work、Automation、Feedback、Organization 和产品反馈中心的既有真实行为不因这些计划页面而改变。
- 顶部产品范围统一筛选 Chat 会话及新建可选工作区，单产品时继承归属；它不得改变自动领取资格、成员关系、状态真相源或发布授权。

## Chat

### 目标

Chat 与 Work 是同一工作的两种视角。首条非空消息建立主待办，用户在同一会话完成讨论与明确请求的 Agent 操作；仅明确点击交给或继续 Auto 才授权 Runtime。普通讨论不要求创建 Case。

### 会话能力

- Chat 中央消息与 Composer 填满可用宽度并保留合理边距，右侧列表可拖拽调宽、输入区可上下拖拽调高；760px 及以下会话列表为可收起抽屉，选择后关闭，Esc 恢复触发按钮焦点，页面切换不丢失会话草稿。
- Chat 左栏通过对话/待办 Tab 按 Product Workspace 分组展示工作，并支持新建、选择、重命名和删除。项目顺序稳定；对话按最近提交消息排序，选择及无消息的配置更新不重排。会话单行展示。
- 每个项目默认最多显示 5 个会话；有剩余时显示“查看更多”，每次增加 5 条。点击项目标题展开或收起所有会话，收起再展开恢复 5 条。展开、收起和浏览历史不改变当前会话或后台 turn。
- 新会话在用户提交第一条非空消息时落盘；未发送的空白新会话只保留一个临时草稿，不污染历史列表。
- 临时新会话在标题区和 Composer 边界摘要中显式显示目标 Product Workspace。目标默认取当前会话所属的可用工作区，没有当前会话时取最近成功使用的可用工作区；用户可在首条消息发送前快速切换，切换保留草稿且不创建 session 或 thread。
- 每个会话在首个 turn 前固定绑定一个 Product Workspace、本地项目根和持久 Codex thread。切换产品会创建新会话，不把既有 thread 迁移到另一个工作目录。
- 会话保留标题、创建与更新时间、工作区引用、thread 绑定、消息记录、草稿和最近运行状态。标题默认取第一条用户消息的有界摘要，并允许用户修改。
- 删除会话前显示确认；活动 turn 先 interrupt 并等待进入终态，绑定待办的会话仅从对话列表隐藏，保留待办、消息和 thread，重新打开待办复用原会话；未绑定草稿可移除本地会话。
- 应用重启后恢复会话列表、消息、草稿和 thread 绑定；重启前仍在生成的 turn 以“已中断”恢复，不自动继续执行。
- 首次进入或从其他页面返回 Chat 时，页面立即切换到 Chat 壳并显示内存中最近一次会话、消息与草稿投影；fresh snapshot 在后台同步并提供可见但不阻塞阅读和输入的状态。后台同步失败保留现有投影和重试入口，不让用户继续停留在旧页面等待。

### 消息与运行能力

- Chat 与 Auto 保留各自对话入口。同一待办复用 session、持久 thread 和连续消息流；Automation 的“查看对话”进入自身 Intervention Workbench，保留左右执行面板，中间复用 Chat Conversation Surface。新 Chat 的首条非空消息创建主待办；旧的无绑定会话在下一次提交时保留原线程建立主待办。
- Composer 接受多行文本，支持输入法组合，`Enter` 发送、`Shift+Enter` 换行；空白内容和重复提交不启动 turn。
- 用户消息在提交成功后立即进入 transcript；Agent 正文以稳定消息 ID 流式更新，不为每个 delta 创建新消息。
- Assistant 正文支持段落、列表、引用、链接、代码块与复制。reasoning 默认折叠；工具调用以单行活动展示开始、进行中、完成或失败，不把完整 stdout、stderr、文件正文或 raw protocol payload 填入普通消息。
- 生成期间 Composer 保留草稿编辑能力，并提供明确的停止按钮。停止调用当前 Codex turn 的 interrupt，保留已显示的部分回答并标记“已中断”；再次继续会启动同一 thread 的新 turn，不伪装成恢复原 turn。
- 一个待办同一时间只有一个写入者；人工讨论与 Auto 通过同一任务锁串行接力。人工 turn 必须确认 app-server 退出后才能释放任务锁；不同待办保持隔离。
- 用户切换会话或页面不会隐式中断活动 turn；对应会话在列表中显示运行状态，返回后继续接收同一 turn 的投影。
- transcript 位于底部阈值内时自动跟随新内容；用户上滚后保持阅读位置并显示“回到最新”。
- app-server 初始化、thread resume、turn start、权限请求、运行失败和进程退出均产生可恢复状态。可重试错误保留用户输入、部分消息与 thread 绑定；只有 Codex 明确确认 thread 不存在时才创建替代 thread，并显示恢复记录。

### 工作区与权限

- 首次发送前必须在新会话内确认一个已绑定本地目录且 Setup Readiness 可用的 Product Workspace；即使只有一个可用工作区，页面也持续显示其归属。不存在可用工作区时页面说明阻塞原因，并提供前往工作区配置的恢复入口。
- Product Workspace 决定 Codex 的 `cwd`、workspace root、project skill discovery 和文件权限边界；会话消息不会自动注入整个 Workset、Workshop 任务或 ledger state。
- 人工 Chat 默认使用自由对话 prompt，不隐式触发 Loop 或要求其结果 schema；用户显式调用 skill 时按该授权执行。Auto 继续使用原 Runtime Loop、结果合约与 ledger 边界。
- Codex 发起需要批准的文件、命令或网络操作时，沿用 app-server 的用户 approval request；拒绝只影响该操作或 turn，不改变 Workshop 与 Automation 状态。

### 边界

Chat 可恢复待办对应 session 和可信 task thread；创建、读取及修改待办通过受控原生能力执行，业务成功以工具回执为准。普通问答不自动写入 Project State、Case 或 Idea，不自动进入 Automation 队列或解除 human Gate。

同一待办在 Chat 连续展示人工消息、Auto 正文、工具活动及可折叠执行进展。历史 Run 归档仍可读取；消息来源、送达结果和执行控制各自保留真实语义。诊断和结构化证据不冒充用户或 Agent 正文。

Chat 不提供附件、语音、共享链接、跨设备同步、会话分支或模型管理；它使用 ArcOrbit 当前配置的 Codex 能力，集中保证文本自由对话及其会话、消息、停止和恢复体验。

### 待办的统一执行语义

- 打开待办只选择或恢复已有身份，不自动发送“读取待办”等消息、不占用 thread 写锁。创建或关联待办不授权 Automation。
- Auto 运行时 Composer 显示“补充信息”。输入先持久化，当前 turn 可接收时发送；回合间隙排队，明确显示等待送达、发送中、已送达、失败或送达未确认。
- 已送达只表示执行端接受输入，不表示 Agent 已完成要求。未知送达结果在重启后不自动重发，同一客户端提交标识保持幂等；用户核对后可发新消息。
- “暂停并接管”停止该待办的当前自动执行，确认退出后允许人工讨论；“继续 Auto”是显式控制动作。讨论、浏览、刷新不恢复自动执行。
- 人工与 Auto 保留各自模型默认值、技能场景和审批规则；共享会话不扩大权限。既有执行恢复、Case 检查点、Git 收尾仍由 Automation 管理。
- 删除待办在 Chat 中的入口只隐藏列表项，保留任务会话、thread 和执行历史；从待办再次打开可恢复。

### Work 入口与右侧待办详情

- Work 待办详情支持“打开 Chat”，建立或恢复与该待办绑定的持续会话，并显示当前待办详情；重复打开复用同一 session/thread。
- Chat 右栏可以切换会话列表和待办详情。详情内容、属性、附件、评论、状态操作及适用的验收反馈与 Work 同源一致，遵守相同权限与版本规则。
- 切换侧栏不丢失对话草稿、消息阅读位置或正在生成的回复。切换会话后详情跟随主待办；自由会话显示未关联空态。
- Agent 读取最新待办版本后写回，成功结果刷新两处详情。工作区未绑定、对象失权、删除和同步失败明确反馈，不创建替代任务或启动 Automation。

## Idea

Idea 的真实产品能力以 [Product 管理与 Idea 接入](arcorbit-product-management.md) 为准。该能力建立独立场景会话和产品事实，不改变普通 Chat 的自由对话边界。

## Release / 发布

Release 的真实终端、Git、源码、任务与 Agent 行为以 [Release 本地交付工作台](arcorbit-release-workspace.md) 为准。复用现有项目绑定，不因页面存在自动授予远端发布能力。

## Operations / 运营

### 目标

Operations 展示面向外部用户和市场的运营动作，把发布后的传播、内容、活动、渠道和效果信号纳入同一产品生命周期讨论。

### 主要内容

- 待发布、进行中和已复盘的外部动作；
- 目标受众、渠道、内容主题、负责人和时间窗口；
- 与 Release、Feedback 和 Work 的关系；
- 用户反馈、触达和转化等效果信号的示意摘要；
- 将发现的问题或机会转为 Idea、Work 或 Feedback 跟进的计划动作。

### 边界

Operations 页面不宣称已经接入广告、社交媒体、邮件、分析或 CRM 平台，不自动发布外部内容，也不把示意指标当作真实商业数据。

## Engineering

Engineering 是本机全局的 ArcOrbit 内置 Skills 安装后管理页面。用户可以查看内置安装状态、按名称或当前使用方式筛选、调整 Chat / Automation 的直接发现、按需使用或停用状态，并恢复场景默认。具体集合、生效时机与核心保护见 [场景技能规格](arcorbit-scene-skills.md)。

Automation 固定使用官方 using-arckit 与 arckit-development-ledger 两个核心 skill；Chat 可独立配置官方 Loop 配套。用户级、项目级、其他 catalog 和本地目录 Skills 不显示且不受 Engineering 操作。Engineering 不编辑 Project/Case 模型，也不为 Gap 选择技能。

## 生命周期关系

计划关系遵守显式确认原则：

1. Chat 保持独立自由对话，不自动进入产品生命周期对象。
2. Idea 经团队确认后形成正式 Project，并进入 Work。
3. Work 保存可执行待办，Automation 在受控本地项目与 Runtime 边界内执行。
4. Release 汇总候选变更、验证、发布准备与上线观察。
5. Operations 组织对外动作，并把新信号回流到 Feedback、Idea 或 Work。
6. Feedback 保持用户反馈处理工作台职责，为产品生命周期提供外部输入。
7. Organization 描述谁在协作；Engineering 只管理 ArcOrbit 内置 Skills 在本机 Chat / Automation 的使用方式。

Idea、Work、Release、Operations 与 Feedback 的跨入口关系要求用户看见来源、目标形态和确认动作。Chat 的待办关联与来源遵循原生待办能力边界。

## 验收口径

- 左侧导航完整显示四个职责组和十一项入口，顺序与本文一致。
- `Release` 与 `Operations` 在英文界面使用英文，在中文说明中分别对应“发布”和“运营”。
- 五个入口都可以打开独立页面；Chat 提供真实 Codex 对话，Idea 遵守 Product 管理规格，Engineering 提供真实内置 Skills 安装后管理；Operations 展示计划内容。
- 页面明确区分真实 Chat 状态、真实项目事实、计划示例和未接入动作。
- Chat 会话列表在全局产品范围内按 Product Workspace 分组；每组默认最多显示 5 条，查看更多每次增加 5 条，项目收起再展开恢复 5 条。
- Chat 新对话在首条消息发送前显式显示目标 Product Workspace，允许保留草稿快速切换；发送后项目归属固定，不能迁移既有 thread。
- Chat 支持工作区绑定、新建/切换/重命名/删除会话、持久 thread、流式消息、工具活动、停止、重试、错误恢复和重启恢复。
- Work/Thing 打开待办 Chat，Automation 打开自身 Workbench，两者读取同一待办会话；人工与 Auto 历史连续，打开空会话不发消息，执行中补充有送达回执，暂停后讨论不隐式恢复 Auto。
- Chat 停止后保留部分回答并以新 turn 继续；删除活动会话先完成 interrupt，且不会误删其他会话。
- Chat 不自动调用 state-driven Runtime 或 trusted ledger；待办会话可进入 Chat 列表，待办写入使用原生能力及版本约束。
- Idea 展示探索、讨论与确认后建项目。
- Release 同时覆盖发版准备与线上监控；Operations 覆盖对外市场化动作。
- 现有 Today、Work、Automation、Feedback、Organization 和账号入口保持可用。

- Engineering 的可信内置集合、紧凑管理、真实保存、核心保护与 Chat 入口遵守场景技能规格；安装和旧副本迁移仍由 Setup Readiness 负责。


### Chat 主待办与 Auto

每个 Chat 最多关联一个主待办，每个待办复用唯一主 session 和 thread。未关联待办的新草稿和已有 Chat 均提供「发送时新建待办」，新草稿默认选中，选择随草稿及既有会话保存。普通发送选中时使用持久创建标识建立 pending_review 待办，已有自由 Chat 可沿用原始讨论及本次补充。未选时继续在原会话讨论或执行。失败保留输入，重试复用创建标识。无可访问的唯一远端项目绑定时说明恢复条件。

左栏对话只显示有消息记录的会话；待办包含尚无对话的工作。两种视角均按项目折叠、单行显示，每组先展示五项，使用查看更多逐批展开。顶部使用轻量文字 Tab，不提供搜索、状态过滤或刷新工具栏。项目标题右侧使用弱化的加号：对话创建草稿，待办复用现有新建页面，预填当前项目、本人为执行人及 pending_review 状态；这些入口默认值优先于上次创建设置，字段仍可修改。创建不制造消息或启动 Agent。切换视角和展开折叠不改变中央工作、草稿与 Auto；失败保留上次列表并注明错误。

Chat 对话标题栏在宽窄窗口都保持单行。长标题省略后可查看全名。右侧仅保留紧凑的项目入口与会话菜单。新草稿可选项目，已建立会话显示固定归属。菜单保留重命名、删除及适用时的来源计划入口。左右侧栏各在原位收起和展开，窄窗使用覆盖面板；关闭后焦点回到对应边缘入口。

Chat 输入区的发送附近显示 Auto 状态及交给 Auto、取消排队、暂停并讨论或继续 Auto 动作。状态与队列来源于可信服务，不以 pending 推断已排队。所有动作受账户、项目、负责人、scene revision 和任务执行锁约束，选择、创建、编辑本身不授权 Auto。仍使用原 Automation Runtime 的同线程、队列、Review 和交付机制，结果进入待验收。

### 待办正文维护与执行边界

正文承载当前有效工作说明：目标背景、范围约束、已确认要求、完成标准、必要资料和待确认问题。普通 Chat 仅合并用户已明确的变化，不把未认可建议写成确定要求，不追加进度流水账。Agent 先读取版本，必要时更新并说明原因；无变化不重写，回合结束前提交说明核对回执。回执绑定本轮消息与正文版本，仅代表已处理讨论，不证明语义正确或工作完成。

Chat 的「交给 Auto」发起独立的交接回合。有草稿时使用本轮输入和引用，空稿时仍可依据历史和已有待办。Agent 先核对是否有已对齐且可执行的目标。缺少目标或仍有影响执行的未决事项时在对话中说明或澄清，保持待办与执行原状。目标满足后才创建并关联待办，或按需更新现有正文，核对当前版本后请求启动或继续原执行。任务已经具备清楚正文时可以沿用正文。正式运行的 Auto 绑定正文快照与版本，任务正文只读；权限由宿主执行模式决定，不能靠 Agent 参数或提示词解除。ArcOrbit 人工编辑也须等待执行完全释放。暂停期间可以讨论，恢复原执行遵循绑定目标；需要改变目标时先回到普通 Chat 对齐。

进展、问题与建议使用工作报告，目标变化需要等待用户并回到普通 Chat，不通过改正文来解决。跨客户端正文变更触发原执行中断与恢复提示，阻止旧结果直接完成新目标；外部修改的发现依赖同步到达。右侧待办详情提供关联已有待办及受既有条件约束的改绑操作。本机修订记录在待办正文处展开，保存来源、前后内容及原因。跨人交接使用共享文字工作记录，标明正文版本及 Agent 声明；本机 scene 不能充当跨账号交接的唯一来源。

Chat 右栏依次提供「待办详情」「Auto 执行记录」「协同」「文件」「Git」。执行记录可切换当前待办的历史执行，复用 Automation Chat 的进度、结果、恢复和运行证据。决策复核由该页打开，Tab 标出待复核、等待决定或需恢复反馈的记录。侧栏收起后，展开入口继续显示待关注提醒。

### 请同事判断

绑定 Workshop 项目的 Chat 可向一个同项目成员发起协同，包含具体问题、必要背景和可选的同项目待办。用户明确指示发送后，Agent 提交存档内容，发起 Chat 显示请求及进展。当前待办可作为可去掉的关联建议。没有主待办的 Chat 也可发起。

ArcOrbit Chat 右栏的「协同」优先显示当前会话和待办相关请求，并可查看账号收到和发出的其他请求。Tab 及收起后的展开入口提示未读或待我处理的请求，同一请求只计一次。接收人首次打开请求时建立自己的本地 Chat，后续打开恢复该会话。发起人从请求回到原 Chat。双方在各自 Chat 中让 Agent 读取署名往来、准备内容，并在用户明确指示后发出回复或追问。私有讨论和草稿保存在本机。

新请求等待接收方。参与者发出消息后由另一方处理。双方可交替补充和追问；查看只更新已读位置，发起人显式结束。结束后保留历史。回复到达更新未读与状态，Agent 由用户主动发起 Chat 回合后读取答复和处理。

请求详情显示关联待办入口；Work 待办详情继续显示当前用户可访问的关联请求，Chat 内在独立协同页查看。待办不可访问时提示关联不可用，协同及历史独立保留。采纳专家意见和写入待办由用户另行指示，应用现有待办权限与版本规则。
