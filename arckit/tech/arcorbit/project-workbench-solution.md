# 项目事情台与 Agent 场景组合

## 范围与职责

项目事情台是独立生产页面，承接用户以事情为中心的讨论、执行、检查和介入。旧 Today、Chat、Product、Idea、Work、Automation、Release、Operations、Feedback、Organization、Engineering 的页面与业务实现保持独立；应用壳负责四组直接业务导航，Thing 与 Chat 并列，默认路由为 Automation。Thing 不渲染全局项目导航，旧持久筛选中的项目范围忽略，以跨项目列表恢复当前事情及草稿。

此域与 desktop-execution-solution.md 的职责分开：后者定义现有执行及自由 Chat；本方案定义事情主会话、结构化场景与业务能力适配。它复用原协调器，不复制 State Driven Loop、技能选择或 Git 交付策略。

## 状态所有权

| 数据 | 权威来源 | 新界面读取方式 |
|---|---|---|
| 事情正文、执行人、状态、父子关系 | Workshop 任务服务 | WorkSync Task Projection 与原业务命令 |
| 共享文本、链接、文件及留言 | Workshop attachment 服务 | 带事情身份的既有附件 API |
| 项目事实、Case、Loop | 项目 development ledger | Runtime 的可信结果及账本引用 |
| 运行、停止、恢复、验收问题 | Automation 与 Run Manager | execution_id、历史记录与运行详情 |
| 计划、约定、完成标准、上下文选择、结构化报告 | 账号隔离的本机场景存储 | revision、请求标识、原子落盘 |
| 文件成果 | 项目工作区的实际文件 | 校验 realpath 范围，预览计算 SHA-256 |
| 文本/工具/审批消息 | 主会话及运行活动 | 选中事情的按需投影 |

本机场景不是远端共享任务字段的副本。结构化工作报告带 Agent 声明来源；文件声明不等于文件已验证，Git 结果不等于发布完成。留言对任务协作者可见，本机约定、标准及 Agent 对话不隐式同步到其他设备。

## 事情与主会话

事情业务身份持续存在；本地 automation-task session 记录 task_id、remote_project_id 和工作区。已有事情先找现成 task session，新的首次讨论按需创建。Automation 首次启动也复用该 session。

Codex thread id 使用 Run Manager 原持久绑定文件。新 Chat 在首次 turn 前通过 onThreadBound 保存绑定；后续讨论读取相同绑定，Auto、恢复、验收修复、验证及 Git 收尾复用同一 thread。会话可以有多次 turn/Run，但不派生 Controller、Worker 或 Review 会话。

共享 task-turn-lock 排除同一事情的 Chat/Auto 并发；自动队列跳过当前讨论中的事情。Chat 轮结束释放其进程拥有权，后续 Auto 可以重新加载同一 thread。Runtime 运行确认终止并完成状态保存后释放执行拥有权。

暂停先调用原停止协议，等待进程确认退出，再开放讨论。讨论不自动恢复执行；用户显式继续才授权原执行恢复。原任务与 Case 结果独立于停止状态。

## 按事情发起 Auto

requested_tasks 是产品层的显式执行请求，保存 task_id 到项目的映射。新页面的 Auto 只登记当前事情，不开启全局自动领取或改变整个项目的授权。请求仍经过当前执行人、工作区绑定、任务源可信度、Setup、workspace lane、并发上限和暂停检查。任务开始后消费该请求。

旧全局 enabled/project_participation 继续使用原语义。队列暂停期间显式事情保持排队。事情状态与此设备的执行模式分别显示。

## 命令、工具与事件

Thing 的同步命令向 Work Sync 提交一次目录范围对账：无指定项目时覆盖全部可访问项目，指定项目时覆盖该项目与既有后台需求的并集。Work Sync 统一认证、读取目录、去重项目并以最多四项目并发加载任务及标签；Thing 不在对账后重复逐项目加载。健康项目正常提交，失败保留项目级错误并由命令向页面报告。并发期间追加的请求保留其范围，后续对账代际消费该范围；后台周期对账和订阅范围仍由既有 Workset 与自动化需求决定。

ProjectWorkbench 提供 snapshot、detail 和 command 的受限 IPC。场景命令携带 task_id、expected_revision、request_id 和类型化 payload。相同请求重放不产生第二个场景事件；旧版本拒绝并保留输入。目标正文变化使已检查标准失效。

首次创建先保存请求收据；已确认远端 task_id 后重试直接使用相同事情。远端结果不确定时不盲目再次创建，界面要求先同步核对。源服务仍执行其自身权限和状态校验。

Agent 使用 arcorbit_scene_read、arcorbit_scene_update、arcorbit_capabilities、arcorbit_call。场景更新允许工作报告和待采纳建议；完成验收、Auto 授权与用户控制不由普通报告推导。UI 与工具到达相同服务命令。软件能力适配器注册 Platform、Release、Product 与 Engineering 的已有操作，必要的用户确认发生在实际调用前，并在确认后重新检查账号与范围。

能力目录是业务操作适配层，与 Runtime 的技能 manifest 分离。Skills 仍由完整 Agent 原生选择；不按页面固定 worker，不把业务能力目录当作技能白名单。

## 自动执行的工具接入

Desktop 维护只监听 127.0.0.1 的工具桥。每个 Run 使用随机短期 token，绑定账号、事情、本地工作区和 run_id；token 只通过子进程环境传递，不进入 renderer、任务正文或持久运行记录。桥拒绝跨 Origin、无授权及超长请求，并在每次调用核对当前账号与工作区。

Codex adapter 将工具声明与现有 scene skills 工具组合。已有 thread 恢复不能新增 thread/start 的 dynamicTools，因此同一工具桥也提供标准 MCP 接口：在 thread/start 与 thread/resume 的受控 config 中设置本机 URL 和令牌环境变量名。每个 Chat turn 也有独立短期授权，结束后撤销；秘密只在进程环境中，不写配置。原生工具与 MCP 都到达同一命令实现。普通任务外执行不注入此桥；Run 完成后撤销 token，进程重启后重新授权。工具输出携带真实结果与场景 revision；关键业务变更保存关联 request_id、操作者、时间和消息来源。

## 界面投影与恢复

四类详情读取结构化场景、任务源事实和选中事情的运行证据。消息仅按用户主动触发展示，中央详情 inert，右列表仍可操作；关闭恢复原阅读位置。运行状态弹层读取所有项目在此设备的实际执行，并跨项目定位。

草稿与阅读位置按账号、事情和标签页存储。后台刷新合并当前对象，保留草稿、焦点及选择。只加载选中事情的最新运行内容；历史运行按点击读取，不在概览重建全部历史 transcript。

Thing 将连接状态通知与内容失效分开：`work.sync`、`work.syncing` 不触发 snapshot/detail 读取。内容通知在 180ms 窗口合并；不同项目的变化刷新跨项目列表并复用当前事情详情。当前事情所在项目的内容变化、无范围通知、用户操作和周期校验仍确认详情及附件。Automation 通知通过当前事情、账号、工作区绑定、场景 revision、相关运行及子事情依赖判断详情是否失效，连接健康和其他项目运行变化不使详情失效。附件响应不另设跨账号缓存。

刷新采用 single-flight；读取期间的内容失效保留到下一轮，用户显式刷新消费已有排队通知。详情请求失败不推进复用标识，任务切换使用 selection epoch 拒绝旧详情；账号范围切换清除旧详情，已移除事情不保留原详情。没有首次加载状态时不先重绘一遍旧内容，未变化详情复用已渲染内容。snapshot 携带轻量同步健康，主壳据此更新全局顶部栏的同步状态与时间戳而不读取旧页面全量数据。

旧页面访问时恢复原最小窗口边界；新事情台允许窄窗口布局。场景 HTML 由注册组件渲染，文本按受限 Markdown 转义，Agent 不生成任意 HTML 或操纵 DOM。

### 同级 Chat 页面布局

Chat 使用独立 `chat-layout.css` 调整中央对话、左侧分组会话及窄窗抽屉，保留既有 Chat State Coordinator、Conversation Surface 与 IPC。页面控制器统一设置 workspace surface：Thing/Chat 最小 390×640，其他页面恢复 1100×720；Thing 子视图不再异步覆盖窗口模式。抽屉打开时正文 inert，选择、新建、离页与跨断点关闭抽屉；Esc 恢复按钮焦点。原型模型与样本不进入产品代码。

## 统一全局上下文

Renderer 持有产品集与产品观察范围的唯一状态。Chat 新建目标继续使用已有的项目绑定映射，历史会话列表由主进程按账号和会话权限投影。Thing 与业务列表使用 project_id 消费全局范围。Today 单独维护页内项目选择，项目栏投影产品集成员与全局观察范围的交集，不从 Today 配置记录反推成员；全部范围包含全部成员，单项目范围仅包含该成员。顶部主动范围变化单向设置 Today 局部选择，Today 点击不调用全局范围更新。成员与范围变化校验局部选择，失效时回到当前范围内全部项目；Today 的全部项目汇总、责任和配置投影均不得越过该范围。Today 必要本机记录按稳定项目身份惰性初始化，已有记录复用，失败可重试；迟到响应不恢复旧选择，初始化不隐式触发目录绑定、Setup 写入或 Automation 授权。选择记忆按用户、产品集、产品范围和页面隔离，对象草稿仍按对象身份保存。范围切换递增请求代际，迟到结果不得恢复旧范围对象；后台执行生命周期不因选择变化而停止。公共顶部只绑定现有受限 IPC，不新增权限或任意系统能力。同步摘要分别消费 Runtime task source、Work Sync 与平台错误；手动同步复用已有同步协调器，Git 产品资料发布保持显式独立动作。

Chat 布局以剩余列满宽呈现，`chat-resize.mjs` 用 Pointer Capture 与键盘分隔线维护右栏宽度和输入高度；尺寸保存至本机 localStorage，ResizeObserver 在容器变化时限制尺寸，存储不可用不阻止编辑。项目分组按名称排序，同名按稳定项目 ID；组内按最后提交消息时间和会话 ID 排序。Renderer 按账号、列表视角和项目保存当前窗口的折叠和五条递增额度。列表视角、搜索和分页在 Renderer 本地投影。

Chat Coordinator 以当前账号 scope 校验可见会话，受限 IPC 根据 session ID 写入本机会话元数据中的活跃账号集合。缺省集合为空，历史会话仍由现有授权读取。「全部」读取该授权快照，活跃只用当前账号的布尔投影。Desktop 快照携带读取时的账号 scope，Renderer 仅使用与当前账号匹配的快照。普通 Chat 收到回合启动确认后设为活跃，进行中的 Auto 对话在用户补充消息收到交付确认后设为活跃。同一回合重复的启动或消息交付确认复用原结果，手动移出后旧发送回执不重新加入。

## Chat 的原生待办入口

Chat 与 Thing 的交互式讨论共用 Chat coordinator、session、消息存储和 Codex thread。已有 `automation-task` session 由 Chat 直接选择，不复制历史或另建 thread；普通 Chat 整理为待办时，保留 session id/thread id，补入 task_id、remote_project_id 与账号 scope，并登记既有不可替换的 task thread binding。历史 task 绑定优先于创建新 thread。删除任务会话只隐藏本地 Chat 入口，保留可信绑定及消息，再次打开恢复相同会话。

原生待办能力由主进程授予每轮有效的账号 / 本地 workspace / 远端项目 / session scope，沿既有 loopback MCP 与动态工具协议提供。能力不依赖待办已经存在：普通 Chat 可列举、读取和创建当前绑定项目待办。Agent 明确指定将创建结果关联当前会话，其他创建结果只保存来源关系；不会自动成为子任务或更换主待办。创建请求有稳定幂等标识，未知写入结果不盲目重试。

主进程复用 Workshop 项目授权、task 创建命令、Work Sync 和任务执行锁。读取/更新前校验最新账号、项目绑定及对象可见性；更新携带读取版本，不覆盖变化的内容。Desktop 校验读取摘要后，将 `{content,state,priority}` 的 expected 前像传至 Workshop `PUT /tasks/:id`；服务端把前像放入同一 UPDATE 的 WHERE，未命中返回 409。该约束要求包含条件更新支持的服务端，旧服务端部署不作为并发保护已生效的证据。Chat 中旧 `arcorbit_call task.update` 入口不绕过这一版本契约。活动任务 owner 存在时不抢占执行；点击待办不调用 Automation enqueue。执行用户请求仍发生于同一 Chat thread。原生调用回执成为真实对象消息，普通 Agent 文本不是业务成功凭据。

能力 / Skill / 文件 / 待办引用作为会话草稿结构保存，发送时固定为该消息的上下文。原生意图通过明确工具描述交给 Agent，不使用 renderer 关键词模拟执行。Skill 候选来自当前 scene 的可用配置与 Codex 发现；文件候选由主进程在当前工作区内枚举，路径不得越过 realpath 边界。引用只提供定位信息，实际读取结果由工具活动表达。

模型和推理级别仍使用既有配置与 turn 快照接口，Composer 仅合并其交互入口。菜单独立锚定入口向上展开；能力候选区独立滚动，搜索与技能设置常驻。顶部栏沿用生产实现，不复制原型中的共享壳脚本。

接入依据：`src/chat-coordinator.mjs` 的 getTurnContext/onThreadBound 钩子、`src/workbench/agent-bridge.mjs` 的逐授权 MCP、`src/workbench/task-turn-lock.mjs` 的跨讨论/Runtime 锁，以及 `src/desktop-run-manager.mjs` 的不可替换 task thread binding。方案规定需兑现的行为，生产验证由对应实施证据提供。

## Work 与 Chat 共享待办详情

Work 的 Chat 入口通过待办远端 project id 查找已绑定本地 workspace，调用现有受限 `chatNativeOpen`，再由 Chat State Coordinator 选择返回的 session id。主进程仍负责账号、项目、待办可见性校验以及同一 task thread 恢复；打开不获取 Automation 执行权。绑定缺失时反馈恢复要求，不选择当前 Chat 项目代替待办归属。

Chat 右栏保存本机会话列表/详情选择；详情身份来自当前 session 的 task_id 与 remote_project_id。Work 与 Chat 共用详情渲染器、操作绑定和 Work-owned Task Projection，包含属性、Markdown、评论、附件、状态动作与验收反馈。渲染缓存、滚动和编辑器按宿主隔离，异步刷新核对当前对象及账号。内容更新消费现有 Work 同步事件，Agent 写入沿用原生工具的版本与权限契约。侧栏切换不重建会话或 Composer；错误、空态与重试不得借用旧会话详情。

## Chat 项目文件工作区

Chat 文件树与编辑器使用独立受限 IPC，主进程从已验证的 session 或临时草稿本地 project id 解析当前根目录。每次操作核对账号、会话归属、项目绑定与 expected workspace；Renderer 提交相对路径和枚举操作，不提交任意根目录或 shell。Release 的远端项目 id 不充当 Chat 的本地项目 id；共享文件服务默认过滤策略不因 Chat 全量展示而放宽。

文件命令集合为 list、read、save、create-file、create-directory、rename、trash、reveal；复制和输入引用由 Renderer 的剪贴板及既有 Composer 草稿通道完成。根目录不能 rename/trash。新建名称和重命名名称均为单个目录项，拒绝空名称、点路径、分隔符和 NUL；目标存在时拒绝覆盖。文件正文及路径均作为数据，不进入 HTML 或命令执行。

list 按层读取目录元数据，不按隐藏名或 Git ignore 过滤；目录优先、名称稳定排序，响应携带 entries、目录 revision 与明确的分页终点/继续标识。客户端提供加载更多，刷新使旧分页失效并重新读取，不能静默遗漏超过 1000 项的目录。entries 区分目录、普通文件、符号链接和特殊节点；链接可见但不递归、不读写目标内容。reveal 定位原始链接本身，trash 移除原始链接本身，不跟随目标。

### 目录观察与缓存对账

目录树是 Renderer 保存的工作区级投影，主进程目录列表是权威快照，文件系统事件只充当失效提示。文件命令与 Git owner resolver 使用同一工作区身份函数，由账号、local project id、项目绑定路径、canonical root 与根目录身份生成 canonical workspace token，替代两个服务各自散落的哈希。独立的文件观察器复用该 owner 解析；Renderer 通过受限 IPC 提交 project/session、expected workspace 与工作区内相对目录集合，不提交根目录。主进程重新解析身份后才建立观察，并向 Preload 事件通道发布 `{workspace, version, invalidated, stale, watch_error}`。事件不携带可直接合并成树的目录项。

观察范围始终包含当前文件工作区根目录，并包含已经物化且处于展开状态的普通目录；不递归预扫描整个项目，也不跟随符号链接。展开集合变化时主进程复核相对路径后增减目录 watcher。收起立即改变本地展开状态并停止不再需要的后代观察，但保留最后一次可信子树并标记下次展开需要对账；重新展开先显示缓存，再后台 list，不进入阻塞 loading。父目录 rename/delete 使父快照失效，重读后同步关闭已经消失或身份改变的后代 watcher。

同一 canonical workspace 组成一个观察 generation；同一 generation 共享 watcher 和单调 version。切换侧栏模式不释放当前 Chat 工作区观察，因此回到文件面板直接消费持续更新的投影。切换 Chat 工作区、账号、根绑定，离开 Chat 页面、Renderer reload 或窗口关闭时释放旧订阅并关闭无订阅 watcher；页面或应用从暂停状态恢复时，先对根目录和仍展开目录执行一次对账，再继续增量观察。任何旧 workspace、旧 generation 或倒退 version 的事件和 list 结果均被丢弃。

每个 watcher 的连续变更在短窗口内合并，默认 200ms；有文件名时使其父目录失效，文件名缺失、rename 语义不完整或 watcher 溢出时使该 watcher 对应目录失效。Renderer 按相对目录去重失效集合，每个目录最多一个在途 list；在途期间再次失效只登记一次后续对账。一个 burst 不按事件次数重复读取，后续对账不会被持续事件饿死。

目录对账从 offset 0 获取新 revision，并继续读取到旧投影已经可见的数量或新目录终点；后续页必须携带同一新 revision。整轮成功后原子替换该目录的 materialized range、total 与 next offset，绝不把新 revision 页追加到旧 revision。对账期间保留旧 entries、选择、焦点、滚动和展开集合；目录初次没有可信快照时才允许在该目录子级显示延迟出现的非阻塞进度。读取失败保留旧快照并标记 stale/error，不能用空数组冒充目录已空。

文件观察器启动失败、运行期 error、事件信息不完整或平台漏报都进入可恢复降级：保留最后成功投影，暴露 watch_error，并以可注入的有界轮询核对根和当前展开目录，活动文件面板默认 5 秒，Chat 活动但文件面板隐藏时最长 30 秒；重新显示、恢复可见、显式刷新和文件命令成功回执均立即触发相关目录对账。成功重建 watcher 且完成一次对账后才清除 stale/watch_error。显式刷新是恢复入口而非日常新鲜度前提。

### 文件树 Git 状态投影

文件树不创建第二个 Git watcher 或重复执行仓库摘要。它消费项目分组现有 `ChatGitObserver` 对同一 canonical workspace 发布的完整状态：文件系统和 Git 元数据 watcher 的 burst 以默认 200ms 合并，读取 single-flight；并发显式刷新复用同一个在途读取，只有在途期间发生的文件系统失效才安排一次后续刷新。30 秒轮询负责遗漏事件对账，失败保留最后成功值及原读取时间；应用窗口获得焦点不触发全项目 Git 刷新。当前文件工作区即使没有展开会话分组，也纳入 Chat 可见项目的 Git observe 集合；离开 Chat、账号或根身份变化时沿既有 release 和 canonical workspace 规则失效。

Git 状态观察在刷新完成时发布单调 version 和最新读取时间。Renderer 在下一个动画帧合并同一 burst，只原位更新项目 Git 摘要和已打开的 Git 面板，不重建会话列表、transcript 或 Composer；会话完成、工作区身份变化和用户显式刷新仍可请求立即对账。

Renderer 只在 Git `project_id + canonical workspace` 与当前文件会话匹配且 version 不倒退时替换整份 Git 快照，不把不同 revision 的路径变化逐项拼接。它把 summary 的 index/worktree/conflict/rename/delete 状态归一为工作区相对 POSIX 路径；当前存在的新路径投影到文件行，删除路径不制造幽灵行，rename 的旧路径只用于语义和祖先失效。根外、非法或无法归一的路径被拒绝并使该快照进入错误恢复，不授予文件访问权限。

每份成功快照建立一次路径状态表和祖先前缀聚合：文件保留 index/worktree 组合，目录聚合所有变化后代的类别与去重路径数，优先级为冲突、已跟踪变化、仅未跟踪，并覆盖从直接父目录到工作区根的全部现存祖先。目录展开/收起只读取该投影，不触发 Git 刷新。干净、被忽略、非仓库和无可信结果分别保持无标记、无标记、明确非仓库、未知；stale/error 时保留最后可信标记并附带面板级状态，绝不把旧项目标记短暂贴到新工作区。

所有路径拒绝绝对路径、上级穿越和根外 realpath；新建检查真实父目录。内容读写拒绝任一路径段的符号链接，普通文件使用 no-follow 打开并复核文件身份；变更串行化到真实工作区，在执行前重新确认归属和路径。列举的完整性不授予跨工作区权限。不能检查的身份变化以冲突结束，不声称 Node 路径检查可以消除任意恶意外部进程的所有 TOCTOU 风险。

read 对普通文件执行 UTF-8 严格解码及 2 MiB 大小检查，返回完整正文与 SHA-256 revision。save 必须携带已读取 revision，采用同目录临时文件、保留文件权限及替换前版本复核；冲突、外部删除、读取上限或权限失败均保留客户端草稿，不自动覆盖或创建。rename 保持父目录且不覆盖目标；trash 仅通过系统废纸篓 API，失败不回退永久删除。操作回执确认后刷新受影响目录和文件身份；未知结果先重读核对，不盲目重试变更。

Monaco 复用已有本地 vendor、通用 worker、CSS 和许可证构建；选择依据是已存在的桌面接入、model/视图分离及主题支持，不引入远端 CDN 或第二套编辑器依赖。语言着色沿用已有注册项，其他文本使用纯文本模式，不承诺 VS Code 扩展或完整语言服务器。加载失败保留 Tab 与草稿并提供重试，不把空编辑器视为成功。

文件会话 key 包含账号、本地 project id 和 canonical root，文件 key 另含相对路径；Monaco URI 使用独立 Chat 命名空间并编码完整 key，避免与 Release model 冲突。一个文件一个 model，Tab 切换保留 model、撤销栈和 view state，仅在用户确认关闭后释放。目录 rename 对后代文件 key/URI 和标题进行一致迁移，保留正文及编辑状态；不能迁移时先解决脏状态，不悄悄丢失。

文件会话是独立于 Chat transcript/Composer 的 Renderer 状态，不创建 Codex session、thread 或 Automation 执行。跨会话与页内导航保留当前窗口文件状态；窗口退出、重载和账号切换通过脏状态拦截完成保存/放弃/取消。根绑定变化隔离旧草稿并禁用保存，避免对新工作区写入。当前约定不提供崩溃或跨设备文件草稿恢复。

异步列表、观察事件、Git 状态、文件加载和保存结果绑定账号、工作区 generation 与文件身份；过期结果不能恢复旧项目内容。保存捕获请求时文本与本地编辑版本，成功只推进相应基线，后续输入继续 dirty。已打开文件由目录/Git 变化提示及重新激活检查磁盘版本；冲突保留草稿，用户明确放弃后才重新载入。窗口恢复、观察恢复和显式刷新执行对账但不替代持续观察。后台 Chat 消息更新不能重建编辑器，隐藏 Chat 仍持续消费会话事件。

验证边界包括 main 身份和路径校验、全部目录项可达、UTF-8/大小/链接限制、版本冲突和变更失败；观察器单测覆盖 burst 合并、单飞后续对账、缺失文件名、watcher error/轮询恢复、订阅释放和迟到 generation；Renderer 单测覆盖缓存展开、分页原子替换、选择/焦点保持、旧 workspace/version 拒绝及 Git 文件/祖先聚合。真实 Electron 使用临时工作区覆盖外部创建、删除、重命名、展开/收起无 loading、侧栏返回、账号/根切换、非仓库和 Git staged/unstaged/untracked/conflict/rename/delete，并检查 watcher 无泄漏、Monaco 草稿不丢和 Chat 连续性。原型只证明模拟交互，不能替代这些生产验证。

待办对话统一边界见 [Desktop 执行方案](desktop-execution-solution.md#待办统一会话与执行接力)。事情台仅保留任务控制和对话导航；打开、定位执行历史、留言交给 Agent 都进入同一 Chat，带入的留言保留为草稿。

## Chat 同事协同

Workshop 拥有独立的协同请求和其追加式消息。请求绑定项目、发起人、接收人、可空同项目待办、当前待回复方和 revision。消息带服务端序号、经过认证的作者和创建时间。每位参与者维护单调递增的已读序号，读取和已读独立于待回复方和请求版本。发起、回复和关闭以客户端稳定标识去重，回复与关闭要求所读取的 revision。同一标识变更载荷返回冲突。

协同 API 按已认证项目成员和请求参与者授权，关联待办本身不扩展访问。请求创建、回复和结束与两个参与者各自的 `consultation.updated` 摘要同事务提交，已读进度只写入操作账号的摘要。摘要包含请求、主题、参与者、当前待回复方、revision、消息序号、个人未读与关联待办状态。往来正文由显式读取请求返回。账号级收件箱在任意项目视图提供相同投递范围，详情、实时投递和事件重放均核对当前项目成员资格。

ArcOrbit 按请求版本和已读序号合并收到的摘要，直接更新列表、提醒、已打开详情的状态和待办入口。详情打开期间收到新消息时提示用户读取最新往来。首次连接建立当前快照，断线后从收件箱游标重放，游标超出保留窗口时重新读取快照。快照合并保留并发到达的新状态，项目和待办可用性通过现有变更提示及定期对账恢复。

ArcOrbit 按账号、远端项目、请求 ID 保存本地会话关联，发起方不迁移原会话，接收方使用有项目绑定的普通 Chat。服务不接收本地会话身份和私有 Chat 历史。接入原生工具桥，按当前回合与本地项目核对请求；发送与结束以当前用户指令授权。事件只更新列表、卡片和提醒，打开协同也不会主动启动模型回合。
