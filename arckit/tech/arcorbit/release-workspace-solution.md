# Release 能力架构

## 分层与复用

Release Coordinator 属于 Desktop 应用层，消费现有 Catalog/Workspace Control、账号作用域、ChatCoordinator 和 Codex adapter。TerminalService、RepositoryService、WorkspaceFiles、TaskService 不依赖 Renderer，也不进入 Automation Kernel。UI 命令和普通 Chat 的发布工具调用同一发布服务。项目身份由主进程解析，Renderer 不能通过任意路径冒充已绑定项目。通用终端、Git、源码与构建服务可由各自调用方使用；Release 页面只消费发布操作和关联运行。

## 第三方依赖

终端采用 @xterm/xterm、fit/search/web-links/serialize addon 与 node-pty；Git 采用本机原生 Git 和 simple-git；编辑和 Diff 采用 monaco-editor。Lazygit 是真实 PTY 中的高级 Git 交互入口。前端依赖使用独立 ESM 构建，资源随包交付；Monaco worker 使用受控打包资源。依赖版本和许可证声明随根 lockfile 与 THIRD_PARTY_NOTICES 管理。

## 身份与状态

project_id 是远端已有项目，workspace 是已授权目录，repository root 与 git common directory 来自 Git 自身。会话固定 account scope、project、workspace 和 thread；绑定改变时旧会话不被迁移。记录按场景/项目分区，目录名使用稳定摘要。会话、任务和终端 ID 由服务生成，所有读写复核归属。

Terminal 输出使用独立增量事件及有界环形缓冲，不进入全量 Desktop Store。终端宿主拥有进程、输入、resize 与 exit 生命周期，主窗口只是订阅者。进程流量使用批次和上限控制。执行上下文与 PID 分开持久化，重启把未结束任务标记中断，不能仅以复用 PID 宣称恢复。

## 任务与文件

任务保存 operation ID、固定 cwd/command、启动时 source commit/dirty、时间、退出码和有界日志。任务创建先持久化再启动，停止清理进程树。自由终端与任务互不混用退出码。package scripts 只从已有项目读取，不创建项目配置。产物打开使用工作区内实际路径，符号链接越界与不支持文件均拒绝。

文件读取和编辑使用相对路径、realpath 边界、字节上限和 SHA-256 基线。保存采用同目录原子替换，保留文件模式；旧基线拒绝覆盖。文件观察使缓存失效，操作前后重新读取。Monaco model URI 固定工作区和路径，切项目不复用错误 model；未保存草稿按文件保留。

## Git

RepositoryService 通过参数数组执行 Git，不拼接 Shell。status 使用机器格式，diff 保留原始补丁。写操作按实际仓库身份串行，执行前核对 HEAD/index/相关文件基线。确认令牌绑定精确参数、作用域和基线；终端不继承 UI 的业务确认令牌。patch 使用 git apply --cached --check 后应用，失败不退化成整文件暂存。

merge/rebase/cherry-pick 冲突是可恢复状态，返回真实 Git 结果；continue/abort 根据当前仓库状态执行。用户开发 Git 不复制 product-git 的 bare repo/独立 index/禁用 hooks 策略。外部 Shell/IDE 可绕过应用队列，服务不声称强制独占；本地构建标注 dirty，正式固定源构建使用明确引用。

## Agent

单次发布的 Agent 会话复用 ConversationSurface、ChatStateCoordinator 与 ChatCoordinator，支持阅读和处理该次审批。普通项目 Chat 负责维护方式。getTurnContext 注入当前项目和动态工具，工具由主进程持有。工具输入、账号和工作区由确定性服务检查，业务状态依据实际执行及回执更新。

长操作返回 operation ID；日志分页读取。Agent 默认使用任务/专属终端，写用户终端需明确选择。对话停止与任务停止独立。thread/start 注册动态工具，恢复由现有 adapter 和实际 Codex 协议保证，不创建额外 Controller/Worker thread。

## 项目发布定义和运行

工作树权威来源为绑定工作区下的 `.arcorbit/releases/<id>.json`。版本 1 使用 `version`、`id`、`name`、`purpose`、可选 `target`、`inputs`、`source`、`executor` 与 `completion`。可选 `archived` 默认为 false，归档以版本校验写回原定义。原稳定 ID 和已有运行引用保持可读。文件名匹配稳定 ID，目录与文件禁止符号链接。写入复用文本基线校验和原子替换；新文件独占创建，逐条返回不支持版本、路径和解析错误。通过工作区刷新重新发现当前文件，已存在的无配置项目以空列表处理。

`source` 声明当前工作区或要求清洁的已检出提交。带有 Git 工作区的运行保存分支、HEAD 与是否含未提交改动。输入为项目声明的具名文本参数；命令通过独立的 `ARCORBIT_RELEASE_INPUT_<NAME>` 环境变量读取，Shell 文本来自定义。命令可设置工作区内的相对目录。Agent 使用保存的指令、输入与当前场景的可用依赖；按需声明使用限定的技能引用和宿主发起的本次调用。

主进程共享发布服务承接 Release IPC 和普通 Chat 的项目级工具，解析账号和工作区，使用定义内容摘要及源状态约束一次运行。每次先持久化发布记录与定义快照，随后委派到 ProcessService 或独立的发布会话；运行 ID 关联两类执行及证据，重启恢复时核对现有执行结果。通用终端、构建记录和发布历史按各自生命周期维护。

页面准备项使用请求标识与持久运行关联，确认取消后撤下准备项。发布启动读取 HEAD、分支、索引和实际工作区状态，排除提交历史、标签、远端列表与 stash 等工作台展示数据。页面在确认与持久化后即收到 `starting`，后台复核版本、工作区与代码来源并更新同一记录。普通 Chat 的既有工具回执仍关联相同运行身份。

完成条件包括 `execution`、`artifact`、`git-ref` 和 `external`。产物条件使用工作区相对 `path` 并核对运行前后的实际文件。Git 条件指定已配置的 `remote` 与完整 `ref`，核对远端实读结果是否命中本次来源 SHA 或执行过程中报告的最终提交 SHA。命令用单行 `ARCORBIT_RELEASE_RECEIPT=` 后接 JSON 报告结果，Agent 用 `release_report_receipt` 提交同一结构。`artifact` 使用相对 `path`，`preview` 使用 `id` 和 `url`，Git、CI、渠道及部署使用 `id` 和可选 `url`。运行中的有效凭证持续关联到该次执行。历史保存定义快照、来源、工作区、参数、执行关联及证据；定义变化或移除后仍可读取旧记录。

普通 Chat 的 `arcorbit_release` 解析当前有效回合的账号、项目和工作区。查询、保存、归档、启动和运行读取沿用同一身份。保存和归档通过 ChatCoordinator 在发起会话中请求审批。工具收到允许后复核回合与工作区，按定义版本保存。「允许本轮维护」仅覆盖当前有效回合的发布方式维护。启动使用独立确认，确认后复核归属、定义摘要及代码来源。Chat 启动回执持久化产品与运行 ID，Renderer 用此身份打开相同 Release 记录。

发布停止按运行 ID 解析受管理命令或该次 Agent 会话。读取记录与打开文件分开，打开时重新校验账号、项目、原工作区、记录的结果及实际路径。多个结果可通过凭证和已观察产物恢复，旧记录兼容既有凭证。链接使用经过校验的 HTTP(S) 地址。预览的已知本机可用性只依据受管理进程或本机端口的当前观察；外部渠道链接由用户打开，链接及已报告编号不会升级交付核验。执行状态、交付核验状态和结果可用性作为不同的事实投影。

命令运行的侧栏读取关联进程日志。用户发送问题时才建立分析对话，按照运行 ID 在发布会话存储中恢复，传入退出码、结果和有界日志。该对话使用只读沙箱且不注册发布工具。读取历史对话保持原记录归属，新问题校验实际工作区绑定。

## IPC、恢复与扩展

主窗口 IPC 校验调用来源，业务接口使用 project ID、session ID 与受限参数。终端字节输入只接受已创建且归属当前范围的会话；不开放主进程任意执行 API。账号退出关闭旧 scope 的活动与会话。窗口切换保留活动；应用退出清理子进程。

后续 MCP/CLI adapter 调用同一个本机服务。协议 adapter 不复制业务状态；外部连接必须有明确授权 scope，服务不可用时明确报错。当前内置 Agent 使用已有 dynamicTools，无需新增 MCP 网络服务。

## 验证边界

使用真实临时 Git 仓库、真实 PTY 和进程测试；Renderer 使用隔离项目和确定性 Agent 替身验证交互。node-pty 验证 Electron ABI、辅助程序、ASAR 与签名；Monaco 验证安装包内 ESM 和 worker。真实外部账号发布不在自动测试中执行。
