# 可配置 Auto 执行

## 所有权

ArcOrbit 托管 thread、执行租约、暂停、续跑和交付。Auto 能力提供自然 Skill 入口和只读状态入口。Agent 在回合内执行可信脚本，不需要新增 MCP，不依赖 final JSON。Project/Case 仍由 Ledger 独占维护，语义选择由 Agent 决定。

配置目录为 runtime/arcorbit/config/auto-capabilities.json。每项声明 id、label、agent_capability、state_capability、state_entrypoint、required_skills、agent_context 与 start/continue/recover prompts；入口经 capability manifest 解析。Arckit Auto 为首个内置能力。工程配置选择能力并锁定所需依赖；Run 固定能力 fingerprint，恢复遇到能力变化拒绝静默替换。

## 状态与恢复

通用读取输出 arcorbit-auto-status/v1：execution_id、goal_version、revision、state_token、valid、disposition、reason、next_prompt、evidence、watch_paths，以及可选领域投影。处置为 continue / waiting_user / waiting_external / completed。无效状态不提供完成依据。当前实现的 Automation 领域桥接消费 Arckit Case 投影来保持现有 Case、Review 和交付界面。

Arckit 的 auto_state manifest 入口提供 prepareAuto、readAuto，并提供 CLI read/update。绑定、progress 和 handoff 存于 arckit/cases/auto 下，以执行身份摘要命名；它不是 canonical Case 副本。操作持有 Project commit lock，写入临时文件后替换。读取包含 active/closed Case 并校验记录与审查；token 绑定目标和 Case 内容摘要，update 另检查 expected_revision，防止并发覆盖交接。

bind 必须显式给出 Case id、当前 updated_at、覆盖理由和证据；已有 Case 未完成不能添加后继 Case。completed 要求已绑定全部 Case closed/resolved，当前内容 Review 有效，并有 Agent 对任务覆盖的交接。旧 handoff 在领域或目标变化后失效。progress 是执行声明，不能提升为 accepted facts。

Host 保存原任务和当前增量；目标内容或验收问题身份变化使旧交接与交付失效。旧可信 checkpoint 可以恢复绑定；无法确定时不自动推测。状态恢复次数受技术修复预算约束，不以工作轮数或业务无进展阈值替代语义判断；连续停止且未刷新同一交接版本属于技术恢复失败，防止空转。

应用重新安装或能力升级后，用户显式“继续/重试 Auto”与恢复项 retry_start 为当前 execution 签发单次启动上下文，绑定旧 fingerprint、execution_id 和请求时间。Runtime 重新校验当前安装的同一能力、依赖和 provider 契约，记录 runtime.auto.rebound 并保存新 binding；保留原 thread、Case 与目标版本校验。后台自动续轮不继承该恢复授权，仍严格匹配 fingerprint。缺失能力、非法状态或并发执行不会因显式恢复被放行，也不要求用户编辑运行数据。

Runtime 在结构化事件产生前失败时，保留普通 stderr 的有限尾部及未换行尾行到错误日志和活动错误。恢复项使用真实错误，Chat 将 recovery/recovery_pending 展示为“Auto 等待恢复”，提供“重试 Auto”并显示原因；仍运行的执行不开放并行重试。恢复失败仍保留原执行以供再次处理。

## 驱动

运行前读取配置、固定身份、准备本次上下文；通过普通 Chat turn 调用 Agent，不提供 outputSchema。一个 turn 内允许多个有界 Loop，保留 closeout/fresh-read 顺序和原 Completion Review。回合结束后再次读状态，只有 continue 才自动发起下一回合。达到上下文阈值时复用已有同 thread 压缩。

文件观察与定期读取只更新展示；Agent 活动时不因观察到 completed 启动交付。最终完成判断发生在 turn 停止后，用户停止优先。缺失交接要求 Agent 恢复状态，不根据自然语言猜结果。

## Chat 控制与执行交接

任务业务状态与执行状态分别投影。`in_progress` 表示任务尚在推进，不证明进程存活。Chat 的 `auto_control` 由主进程根据当前活动执行、排队、最新未归档历史及待处理请求生成；展示与命令复核复用同一规则。未完成任务的 cancelled 执行历史允许显式继续原线程；任务已取消、待验收或已验收不从旧历史恢复。终端接管未释放时不另启 Auto；无本地恢复记录时说明原因，不将任务状态改为 pending 来绕过恢复。

普通 Chat 的 `arcorbit_call auto.request` 只用于用户明确要求启动或继续当前待办 Auto。Agent 负责理解用户意图，Runtime 不按关键词判定授权；请求必须引用当前用户消息中的授权原文，并绑定宿主授予的账号、工作区、session、消息 ID、正文版本、任务状态及恢复历史身份。原文匹配只证明来源，不替代 Agent 对授权含义的判断。Auto 回合不提供此能力；选择待办、一般执行要求、旧消息与资料引用均不构成新的 Auto 授权。

请求以稳定 request_id 持久保存为 waiting_turn，同一请求重试不重复调度。用户可取消尚未交接的请求。只有授权回合正常结束、transport 确认释放且任务租约释放后，Runtime 才重新校验账号、绑定、正文核对、目标版本、任务状态、历史身份及并发执行，再调用现有启动/恢复路径。已排队或仍有活动执行不能同时另启。dispatched 仅表示调度接收，是否正在运行继续以执行投影为准。

交接前持久保存 dispatching；回合中断、目标改变等前置失败保存 failed 和原因。调用调度后的失败保存 unconfirmed，不冒称没有发生外部作用。应用重启后未结束的请求标记 interrupted，保留来源与错误供核对，不自动重放无法确认的交接；实际已经开始的执行仍按原 Runtime 恢复机制处理。重新请求是新的显式授权，并再次核验实际状态。此协议只控制执行权，不选择业务 Gap、不改变 Loop 方法。

## 展示与交付

runtime.auto.observed 更新 activity 的业务状态与 accepted rounds，case id + round 为去重身份。消息、Token、工具和进程生命周期沿用执行通道。文件通知为失效提示，轮询与回合末读取补偿丢失；读取持锁，避免消费多文件提交的中间态。

Git 收尾使用原 thread、明确本地提交授权和任务范围。Agent 通过状态脚本保存交付结果，Runtime 验证结果契约；committed 的哈希必须存在于当前分支历史。no_changes 必须有检查证据。提交成功但回执丢失时恢复先检查历史，不重复提交。resume_loop 保留具体发现，后续通过正常 Case 选择推进，不重开旧验收。

Case、Git、Work Sync 完成分别持久化。远端失败仅重试远端同步，已有本地交付不重复执行。lane、双队列、验收问题、CLI 接力与账号权限继续归原 Coordinator 管理。

## 验证

协议测试使用真实 Ledger 和模拟 Agent transport，覆盖 Review 门禁、目标与版本失效、持久等待、多 Loop 单 turn、普通 final 不构成完成、并发交接以及同线程交付恢复。真实模型的 skill 遵循与长任务稳定性需独立实测，单元测试不冒充模型验证。


## 通用决策协作

决策协作由 ArcOrbit 宿主管理，与 Auto 提供者的领域账本分离。using-arckit 和 arckit-development-ledger 同属内置 Arckit Auto 插件；其他提供者不需要实现 Project、Case、Gap 或 Review。宿主只消费通用身份、记录、反馈和处理回执，不从领域引用推断业务完成。

能力配置以可选 decision_collaboration 声明支持的协议版本 arcorbit-decision/v1。缺省表示未接入，原有等待机制不变；未知版本拒绝启用该扩展。执行绑定固定声明及能力 fingerprint，插件变更沿用显式恢复与身份校验。宿主不自动选择推荐项。

宿主决策服务复用账号、项目、待办和执行授权边界，通过既有 Workbench bridge 暴露声明的操作。Agent 不能指定或替换宿主授予的账号、项目、待办、执行、线程及能力身份。用户操作通过同一业务服务执行，Agent 不能调用用户认可入口。记录在宿主持久存储中独立保存，插件卸载不删除历史；正文、领域账本和决策记录互不冒充。

### 记录与并发

每条记录包含稳定 id、revision、创建/更新时间、宿主身份绑定、goal_version、capability_id/fingerprint、介入原因、缺失信息、候选方案、推荐方案、实际选择、选择理由、假设、授权依据、影响及修正方式、证据和可选 opaque 领域引用。执行状态、用户复核状态、反馈处理状态分别保存。

执行状态表达未采用、已采用或相关动作等待；用户复核表达待复核、认可或提出修改。反馈处理表达待处理、处理中、已处理或待恢复。认可不是任务验收，收到修改不是已修正，待复核不自动产生执行阻塞。未获认可的选择始终保留 Agent 来源，不提升为用户要求。

写操作携带 expected_revision 和稳定 request_id。相同 request_id、相同载荷返回原回执；相同 id 的不同载荷拒绝。版本冲突返回当前版本供重新读取，禁止覆盖。记录变更、事件和幂等回执作为同一持久提交保存，成功后才发布失效通知。写入失败不返回成功；观察事件丢失通过重读补偿。

Agent 在依赖选择的动作之前提交记录，执行后提交真实结果和证据。宿主只校验身份、协议及权限；是否适合自主选择、是否影响验收由 Agent 判断并承担证据责任。涉及目标、范围、验收变化时保持原目标版本只读，进入明确的目标更新与恢复流程。

### 用户反馈与处理回执

用户可认可选择、改选现有方案或补充约束。提交绑定其所见 decision revision 和方案身份，保存独立 feedback id、内容及目标/能力绑定，保留历史。陈旧反馈拒绝并提示刷新，不能静默套用到已变更的方案。

反馈通过原执行上下文交给同一线程。宿主在回合边界提供待处理反馈清单；运行中的工具动作不被并发修改。用户停止优先，反馈不擅自启动已停止的执行；待恢复或已结束执行通过明确的继续动作处理，仍复用原线程。没有待处理反馈时维持既有执行行为。

投递采用可重放的持久 inbox：投递不删除反馈，Agent 按 feedback id 读取、处理并回执。回执绑定所处理的反馈版本，说明影响分析、实际修正、验证及证据；失败保存原因和恢复条件。已处理 id 不重复应用副作用。存在更晚未处理反馈时，不因旧反馈回执将整条记录显示为已处理。

提供者报告 completed 前需处理本次收到的反馈；宿主在结束边界复核是否有新增未处理反馈，存在则保留未处理状态并要求同线程重新判断。普通待复核记录可与执行完成并存；影响验收的未决问题由提供者保持未完成。用户验收是独立动作。

能力缺失、身份变化或目标版本变化时，反馈保留为待恢复，不交给另一提供者解释。显式恢复重新核对目标和原能力；任何领域转换由相应提供者和 Agent 给出依据，宿主不推断迁移。

### 复核投影与验证边界

待办详情提供决策列表与详情，展示原因、推荐、实际选择、影响、执行证据、用户反馈和处理结果；概览分别统计待复核与阻塞事项。认可、改选和补充约束使用版本化提交；失败保留输入并允许重读重试，待恢复项展示原因。复用既有中性表面、状态样式和对话框键盘/焦点行为。

验证覆盖记录先于动作、账号/执行隔离、版本冲突、幂等重试、持久化失败、重启及通知丢失、同线程反馈修正、停止优先、完成边界反馈竞争、插件缺失/变更和旧插件兼容。提供不依赖 Arckit Ledger 的最小测试提供者验证宿主协议独立性。模拟 transport 证明协议行为；真实 Agent 是否正确自主判断须用实际任务证据单独说明。
