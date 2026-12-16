# Automation Workspace - 交互规范

## 交互策略

执行停止、Case 完成、人工决定、外部等待与技术故障分别呈现。用户要求停止且 Agent 返回停止结果后，当前执行释放占用，显示停止原因与未完成事实；不进入人工责任列表，不自动改写待办状态。外部等待显示原因和恢复条件，用户可通知依赖已就绪，再由同一 thread 重新检查。


### 核心任务

用户在 Automation Command Center 中沿用顶部产品集的全局观察范围，查看普通待办队列、验收问题队列、自动化吞吐、当前运行和需要人工判断的事项，并可用“仅看验收问题”聚焦独立问题工作。系统按项目拉取待办形成跨项目待办队列，并只从已完成待办的结果审查接收独立验收问题；任务消息仅在审查执行过程、提出验收问题或处理人工中断时进入独立的 Intervention Workbench。Personal / Chat 的自由会话不参与 Automation 数据或控制；绑定同一待办的 Chat 与 Workbench 共享会话和消息投影，两处消息列表使用同一个 Conversation Surface。

Command Center 只消费 Work Sync 发布的本地待办状态与必要同步健康摘要，不建立 Workshop 连接、不读取 REST、不处理游标，也不在任务动作前独立确认服务器状态。Work Sync 独立负责实时事件、项目对账和任务 mutation；用户仍能查看现代实时、补取、旧服务兼容连接、连接异常和认证失效状态，但这些状态明确属于 Work，同步恢复不会越过正在等待的人工事项。

Command Center 把规范化本地 Product Workspace 作为执行 lane。每条 lane 同时只运行一个普通待办或验收问题，不同 lane 在默认 3 个全局槽位内并行；两个远端项目绑定同一本地工作区时共享同一 lane。主页面展示活动执行集合、全局槽位占用和一个显式选中执行，Run、Case、Gate、恢复与控制始终归属该执行。切换选中执行只改变详情投影，不暂停、恢复或重排任何 lane。

### 用户场景

1. 未登录用户在独立 Login 页面选择邮箱或手机号并完成 Workshop 验证码登录；登录成功后 Work Sync 初始化本地项目待办投影，Automation 在投影就绪后显示候选队列。
2. 用户在任意 ADVANCE 页面从顶部产品集选择“项目集全部”或集合内单个项目；进入 Automation 后沿用同一范围，项目来源保留任务数量、本地工作区绑定和是否允许自动领取的状态。
3. 用户开启“仅看验收问题”后只看到验收问题指标、队列和进展；关闭后恢复普通待办与验收问题双队列总览。该筛选不改变执行仲裁。
4. 用户快速判断系统是否健康、正在做什么、下一项是什么、是否需要本人处理。主页面在首屏完成这些回答，不要求用户先选择任务。
5. 用户开启顶部“自动领取”总闸。系统按可用全局槽位从已经绑定工作区且明确允许自动领取的项目中为不同 workspace lane 领取任务；同一 lane 的下一项必须等待当前普通待办或验收问题收束。
6. 某条 Runtime lane 需要授权、补充事实或产品判断。Command Center 把该 lane 的人工事项提升到首要关注区；用户选择对应执行进入 Intervention Workbench，其他健康 lane 继续推进。
7. 用户主动审查某个任务的执行消息与证据。Intervention Workbench 以只读审查模式打开，中间区域使用与 Chat 完全相同的消息浏览体验呈现 Agent、工具摘要和人工输入；Automation 的 Runtime、Round、Gap、ledger 与证据全貌固定在左右面板，用户显式选择介入后才出现可提交输入。
8. 项目、待办、状态写回或 Runtime 收束失败。系统保留已知事实与本地证据，把无法自动恢复的事项统一标为需要人工介入，并在 Recovery Center 展示具体原因和下一动作；已有持久 Agent 对话时，用户可以在恢复卡直接补充说明并继续。认证、目录、Store、Runtime host 或应用退出等全局故障才冻结全部 lane。
9. 用户判断某次执行是否完整或存在不合理消耗。Workbench 一次展示 task session 从首次 Runtime 启动到当前或最终终态的完整墙钟时间、实际 gap 轮数和每个 gap 的目标/工作/结果，并继续提供 Run、round、turn 的 Token 构成、上下文增长与耗时；重复命令和无状态进展的上下文膨胀只形成可审查提示，不自动终止。
10. 用户从已完成任务的右侧详情面板查看全部验收问题、状态和最近进展，选择某一项进入其同一待办对话，或提出新的非空验收问题；已验收任务只显示验收通过。
11. Work Sync 的实时连接中断或应用从休眠恢复。Command Center 保留本地队列并显示来自 Work 的“正在补取”“实时兼容连接”或“可立即同步”摘要；Work 自动恢复，只有认证失效或本地投影不再可信时才冻结受影响候选。
12. Command Center 用独立区块展示普通待办队列与验收问题队列；用户可以分别查看 ready、running、awaiting human 和 blocked 数量，不会把验收问题计入待处理任务。
13. 用户在项目绑定选择器内没有合适的本地项目时，直接选择“添加本地项目”，完成目录选择后继续当前绑定流程。
14. 用户通过全局侧栏底部的头像打开原账号页面，查看 Workshop 连接、会话和 Runtime 设置；Workshop 账户标题显示平台 current-user 的名称。
15. 用户希望亲自观察和参与当前任务时，从当前运行直接切换到交互式 Codex CLI；Desktop 安全停止 Runtime 后打开终端，用户在同一 Case 上继续，返回时再显式交还执行权或由已关闭 Case 自动进入收尾。
16. Runtime 已完成本地工作并由 accepted ledger handoff 明确交给外部责任方。因为 Automation 无法自行完成该依赖，Command Center 将该 lane 统一列为“等待外部结果”，展示原因和恢复条件；用户协调完成后选择“已处理，重新检查”，系统用同一任务、session 和 thread fresh-read Case 后继续。
17. 用户从受支持的旧版本直接覆盖安装新版。应用保留原 Workset、项目绑定、项目级自动领取授权和活动执行身份，先从统一 Project Catalog 恢复项目行，再逐项目重建待办就绪状态；用户不需要退出登录、清缓存或重新添加项目。

### 主路径

1. 应用先逐 lane 恢复本地活动执行、Run 与 canonical Case 检查点，再恢复 Workshop 认证与 Work Sync；未登录时 Work 停止远端操作且 Automation 停止新任务领取，但仍呈现已关闭 Case、本地 commit 与等待 Work 同步状态。已登录或最近七天内会话可刷新时静默续期并进入 Automation Workspace。
2. 用户在 Login 页面请求验证码并登录；成功后 Work Sync 先刷新当前用户可访问的 Project Catalog，再按项目独立重建任务与标签就绪状态；Automation 不参与远端读取。
3. Work Sync 对 active Workset、参与自动化项目和当前活动任务项目的并集建立实时订阅并维护本地状态。Automation 的项目行只由统一 Project Catalog 与 Workset 派生，任务数量和跨项目执行资格再叠加逐项目就绪状态，不自行维护第二套项目筛选或远端快照。
4. Command Center 展示当前顶部项目范围、自动化健康、需人工处理数量、活动执行、普通待办队列、验收问题队列、“仅看验收问题”和最近完成结果。
5. “自动领取”开启时，系统在全局仍有空闲槽位且候选 workspace lane 没有未收束工作时，按确定性规则为不同 lane 选择符合条件的队首项；存在待处理任务但没有符合资格的 lane 时，Command Center 显示具体阻断原因、槽位状态和直接配置动作。
6. Automation 向 Work Sync 提交 `待处理 → 进行中` 动作；Work 负责服务器版本、条件式更新、冲突和对账。失败时本地任务状态不变，Automation 不启动 Runtime。
7. Work Sync 发布本地 `in_progress` 后，Automation 先以稳定 `execution_id` 保存任务、项目、规范化工作区 lane 和待启动 Runtime 的关联，再在该 lane 启动 Runtime loop。
8. Runtime 在同一持久 Agent thread 中按 Gap 发起 turn、执行必要工具、完成 Gate 与 ledger writeback，并把语义进展聚合为当前待办的消息、阶段和证据摘要。
9. 用户选择“切换到 Codex CLI”时，系统安全停止当前 run，确认进程退出后在绑定工作区打开可交互终端，并以 `$using-arckit`、Case 标识和待办意图开始接管会话。
10. CLI 接管期间 Command Center 显示执行权所在、Case 和“恢复自动执行”；同步发现 Case 已关闭时直接进入 commit 与远端完成写回，未关闭时只有用户显式交还执行权才启动 fresh Runtime run。
11. Runtime 与 ledger 均收束后，Automation 向 Work Sync 提交完成动作；Work 发布本地 `completed` 后才领取下一项。
12. 需要人工时，系统暂停当前推进并创建 attention item；用户在 Intervention Workbench 提交处理说明后，系统恢复当前任务并返回 Command Center。
13. accepted ledger handoff 把责任交给 external 时，Automation 将其投影为“需要人工介入”，以 `external_dependency` 记录原因和恢复条件并创建 attention item；用户协调依赖完成后点击“已处理，重新检查”，系统恢复同一 task session/thread 进行 fresh Case 对账。
14. Work Sync 连接断开时自动重连但不启用分钟级轮询；现代服务重连后补取事件，旧服务重连后直接对账当前态。页面可展示或触发 Work 的“立即同步”，Automation 不拥有该网络动作。

### 决策点

- 项目是待办的一级来源。任务必须保留有效 `project_id`；无法解析项目归属的任务不进入队列，并进入数据异常提示。
- Project Catalog 是 Today、Work、Automation 与 Organization 唯一的项目身份和可见性来源。任务同步尚未完成或失败只能把对应项目标记为“正在恢复”或“同步异常”并冻结其领取资格，不能从项目绑定区域移除项目。
- 项目存在、项目绑定、项目级自动领取授权与任务就绪是四个独立事实。覆盖安装升级只重建可派生的任务、标签、游标和同步健康状态，不删除或要求用户重建前述控制事实。
- 顶部“项目集全部”是当前 Workset 的聚合观察范围。选择单个项目只过滤指标、列表和历史，不隐式开启、暂停或重排自动化；Automation 不提供面板内项目范围选择器。
- 每个项目独立展示 Work Sync 本地投影状态、本地工作区绑定和“允许自动领取”状态。只有当前登录代际投影可用、工作区已绑定且项目允许自动领取时，其待处理任务才有执行资格。
- 跨项目队列先按服务器优先级从高到低，再按确认进入待处理的时间从早到晚，最后按项目 ID 与任务 ID 稳定排序。同步引起的顺序变化只影响下一次领取，不改变当前运行。
- 待评审任务不进入自动队列。用户或任务服务器将其确认为待处理后，任务才获得自动执行资格。

资格不足时，Automation 不只展示“无可执行任务”，而是从现有事实选择首个可修复原因：本地目录、Setup Readiness、项目授权、任务状态/执行人、全局总闸或队列暂停。页面说明该原因影响多少候选；本地目录缺失时，任何可访问项目成员都获得当前设备的“选择本地目录”动作；项目授权、任务 mutation 等动作只在当前用户有相应权限时提供。动作成功后留在 Automation 原范围重新计算。待评审任务提供“查看并确认”，项目连接提供“选择本地目录”或“允许此项目”，全局总闸提供“开始自动执行”。远端治理无权限时显示所需角色与责任方，不渲染必然失败的主按钮。
- 待处理是唯一允许自动领取的新任务状态。进行中任务只用于所属 workspace lane 的活动执行或重启恢复；不同 lane 可以并行，同一 lane 不与新工作并行。
- 顶部“自动领取”是全局领取总闸。关闭时系统继续同步和展示，但不领取新任务；它不替代项目级授权，也不停止任何已活动执行。
- 项目级“允许自动领取”定义全局总闸覆盖的项目范围。选择项目、绑定工作区和开启全局总闸均不隐式改变该授权。
- “暂停领取”只在全局自动领取已开启时临时冻结所有后续领取，当前活动执行继续；恢复后沿用原有项目授权范围与 lane 串行顺序。
- 活动执行列表按启动时间稳定排列，使用 `execution_id` 维持选择。默认选中最近启动或最近需要人工处理的执行；选中项消失时选择下一个可见执行，没有执行时回到队列 Inspector。
- 暂停、继续、停止、切换 Codex CLI、进入人工处理和恢复动作都绑定当前选中的 `execution_id`。执行已终止或身份不匹配时动作失败并刷新列表，不能落到另一条 lane。
- 一条 lane 的 attention、CLI 接管、Runtime 启动失败、外部状态冲突或完成写回失败只冻结该 lane。其他健康 lane 继续占用自己的槽位并推进；全局故障以页级状态明确说明全部冻结原因。
- “切换到 Codex CLI”转移当前 Case 的本地执行权，不改变远端任务状态、队列顺序或 Case State。动作必须先确认 Runtime 已停止，再打开交互式终端；启动失败时保留当前任务并进入恢复状态。
- CLI 接管不是人工 Gate，也不表示 Case 停止推进。CLI 会话由用户直接观察和输入；Desktop 不复制 Runtime 内部 thread，只显示接管状态、Case 标识以及“恢复自动执行”。
- “恢复自动执行”先读取 fresh Case State：active/Agent Case 启动 fresh Runtime run，需要 human 的 Case 进入人工事项，closed/resolved Case 直接进入 commit 与远端完成写回。关闭终端本身不触发任何一种结果。
- Automation 顶层只区分“可以自行继续”和“需要人工介入”。accepted handoff 的下一责任是 external 时，`external` 只作为 `external_dependency` 介入原因，不成为第三个用户责任方；活动 execution 统一进入 `awaiting_human`，创建 attention item，并释放 Runtime 进程但继续持有 lane。
- 外部依赖的原因与恢复条件来自 accepted ledger handoff；条件缺失时显示稳定兜底说明。应用重启、detached Run 完成与 canonical Case 对账都必须收敛到同一人工介入状态，不能生成“Runtime 丢失”恢复项或自动重试依赖。用户点击“已处理，重新检查”后，系统才以同一 task session/thread 启动 fresh Runtime。
- Recovery、配置缺口和交互式 CLI 接管可继续保留为内部原因或处理场所，但只要下一步必须由用户动作触发，Command Center 的当前责任方统一为 Human；可由 Coordinator 自动重试或监听完成的远端收尾仍归 Automation。
- 全局自动领取已开启但待处理任务均因未绑定或未授权而不可执行时，页面显示“待处理任务尚不可领取”，列出首要原因并提供“允许此项目自动领取”或“配置项目”动作，不显示“队列已清空”。
- 人工介入是所有 Automation 无法自行推进事项的统一 Runtime 子状态，不直接等同于远端已阻塞。授权、事实、决策与外部依赖均保持任务为进行中并标明具体原因；只有 Work 任务事实要求时才更新远端为已阻塞。
- Work Sync 发布的本地状态变化、补取、后台对账、应用重启和网络恢复不能把“等待人工”改为“执行中”，也不能替代用户提交介入说明。
- 人工事项存在时，Automation 继续观察 Work 发布的本地任务状态；取消、改派、阻塞或权限撤销等终止性变化进入 Recovery Center，无冲突变化保持原人工事项，两种情况都不自动继续 Agent。
- 状态写回失败时，系统不推断服务器结果，不领取下一任务。
- 服务器已确认进行中但 Runtime 启动失败时，任务保持进行中；系统冻结所属 lane 并进入 Recovery Center。用户可重试同一执行；若该任务已有持久 Agent thread，也可输入说明并继续；系统不自动回退为待处理，其他 lane 不受影响。
- 活动任务被外部更新为已取消、已阻塞、转移项目或失去权限时，系统请求对应 Runtime 在安全停止点收束，保留证据并冻结所属 lane，直到服务器事实与本地运行重新一致。
- 多个客户端争抢同一任务时，以 Work Sync 发布的服务器条件式更新结果为准；本地状态未进入 `in_progress` 时 Automation 不得创建 Runtime。
- 未绑定工作区、缺少项目权限或同一规范化 workspace lane 存在多个进行中任务时，系统进入该 lane 的需处理状态，不静默选择执行目标；不同 lane 各有一个进行中任务是正常状态。
- 只读审查不会改变 Runtime；用户选择“介入当前运行”后才获得输入与控制能力。
- 旧完成结果保持只读；只有已完成待办的结果审查提供独立“提出验收问题”输入。提出后新增问题项和用户消息，不修改旧 Run、旧 Case 或来源待办状态；已验收待办不提供该输入。
- 验收问题队列和普通待办队列在信息架构、计数、筛选和排序上彼此独立；两类工作在同一 workspace lane 共享串行仲裁，lane 与全局槽位是否空闲只影响问题项何时从 queued 进入 running，不改变它属于哪条队列。
- “仅看验收问题”只隐藏普通待办指标、列表和普通最近完成投影，保留全部活动执行与恢复状态；它不把验收问题计入待办状态，也不改变两条队列的排序、lane 串行租约或全局容量。
- 一个验收问题项显示稳定标识、来源待办、问题摘要、状态、当前 Case/Run、最近进展和阻塞/人工责任。多个问题项按创建时间分别展示，不合并为待办的一条备注。
- 每个远端待办拥有唯一的任务会话。Workbench 和待办 Chat 读取该会话的人工讨论、初始 Run、续接、人工介入、送达回执和收束消息；自由 Chat、其他待办以及归属不明的历史消息不得混入。
- 同一待办的续接保持在同一 Workbench 会话和持久 Codex thread 中；fresh Case State 校正事实与授权，Run 或 turn 切换不创建新的待办对话。
- Workbench 中间区域直接复用 Chat Conversation Surface。消息 DOM、Markdown、代码复制、reasoning、工具/权限状态、流式更新、滚动锚点和“回到最新”只有一份实现；两处不建立平行的消息渲染与浏览分支。
- Conversation Surface 只承载用户、Agent、reasoning、工具和权限消息。candidate、Round、gap、writeback、fresh-read、handoff、结构化结果、验证和 ledger 结果进入左右面板；原始 JSON envelope、逐 token 文本 delta、逐字符 reasoning delta 和连续命令输出不直接呈现为普通用户消息。
- Workbench 的窗口壳、左右信息栏和底部输入区保持固定；只有中间消息列表沿垂直方向滚动。左右信息栏内容超出时在各自区域独立滚动，不推动输入区离开窗口。
- 左右面板以 state-driven loop 状态为主，按实际 round 顺序展示 selected gap、Agent 工作摘要、transition/closeout 结果、等待人工和 Case 收束；Agent 的自然语言进度、判断与最终结果继续使用共享 Conversation Surface 的主要消息样式。
- Codex reasoning 只有形成非空可读文本时才进入时间线。流式 reasoning 保持展开并原位更新；完成后默认收起为“思考过程”，用户可以按需展开原文。空数组、空字符串和仅空白 reasoning 不产生占位行。
- Agent 受输出 schema 约束时，Runtime 把 Codex 返回的结构化 payload 识别为结构化结果，不把序列化 JSON 当作 Agent 正文气泡。Agent Loop 或收尾事件提供的自然语言 summary 作为正式 Agent 消息；结构化结果以低强调专用查看器保留 schema、关键字段和可展开原始数据，字段值保持 Codex 原值。
- 每次工具调用只占一行，展示状态、动作和目标，例如“读取 renderer.js”“运行 164 项测试”“更新 styles.css”；文件内容、命令 stdout/stderr、原始参数和协议载荷不进入主消息正文，需要诊断时从证据入口查看。
- 用户停留在消息底部时，新消息自动跟随；用户向上浏览后系统保持当前位置并显示“回到最新”，直到用户主动返回底部。
- 等价命令已经在同一工作区运行时，后续调用显示为“复用进行中的命令”，不新增重复进程；长命令等待期间由 Runtime 事件更新状态，不通过新增模型轮询制造进度。
- Token 用量异常只产生软提示和诊断入口。页面不提供基于固定 Token 总量或总轮次自动停止当前 Case 的默认控制；恢复边界仍由状态进展、证据和人工判断决定。
- 普通用户使用验证码登录，不直接填写 access token。服务地址和调试认证位于折叠的高级设置，不参与默认登录路径。
- 发送验证码与提交登录是两个独立动作。验证码发送成功后锁定重发按钮 60 秒，但目标地址和验证码仍可编辑。
- 未登录状态不渲染可交互的 Automation Workspace，也不提供关闭、返回或跳过登录门禁的动作。
- 只有连续超过七天没有有效登录活动、refresh token 缺失或过期、或服务端明确拒绝凭据时，会话才进入失效；系统不自动弹出可输入表单，主页面显示认证失效状态，用户通过“重新登录”进入设置覆盖层。临时网络和服务错误保留会话并进入同步恢复。
- 会话失效只阻止 Work Sync 的远端同步，不阻止本地 canonical Case 对账。Case 已关闭时当前运行明确显示“Case 已完成，等待 Work 同步”，责任方是 Work Sync，而不是 Runtime 或 Automation Coordinator。
- 退出登录由 Work 清除远端身份与本地 Task Projection；本地项目、工作区绑定、Runtime 历史和代理设置保留。若存在活动任务，退出前展示影响确认并安全停止自动化。

### 信息架构

#### 应用壳

- 左侧固定导航展示产品级页面入口，不放置 Automation 项目列表、独立“添加本地项目”、独立“本地 Runtime”或独立“Work Sync”入口。
- 顶部产品集控件展示当前 Workset 名称、产品数量和“项目集全部”或单个项目范围，并提供“管理项目集”；该控件由 ADVANCE 应用壳共享。
- 左侧底部使用当前用户头像作为账号入口；点击后打开既有账号设置覆盖层。
- 左侧主导航不显示 `TASK STATUS` 或七种任务状态。七状态筛选在 Work 面板内打开 Task Browser 投影。
- 顶部命令栏展示全局产品集范围、管理项目集、“自动领取”总闸、同步和设置入口，不提供全局任务、项目或 Run 搜索；总闸通过说明文本明确只作用于已绑定且已授权的项目。
- 会话失效时，头像账户入口和顶部同步状态共同显示“认证失效”，自动化开关不可用；本地运行历史仍可查看。未登录状态由 Login 页面承载，不显示应用壳。

#### 账号设置覆盖层

- 已登录态展示 Workshop current-user 的平台显示名、当前账号摘要、最近同步状态和退出登录动作；不使用本地配置名或认证目标替代平台显示名，token 与过期时间不直接展示。
- 高级连接设置默认折叠，承载服务根地址与服务名；调试认证能力不出现在普通登录主路径。
- 会话失效态保留账号摘要和失效原因，主动作是重新登录；关闭覆盖层返回只读的 Command Center。
- 账号覆盖层保留原有 Workshop 连接、会话和 Runtime 设置内容；入口迁移不改变页面能力。


#### Codex 配置交互策略

- 任务是分别设置当前设备新建 Chat 会话和新启动 Automation Run 所用的 Model 与 Level；主路径为打开账号覆盖层、分别编辑或选取两组候选、保存、原位确认生效范围。
- 进入已登录设置自动获取清单；Chat 与 Automation 各有两个带候选提示的文本输入框。Model 候选展示模型名称，各自的 Level 候选随对应 Model 更新。切换模型不自动修改 Level 值，用户可按候选自行调整。
- 加载中只锁定刷新按钮，模型和级别仍可编辑、保存。刷新不会覆盖草稿；旧打开周期的异步结果不得更新新打开的设置页。
- 两个场景未配置时均显示 gpt-6-astra / high；旧单组配置首次升级时复制为两组初始值。当前值不在清单或没有匹配级别时仍显示原值、允许保存，并说明可人工输入；不得把服务端推荐值静默选入。
- “刷新清单”使用已保存的代理设置。失败或空清单显示原位说明和重试动作，保留当前输入。页面不呈现原始进程错误、环境或认证材料。
- 设置按分类导航显示当前分区；Chat 默认值、Automation 默认值、YOLO 执行权限分别保存，保存仅锁定对应输入和按钮，原位反馈且保留其他草稿。任务源和代理各自保存，不触发 Workshop 同步、不关闭设置。
- 删除跨分区“保存并同步”；显式同步与登录保留原有同步语义。分类切换不重置输入，关闭重开从已保存值恢复。
- 生效说明始终可见：既有 Chat 会话保留自己的 Composer 选择，正在运行的 Chat turn 和 Automation Run 保持启动时配置，保存不打断执行或替换 thread。候选输入、按钮与反馈沿用既有 Settings Sheet 的中性表面、字段网格、可见焦点和状态播报。
- 同一区域提供“YOLO 模式”复选框，默认未勾选，辅助说明为“跳过命令审批并解除 Codex 沙箱限制。覆盖各处 Agent 调用，应用业务确认仍然有效。”；保存后作用于后续消息、新 Run 和终端接力，正在执行的调用保持原配置。刷新清单不重置勾选；失败保留草稿；关闭重开恢复已保存状态。此开关复用原保存反馈与键盘交互。
- `authentication.html` 的 Codex 编辑、清单失败、保存中、保存成功与保存失败状态投影本策略。

#### 项目绑定选择器

- 选择器列出 Desktop 已有本地项目，并提供同层级“添加本地项目”动作。
- 添加目录成功后，新本地项目立即加入选择器并保持选中，用户可直接确认当前 Workshop Project 的绑定。
- 目录选择取消、初始化失败或路径不可用时保留绑定选择器和原选择，不创建半成品绑定。

#### Command Center 首屏

1. 当前项目范围、项目数量和一句运行摘要。
2. 自动领取状态、需人工处理、运行中、可领取待办四项核心指标。
3. 需要人工判断的 attention strip；没有人工事项时显示低强调的正常状态。
4. 当前运行的阶段条、当前动作和最近事件。
5. 下一队列表格，展示顺序、任务、所属项目、优先级、资格和状态。
6. 右侧展示项目源摘要、运行边界、完成证据和最近完成结果。

#### Intervention Workbench

- 左侧固定当前任务、人工请求、执行边界、已加载事实和当前控制状态。
- 中间直接挂载与 Chat 相同的 Conversation Surface，并使用相同的消息、Markdown、代码复制、reasoning、工具/权限、滚动和“回到最新”行为；消息增长不改变窗口整体高度，也不带动左右栏或 Composer 滚出视口。
- 中间消息列表按“可折叠思考过程 → Agent 正式输出 → 单行工具/权限活动 → 用户输入”组织共享层级，不插入 Automation 专属 Round、gap、ledger 或结构化结果布局。
- 右侧顶部一次展示完整执行时间与累计 gap 轮数；其下按 round 顺序展示每个 gap 的目标、实际工作摘要、结果和 accepted/未收束状态，并保留 Runtime 阶段、证据、Token 用量、软异常、影响与返回自动化动作。
- 普通只读审查隐藏运行控制输入；人工处理模式显示输入区与“提交并恢复自动化”。只有 completed 结果审查显示独立验收问题 Composer；accepted 结果审查保持只读并显示验收通过。
- 对话顶部固定展示当前远端任务 ID、task session 和 Run/续接范围，使用户能够确认所见 transcript 不包含其他待办。
- 消息来源标签只解释“谁产生了这条信息”，thread、turn、round 和 task id 保留为诊断元数据，不成为用户浏览消息的前置层级。
- 工具行使用一致的单行结构：状态图标、动词、目标简称和可选结果摘要。读取类只显示文件路径；命令类只显示命令意图与结果；超过一行的输出只能进入按需证据视图。
- 思考过程使用原始 reasoning 文本，不用 Runtime 生成摘要替代；结构化查看器按 schema 展示原始字段值，并提供二级“查看原始 JSON”，不复制或重写 Agent 的正式自然语言消息。
- Token 用量摘要先区分逻辑总量、缓存输入、非缓存输入和输出，再按 run、round 与 turn 下钻；缓存命中不与非缓存输入合并成单一成本数字。

### 状态流

#### 页面状态

`Work 本地投影就绪 → Command Center 待命 → 自动执行中 → Work 发布完成状态 → 续接`

`应用启动 → Login 恢复会话 → 未登录表单 → 发送验证码 → 提交验证码 → 登录成功 → Command Center 自动同步`

`已登录 → access token 临近过期或首次 401 → 后台刷新并重试 → 保持当前页面`

`已登录 → 七天内发生有效登录活动 → 服务端轮换 refresh token → 会话窗口滚动续期`

`已登录 → 临时刷新失败 → 保留可恢复会话 → 同步恢复 → 重试成功后继续`

`已登录 → 连续超过七天无活动或 refresh token 被明确拒绝 → Command Center 只读 → 重新登录 → 自动同步`

`覆盖安装新版 → 规范化旧 Store → 保留 Workset / 绑定 / 授权 / 活动执行 → 刷新 Project Catalog → 项目行立即恢复 → 逐项目重建任务就绪 → 仅开放健康 lane`

`项目任务同步失败 → 项目行保留并显示同步异常 → 该项目领取冻结 → 自动重试或立即同步成功 → 原绑定和授权继续生效`

`已登录 → 退出确认 → Work 清除远端身份与本地 Task Projection → Login`

`任意 ADVANCE 页面 → 顶部产品集范围 → 选择 Workset 项目 → Automation 项目范围视图 → 返回项目集全部`

`Command Center 双队列 → 开启仅看验收问题 → 验收问题队列与进展 → 关闭筛选 → 双队列`

`Command Center → 选择任务状态 → Task Browser → 返回原项目范围`

`自动执行中 → 需要人工处理 → Intervention Workbench → 恢复自动执行`

`自动执行中 → accepted external handoff → 等待外部结果→ 用户确认已处理并重新检查 → 同一 thread fresh Runtime → 再次介入或完成收尾`

`自动执行中 → 切换到 Codex CLI → 安全停止 Runtime → CLI 接管 → 交还执行权或 Case 已关闭 → fresh Runtime 或完成收尾`

`应用重启 → 本地 Case 对账 → Case 已关闭 → commit pending/running/completed → Work Sync 认证不可用 → 等待 Work 同步 → 认证恢复 → Work 发布 completed`

`任意远端阶段 → 同步或写回异常 → 恢复中心 → 重试成功后返回原阶段`

`领取候选 → 提交 Work Sync → 条件式更新冲突且本地状态不变 → 重新计算队列`

`服务器已进行中 → Runtime 启动失败 → Recovery Center → 重试同一 Runtime / 补充说明并继续 / 标记阻塞`

`Recovery Center 输入说明 → 校验当前 task session 与持久 thread → 启动同 thread 新 Run → 打开 Workbench 并显示“你”的说明`

`terminal handoff 缺少可信 Case 绑定 → Recovery Center → 复用已有 Case / 作为新事项继续 / 补充说明并继续 / 标记阻塞 → 同 thread 建立 trusted receipt 后进入收尾`

`自动执行中 → 服务器状态外部变化 → 安全停止 → Recovery Center → 对齐后恢复队列`

`Command Center 待命 → 无可执行任务 → 保持监听或查看待评审`

`自动领取开启 → 存在待处理但没有符合资格的项目 → 展示项目阻断原因 → 允许项目自动领取或绑定工作区 → 立即重新计算并领取`

#### 任务状态

`待评审(pending_review) → 待处理(pending) → 进行中(in_progress) → 已完成(completed) → 已验收(accepted)`

`验收问题 queued → running → awaiting_human | blocked | resolved | cancelled`

两条状态流仅通过来源引用、同一待办会话和执行租约关联；验收问题状态不回写来源待办状态。

`待评审 / 待处理 / 进行中 → 已取消(cancelled)`

`进行中 → 已阻塞(blocked) → 待处理或进行中`

系统只自动执行 `待处理 → 进行中 → 已完成`。评审、验收、取消和阻塞处置由用户或任务服务器规则完成。

### 响应与恢复

- 首次加载先在 Login 页面展示会话恢复进度；确认认证有效后才显示应用壳，并等待 Work Sync 发布当前登录代际的本地任务状态。
- 验证码发送、登录和退出各自锁定对应动作，不锁定设置覆盖层中的无关设置。
- 登录成功后覆盖层关闭，顶部同步状态立即进入“同步中”；同步失败时仍保留已登录状态并提供重试。
- token 后台刷新不打断用户；临时网络或服务错误保留可恢复会话并显示同步恢复，只有超过七天无活动、凭据缺失/过期或服务端明确拒绝时才显示认证失效提示。
- 自动领取成功后，页面摘要、指标、当前运行和任务行同步变化。
- 自动领取开启但候选被项目条件阻止时，健康状态、attention strip、队列空态和任务 Inspector 显示同一个资格原因；用户完成项目授权或绑定后立即重新计算队列。
- 人工事项通过 attention strip、侧栏数量、任务行和桌面通知共同提示，但不自动打开 Intervention Workbench 或 Personal / Chat。
- 用户提交人工处理后，原文立即作为“你”的消息进入当前时间线，Workbench 显示“正在交给 Controller”，确认 Runtime 接受后返回 Command Center。
- Work Sync 对账失败时保留最近一次成功列表并标记数据时间；用户可请求 Work 重试同步。
- 覆盖安装后的首次启动自动执行确定性重建：旧 Store 中的 Workset、绑定、授权、session/thread、Run 与恢复检查点继续有效，旧任务/标签/游标只作为待重建派生状态，不能成为用户手工修复前置条件。
- Project Catalog 已确认但某项目任务拉取失败时，Automation 保留该项目绑定行、原绑定和授权，显示逐项目错误并只冻结该项目候选；标签拉取失败不能使已确认的任务投影失效。
- Work Sync 未发布 `in_progress` 时不启动 Runtime。
- Work Sync 返回条件式领取冲突时，候选任务保持原本地状态并显示恢复原因；Automation 从后续本地状态重新计算队列。
- `待处理 → 进行中` 已成功但 Runtime 启动失败时保留任务与启动意图关联，冻结下一任务并提供重试启动。
- Runtime result validation、trusted ledger Gate 或 transition 拒绝时，Runtime 不展示 Case 完成、不启动 Git closeout；可修正拒绝先在同一 Agent thread 上进入可见的“Agent repair n/N”状态，向 Agent 提供具体 issue path、reason、被拒 claim 和 fresh canonical state，要求只替换无效 claim 而不重复实现。repair 成功后继续原待办；仅预算耗尽或错误不可修正时进入恢复卡，恢复卡优先展示最终 rejection 原因，不使用未接受的成功 handoff 文案。
- accepted ledger handoff 明确交给 external 时，当前运行进入外部等待，保留 external 责任；它创建 attention item、不进入 Recovery Center、不要求用户填写反馈，也不自动启动替代 Runtime。用户协调完成后选择“已处理，重新检查”。
- Runtime 已返回 terminal handoff、但 Run activity 没有 accepted task-to-Case receipt 时，恢复卡显示“需要确认任务对应的 Case”，且不投影完成或 closeout。卡片提供“复用已有 Case”“作为新事项继续”“补充说明并继续”和“标记为已阻塞”；前两项恢复当前 task session 与持久 Agent thread，分别要求 fresh-read 后提交精确 closed/resolved Case 的类型化复用主张，或创建独立 Case。替代 Run 建立后才消费原恢复项。
- 已绑定持久 Agent thread 的 Runtime 失败卡展示说明输入与“补充说明并继续”；空白说明不提交。提交成功后原文进入当前待办时间线并打开只读审查，新 Run 继续同一 thread；启动失败则保留输入场景和恢复项。
- Work Sync 未发布 `completed` 时保留本地完成证据并冻结下一任务，直到 Work 完成服务器同步。
- 应用重启时先逐 lane 恢复本地活动执行、关联 Run、canonical Case 和 commit 检查点，再等待 Work Sync 恢复本地 Task Projection；只有同一 lane 出现多个进行中任务或无法解析 lane 身份时才触发人工恢复中心。
- closed Case 立即结束 Runtime 执行态；commit 已完成且 Work Sync 不可用时显示等待 Work 同步，不生成“Runtime 丢失”恢复项，也不重复执行 commit。
- 活动 Runtime 期间持续观察 Work 发布的本地任务状态。终止性外部变化先停止本地执行，再允许处理下一任务。

### 输入输出边界

- 输入包括验证码类型、邮箱或手机号、验证码、Workshop current-user 平台显示名、当前 Workset、Work Sync 发布的本地待办状态、本地工作区绑定、项目自动领取授权状态、Runtime 状态和人工消息。
- 输出包括项目范围与本地任务状态摘要、提交给 Work 的任务动作、待办级执行消息流、Runtime 阶段、人工请求、证据摘要、完成结果与恢复状态。
- 任务服务器拥有项目、项目与任务归属及七种任务状态；Runtime 拥有本地工作区绑定、项目自动领取授权状态、全局领取与暂停状态、执行子状态、Controller/Worker 生命周期、事件和 ledger 证据。
- Renderer 与 Automation 不直接访问凭证或任意 Workshop API；远端请求通过主进程 Work Sync 完成。
- 自动化一次可拥有最多 3 条活动 workspace lane，每条 lane 只拥有一个普通待办或验收问题。状态不确定、人工 Gate 或回写失败只阻止对应 lane 的下一项；认证、目录、Store、Runtime host 和应用退出等全局边界阻止所有新领取。

### 线框投影要求

- `default.html` 投影应用壳、顶部产品集观察范围、管理项目集、Automation 的“仅看验收问题”、项目绑定内添加本地项目、头像账号入口、Command Center 待命、自动领取配置缺口、启动同步、自动执行中、交互式 Codex CLI 接管、分别呈现人工决定和外部等待的执行入口、完成续接、空队列和异常恢复。
- `default.html` 还投影普通待办与验收问题双队列总览，以及验收问题等待执行、执行中和需人工状态。
- `../login/default.html` 投影应用启动时的会话恢复、未登录、验证码已发送和登录失败状态。
- `authentication.html` 投影账号设置覆盖层的已登录、会话失效和 Codex 配置状态。
- `intervention-workbench.html` 投影人工处理模式与只读审查模式。
- `runtime-recovery.html` 投影领取冲突、Runtime 启动失败、补充说明并继续、停止当前运行、外部状态变化、同一 lane 多个进行中任务、Work Sync 投影完整性异常和会话失效。
- `eligibility-guidance.html` 投影缺本地目录、待评审、全局总闸关闭与无权限责任交接，并保持与 Today、Organization 和 Work 的原因一致。
- 三个投影保持同一任务上下文和返回路径；Intervention Workbench 不成为 Automation 主导航常驻区域，Personal / Chat 保持独立入口。

## 页面状态

| 状态 | 触发条件 | 关键控件 | 首要动作 |
|------|---------|---------|---------|
| Command Center 待命 | 同步成功且没有活动执行 | NavigationSplitView、双队列表格、Inspector | 开启自动领取或查看两条队列 |
| 独立验收问题队列 | 存在已提交验收问题 | 双队列摘要、问题表格、进展徽标 | 查看问题进展或进入来源对话 |
| 自动领取配置缺口 | 自动领取已开启，存在待处理任务但没有符合资格的项目 | attention strip、项目授权、队列资格 | 允许项目自动领取或绑定工作区 |
| 项目范围视图 | 用户从顶部产品集选择一个 Workset 项目 | Menu、Table、Inspector | 查看项目自动化或返回项目集全部 |
| 仅看验收问题 | 用户开启 Automation 面板筛选 | Toggle、问题表格、进展徽标 | 查看问题进展或关闭筛选 |
| 项目绑定 | 用户为 Workshop Project 选择本地工作区 | Sheet、Picker、目录选择 | 选择已有本地项目或添加后直接绑定 |
| Work 投影初始化 | 应用启动、账号切换、手动立即同步 | ProgressView、toolbar | 等待 Work Sync 或打开设置 |
| 覆盖安装重建 | 受支持旧 Store 首次由新版打开 | 分阶段恢复时间线、项目行就绪状态 | 无需用户操作；按项目自动恢复并只开放健康 lane |
| 项目同步降级 | Catalog 已确认但某项目任务或标签同步失败 | 项目绑定行、同步异常标记、最近数据时间 | 保留绑定与授权，自动重试或立即同步 |
| 自动执行中 | 任务已确认更新为进行中 | ProgressView、DisclosureGroup | 观察、切换到 Codex CLI、停止当前运行 |
| 等待外部结果 | accepted ledger handoff 的下一责任为 external，Automation 无法自行推进 | attention、依赖原因、恢复条件、同一执行标识 | 查看对话或协调完成后选择“已处理，重新检查” |
| Codex CLI 接管 | Runtime 已安全停止且交互式终端已打开 | 当前 Case、执行权提示、Button | 在 CLI 参与或恢复自动执行 |
| 人工介入入口 | Runtime 声明 requires_human，或 Automation 遇到 external dependency | attention strip、原因子类、Inspector | 进入 Intervention Workbench，或确认依赖已处理后重新检查 |
| 完成并续接 | ledger 和远端完成写回成功 | stage strip、Table | 观察下一项领取 |
| Case 绑定待确认 | terminal handoff 无 accepted task-to-Case receipt | Recovery Center、绑定说明、四个定向动作 | 复用已有 Case、作为新事项继续、补充说明或标记阻塞 |
| 无可执行任务 | 没有进行中或待处理任务 | ContentUnavailableView | 查看待评审或刷新 |
| 资格原因就地引导 | 存在候选但当前不可领取 | attention strip、原因摘要、上下文动作 | 修复当前首要原因 |
| 异常恢复 | 同步或状态写回不确定 | Alert、Inspector | 重试或查看本地证据 |
| 人工处理模式 | 用户处理人工请求 | NavigationSplitView、TextEditor | 提交并恢复自动化 |
| 只读审查模式 | 用户查看历史或当前执行消息 | NavigationSplitView、ScrollView | 返回或显式介入 |
| 领取冲突 | 条件式状态更新失败 | Recovery Center、Table | 刷新并选择下一项 |
| Runtime 启动失败 | 服务器已进行中但本地进程未启动 | Recovery Center、Inspector | 重试同一任务、补充说明并继续或标记阻塞 |
| Runtime 说明续跑 | 失败项属于当前任务且已有持久 Agent thread | Recovery Center、TextEditor | 提交非空说明，继续同一 thread 并打开 Workbench |
| 外部状态变化 | 活动任务被取消、阻塞、转移或撤权 | Recovery Center、Alert | 安全停止并对齐事实 |
| 同一 lane 多个进行中任务 | 启动恢复发现同一 workspace 多个候选 | Recovery Center、Table | 只为冲突 lane 选择唯一恢复任务 |
| 停止当前运行确认 | 用户主动停止活动 Runtime | ConfirmationDialog | 安全停止或返回运行 |
| Work Sync 会话失效 | Work 无法继续确认服务器事实 | Alert、Recovery Center | 登录并请求 Work 重新同步 |
| 账号未登录 | 应用启动恢复确认没有远端身份 | Login、Form | 发送验证码并登录 |
| 验证码已发送 | 认证服务确认发送成功 | Form、倒计时按钮 | 输入验证码并登录 |
| 账号已登录 | 主进程存在可用或可刷新会话 | Settings Sheet、账号摘要 | 返回工作区或退出登录 |

## 导航流程

### 进入方式

- 应用启动先进入 Login 会话恢复状态；已认证时进入 Automation Command Center，未登录时留在 Login。
- 桌面通知打开对应 attention item，不直接打开 Intervention Workbench 或 Personal / Chat。
- 顶部产品集控件切换所有 ADVANCE 页面的观察范围；Automation 面板不重复提供项目范围选择器。

### 页面内导航

- “项目集全部”展示当前 Workset 的跨项目聚合；选择单个项目后，指标、状态数量、队列和历史均限定到该项目。
- 项目选择只改变 Command Center 的观察范围；Work 面板的任务状态筛选进入 Task Browser，两种观察动作均不改变自动队列策略。
- 当前运行、队列任务和最近完成项在同页打开 Inspector。
- “处理”进入 Intervention Workbench 的人工模式。
- 当前运行、历史完成项和人工事项的“查看对话”进入 Intervention Workbench 的只读模式，保留左右面板和原 Chat 选择。持续进度更新保留语义未变的按钮节点，悬停和按下后松开均能稳定操作。

### 待复核的 Auto 决策

- 主页面的「待复核的 Auto 决策」使用既有面板、次级表面与可见焦点，随顶部项目范围切换。行内展示项目、待办、决策原因和当前选择。读取失败提供刷新，空态说明当前范围没有待复核决策。
- 「确认当前选择」提交前显示进行状态，成功后在原区块播报，并移除该行。提交失败保留记录，版本冲突提示刷新和核对当前选择。当前选择为空的记录提供「打开 Chat」。
- 「打开 Chat」按待办身份选择对应的统一对话。打开失败时留在当前页面并显示原因。两项操作均可通过键盘触发，确认移除当前行后焦点移至下一条决策或区块标题。主路径与冲突恢复可在 [Automation 原型](default.html) 本地模拟，添加 `?decision-conflict=1` 可触发一次版本冲突。
- “切换到 Codex CLI”从当前运行直接打开目标项目的交互式 Codex 会话；返回 Command Center 后仍能看到该待办由 CLI 接管。

### 离开方式

- Workbench 的“返回自动化”恢复原任务和筛选位置。
- 提交人工处理后，系统自动返回当前运行详情。
- 账号设置、Workshop 登录和工作区绑定完成后返回原页面状态；从绑定选择器添加本地项目不会离开当前绑定流程。

## 交互行为

### 自动化控制

- 顶部“自动领取”控制是否依据 Work 本地状态领取新任务。关闭后 Work 继续同步，Automation 继续展示和完成当前任务；重新开启时从当前本地状态恢复进行中任务或提交一项待处理任务给 Work。
- Automation 页头可以展示 Work 的“立即同步”入口。点击后禁用按钮并显示“Work 同步中…”，请求 Work Sync 执行全局对账与订阅重算；完成后 Automation 仅响应新的本地状态，不把同步动作和执行仲裁合并为一个网络流程。
- “暂停领取”只停止领取新任务，当前任务继续执行；按钮在暂停后变为“继续领取”。
- 项目级“允许自动领取”是独立显式授权。关闭后该项目退出后续领取，当前属于该项目的活动任务继续执行。
- “停止当前运行”请求 Runtime 在安全停止点收束；任务保持进行中并进入恢复状态，不自动取消、阻塞或退回待处理。
- “切换到 Codex CLI”先锁定动作并显示“正在安全停止”，确认 Runtime 进程退出后打开终端并进入 `cli_handoff`；失败时不假装已经交接。
- `cli_handoff` 中“恢复自动执行”是显式交还执行权。系统先对账 Case，再决定启动 fresh Runtime、进入人工事项或直接完成收尾。

### 账号与会话

- “发送验证码”要求合法的邮箱或手机号；发送中禁用重复提交，成功后显示 60 秒倒计时。
- “登录”要求目标地址和验证码均非空；提交期间锁定登录按钮，失败信息显示在表单内并保留输入。
- 登录成功后清空验证码字段、关闭设置覆盖层并请求 Work Sync 初始化本地投影；项目或待办同步失败不回滚登录。
- “退出登录”在没有活动任务时请求 Work 清除远端身份与本地 Task Projection；存在活动任务时先显示影响确认，确认后请求安全停止再退出。
- 会话刷新由主进程静默执行；Renderer 只消费 `logged_out`、`authenticated`、`refreshing`、`expired` 四类可展示状态。
- 成功的验证码登录、应用启动时成功恢复远端会话和成功的 token 刷新会推进最近登录活动时间并将会话窗口滚动至七天；本地页面浏览、普通业务读取、失败请求和离线操作不推进窗口。
- 临时刷新错误保持 `authenticated` 或可恢复状态并允许重试，不清除 refresh token；凭据已过期、被服务端明确拒绝或超过七天无活动时才进入 `expired`。

### Command Center

- 项目来源摘要位于 Automation 内容区，展示当前顶部范围内各项目的本地待处理数量、本地绑定、Work Sync 异常和“允许自动领取”状态；它不是范围选择器。
- “仅看验收问题”位于 Automation 页面头部。开启时隐藏普通待办专属指标和列表，但始终显示当前活动执行、恢复项以及所选范围。
- 自动领取已开启但候选均不可执行时，attention strip 优先显示候选数量、首个阻断原因和直接修复动作，不使用正常空队列提示。
- 指标卡可过滤关联任务，但不改变自动化策略。
- attention strip 始终位于当前运行和队列之前。
- 当前运行只展示四个可理解阶段、当前动作和最近三条语义消息；细粒度事件不进入主页面。
- 队列行、当前运行、attention item、最近完成项和确认对话使用同一个待办展示标题：正文连续空白折叠为一个空格，最多 64 个 Unicode grapheme clusters，超限时以前 63 个加 `…` 呈现。标题保持单行，完整正文不进入这些紧凑区域。
- 队列表格先固定当前进行中任务，再按优先级降序、确认时间升序、项目 ID 和任务 ID 排序。
- 最近完成项只展示结果摘要与审查入口，不自动打开对话。

### Intervention Workbench

- 人工请求固定展示原因、决策问题、影响范围和恢复条件。
- Workbench 顶部只显示当前待办的统一展示标题，并以任务 ID、session 和 Run 作为独立元数据；标题保持单行和固定高度，超长正文不会撑高工具栏。左侧上下文可展示一次保留换行的完整待办正文，不在顶部或任务 Inspector 再复制同源正文。
- Workbench 打开时必须携带当前任务的 session 归属；归属不明的消息默认隐藏并进入数据异常证据，不回退加载项目默认会话。
- 同一待办的初始执行、续接、人工输入、恢复与收束按时间合并；Run 或 continuation 归因保留在左右面板，不向共享消息列表插入专用分隔组件。
- state-driven loop 的 Round、gap、阶段、writeback 与 handoff 变化进入左右面板的逐 gap 执行全貌；Agent 的进度说明、判断和最终结果呈现为共享对话主要内容，用户输入保持独立对齐。
- 非空 reasoning 在生成期间展开并原位更新，完成后默认收起且可展开；没有可读文本的 reasoning 不进入消息列表。
- `arckit-agent-loop-result/v1`、`arckit-task-closeout-result/v1` 等 schema-bound 输出进入右侧执行详情查看器。查看器显示 schema 和原始关键字段，原始 JSON 保留在二级展开区；对应 Runtime 语义事件的自然语言 summary 仍作为 Agent 正式消息。
- 每个工具调用呈现为一条不换行的活动行。读取文件时只显示“读取 + 相对路径”；搜索、编辑、构建和测试只显示动词、目标及成功/失败摘要，不渲染文件正文、完整 diff、stdout/stderr 或原始 tool payload。
- 流式 Agent 输出更新当前消息，不为每个 delta 新建 DOM 节点；工具活动只在 started/completed/failed 状态变化时更新同一行。
- 消息列表与页面壳分离滚动。用户位于底部附近时保持最新消息可见；用户主动上滚后停止自动跟随并显示回到底部入口。
- 执行 Inspector 默认展示完整墙钟时间、累计 gap 轮数和逐 gap 列表，再展示当前 Run 用量；用户可按 run、round 和 turn 展开 Token 构成、上下文占用、模型耗时、命令等待和工具调用次数。
- 当检测到重复命令、长命令期间的模型轮询、上下文持续增长但 Case State 无进展、Worker 目标变化仍复用 thread 或 Review 引用失败时，Inspector 显示可解释的软异常和证据链接；提示本身不暂停 Runtime。
- 用户提交后输入区锁定，直到 Controller 接受或返回错误。
- 用户不提交而返回时，任务保持等待人工，串行队列继续冻结。
- 普通只读模式不展示运行控制 Composer；“介入当前运行”需要明确操作。completed 结果审查的验收问题 Composer 独立创建问题项，不改变旧运行；accepted 结果审查不显示 Composer。

## 弹窗/对话框

| 名称 | 触发 | data-kit | 内容 |
|------|------|----------|------|
| 停止当前运行 | 用户停止当前 Runtime | ConfirmationDialog | 停止影响、远端状态、确认与返回 |
| CLI 启动失败 | Runtime 已停止但终端或 Codex 无法启动 | Recovery Center | 重试切换、恢复自动执行或标记阻塞 |
| 同一 lane 多个进行中任务 | 启动恢复发现冲突 | Alert | 冲突任务、lane 冻结原因、进入恢复中心 |
| Work Sync 会话失效 | Work 同步返回未认证 | Alert | 账号状态和设置入口 |
| 活动任务期间退出 | 用户在已登录设置中退出 | ConfirmationDialog | 当前任务、远端状态、队列冻结影响与取消/继续退出 |
| 项目列表拉取失败 | 无法确认当前用户的项目范围 | 恢复中心 | 冻结新任务领取并重试项目同步 |
| 单项目任务拉取失败 | Project Catalog 仍确认项目可访问 | 项目绑定行的同步异常与最近数据时间 | 保留项目、绑定和授权，只冻结该项目并自动重试 |
| 单项目标签拉取失败 | 任务事实已确认但标签补充信息不可用 | 项目绑定行的降级提示 | 保留已确认任务资格并后台重试标签 |
| 单项目待办拉取失败 | 其他项目仍可确认 | 项目行与队列提示 | 排除该项目并重试，不影响已确认项目 |
| 实时连接中断 | 已有快照仍可展示 | 命令栏连接状态、项目行提示与“立即同步” | 自动重连；需要时可主动同步，不启动分钟级轮询 |
| 旧服务兼容连接 | 握手没有事件版本与最新 ID | 命令栏“实时兼容连接”与最近刷新时间 | 在线通知触发刷新；重连读取当前态，不补历史消息 |
| 事件游标补取中 | 连接已恢复但连续性尚未确认 | 命令栏“正在补取”与最近游标 | 完成补取和项目刷新后自动恢复实时 |
| 事件游标过期 | 服务器无法连续重放旧事件 | 项目级恢复提示 | 自动执行该项目全量刷新并建立新游标 |
| 任务缺少有效项目归属 | 无法建立工作区与状态写回边界 | 数据异常提示 | 排除任务并查看原始来源 |
| 停止当前运行 | 用户主动停止 Runtime | ConfirmationDialog | 安全停止影响、任务仍为进行中和恢复入口 |
| 外部状态变化 | 活动任务的服务器版本发生终止性变化 | Alert | 安全停止进度和事实对齐动作 |

## 错误处理

| 错误类型 | 展示方式 | 恢复操作 |
|---------|---------|---------|
| 未登录 | Login 全页门禁 | 登录成功后进入 Command Center 并同步 |
| 会话过期 | Command Center 状态条和设置入口 | 重新登录后同步 |
| 验证码发送失败 | 设置表单内联错误 | 修正目标地址或重试 |
| 验证码错误或过期 | 设置表单内联错误并保留目标地址 | 重新输入或重新发送验证码 |
| token 临时刷新失败 | 主页面同步恢复提示并保留旧快照 | 网络或服务恢复后重试，不要求重新登录 |
| token 已过期或被拒绝 | 主页面认证失效提示与只读快照 | 重新登录后全量同步 |
| 拉取任务失败 | 保留旧列表与数据时间 | 重试同步 |
| 更新为进行中失败 | 当前候选任务显示失败，不启动 Runtime | 重试状态更新 |
| 领取版本冲突 | 候选已被其他客户端修改 | 队列行提示 | 刷新并选择下一项，不启动 Runtime |
| Runtime 启动失败 | 任务已是进行中但没有活动进程 | Recovery Center | 重试同一启动意图或标记阻塞 |
| Codex CLI 启动失败 | Runtime 已安全停止但交互终端未启动 | 当前任务恢复提示 | 重试切换或从 fresh Case State 恢复 Runtime |
| Case 对账失败 | CLI 接管后无法读取对应 active/closed Case | 当前任务恢复提示 | 查看 Case 证据并重试，不从旧 run 推断完成 |
| 更新为已完成失败 | 显示本地完成、远端未确认，冻结下一任务 | 重试回写或查看证据 |
| Runtime 执行失败 | 当前运行展示失败阶段与责任方 | 重试、人工介入或标记阻塞 |
| 活动任务被外部修改 | Alert 与安全停止进度 | 对齐服务器事实后恢复队列 |
| 工作区未绑定 | 队列资格列显示不可执行 | 绑定本地工作区 |
| 项目未允许自动领取 | attention strip、队列空态和任务 Inspector 显示同一原因 | 允许此项目自动领取 |

## 加载策略

| 场景 | 策略 |
|------|------|
| 首次加载 | Login 先恢复账号；认证有效后再显示应用壳并恢复项目、各项目待办和 Runtime |
| 覆盖安装首次加载 | 先规范化旧 Store 并保留控制事实，再刷新统一 Project Catalog 和逐项目 Task Readiness；无需退出登录、清缓存或重建绑定 |
| 登录提交 | 保留设置覆盖层和表单内容，只锁定认证动作 |
| token 刷新 | 后台刷新，不替换当前内容；临时失败保留会话并进入同步恢复，凭据失效或超过七天无活动才进入认证失效态 |
| Work 后台同步 | Automation 保留本地内容，只显示 Work Sync 提供的同步状态和数据时间 |
| Work 本地状态变化 | 重新计算对应项目候选和外部变化恢复；Automation 不处理 WebSocket、REST 或游标 |
| Work 实时重连 | 页面展示 Work Sync 提供的连接、补取和兼容状态；Automation 不参与连接恢复 |
| Work Sync 不可用 | 保留本地内容和数据时间，显示连接异常、“可立即同步”与自动重连状态；受影响项目候选冻结 |
| Work 事实对账 | Work Sync 每十五分钟执行一次，并在启动、系统唤醒、网络恢复和旧服务重连时按契约执行 |
| 手动立即同步 | 用户点击页头入口后请求 Work Sync 全局对账和订阅重算；Automation 只响应后续本地状态，同步不会解除人工 Gate |
| 项目切换 | 顶部产品集先更新全局范围标题，再刷新 Automation 的该项目指标、待办和历史 |
| 仅看验收问题 | 保留活动执行与恢复状态，就地切换普通待办投影和验收问题投影，不重新同步项目 |
| 状态更新 | 锁定当前任务动作，不阻塞查看其他内容 |
| Runtime 事件 | 在内存中合并高频 delta，并按有界刷新节奏更新共享 Conversation Surface 的 Agent/reasoning/工具/权限消息，以及左右面板的结构化结果、Loop 状态、逐 gap 全貌、命令等待与 Token 用量；同一 thread 的累计快照只取最新值聚合，避免重复计数 |
| CLI 接管同步 | 只读取绑定 Case 的 canonical active/closed 状态；不轮询或解析终端 transcript，不以终端进程退出推断完成 |
| 本地任务状态 | 活动任务持续观察 Work 发布的状态，终止性变化立即进入恢复；领取和完成动作提交 Work，不自行远端确认 |
| Workbench 对话 | 先确认当前待办的 task session，再把该待办跨 Run 和 turn 聚合后的用户、Agent、reasoning、工具与权限消息交给 Chat 同一 Conversation Surface；不读取项目默认会话，也不把 Automation 专属状态、原始 delta、文件正文或命令输出作为普通消息 |
| 待办标题 | 从当前完整正文生成统一的 64-grapheme 单行展示标题；历史 session 只读标签可保留生成时快照，活动任务、顶部标题和确认对话不得把快照当作正文或写回服务端 |
| Workbench 执行全貌 | 同步聚合同一 task session 全部 Runtime runs 的首次开始、最终结束、实际 round、selected gap、Agent summary 和 trusted closeout；右栏先显示完整墙钟时间、累计 gap 数与逐 gap 结果，再按需加载 Run、round、turn 用量和软异常证据 |

## 账户与 Runtime 完整原型

账号状态辅助稿 `authentication.html` 的完整可操作补充位于 `../project-workbench/default.html` 左下个人中心。能力逐项对应当前生产设置区，覆盖邮箱/手机、任务源三种认证、YOLO、两组模型、代理、同步及产品反馈。依据与本轮体验优化见 `../project-workbench/account-capabilities.md`，不改变 Automation 执行控制的归属。

## 全局上下文原型

`default.html` 使用 `_shared/global-context.js`、`global-shell.js` 与 `context-pages.js`，连续演示 CONVENTIONS.md 定义的产品范围、对象选择、草稿和统一顶部能力；页面专项状态图保留在 `page-states.html`，其旧窗口壳仅作历史示意。原型保存及运行状态均为浏览器本地模拟，服务调用和页面专项深层操作的验证边界沿用各自说明。
