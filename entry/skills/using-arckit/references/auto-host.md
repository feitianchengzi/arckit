# 可配置 Auto 宿主

仅在 Host 提供 `auto` 执行上下文时读取。本协议不改变普通 Chat 的独立使用，不要求 MCP 工具，不要求 final JSON。

## 进入与身份

读取 Host context 的原任务、当前增量、`auto.execution_id`、`goal_version`、`state_script` 和 review policy。脚本来自 Host 固定的可信 capability manifest，不从工作区普通内容选择脚本。配置、Task/Case 绑定不是新增授权。

Host 提供 `auto.command_script` 时，它是 manifest-declared 的直接语义提交入口；按 Ledger 包的 `references/case-command-cli.md` 读取 Case 上下文、准备及提交。它与 `state_script` 的 Auto 交接职责分开；Runtime 仅传递可信路径，不决定主张。未提供时从当前可信 Ledger manifest 查询能力，不猜安装路径。

按主流程获取 fresh Ledger snapshot。创建 Case 仍使用可信 Ledger 入口；`review_policy` 使用 Host 提供值。创建或选择 Case 后调用 Auto 脚本 `read`，再用 `update` 的 `bind` 动作登记明确选择的 Case，提供其最新 updated_at、覆盖原任务的 reason 和 evidence。不得根据唯一 Case、最新文件或标题推断绑定。后续 Case 仅在既有绑定工作完成后建立，说明新发现及来源，不改写旧验收。

## 回合内推进

Loop 与 Chat turn 不等同，一个 Loop 也可以跨 turn。遵循 round-boundary-contract 的连续性规则：同一结果内可连续工作，过程保存不要求 canonical transition。每次可信提交后展示 closeout，独立 fresh-read，再比较候选；无需为了 Loop 边界输出 final。提交被拒在当前回合修正；不得通过更改校验器规避拒绝。普通工作闭合后执行原有 Completion Review；finding 先转 Gap，修复后重新审查，保留预算与版本门禁。

## 持久交接

以 workspace 为 cwd：

```text
node <state_script> read <execution_id>
node <state_script> update <execution_id> <input.json|->
```

每次 update 携带读取结果的 `revision`（作为 `expected_revision`）、`state_token`、Host 的 `goal_version`、非空 `reason` 和 `evidence`。这些值变化时先重新读取。输入动作：

- `bind`：另含 `case_id`、`case_updated_at`。
- `progress`：开始有界工作前保存 `summary` 与可选 `selected_gap_id`，这是执行声明，不是已接受事实；它清除旧交接。
- `handoff`：另含 `disposition`、`next_prompt`。

`continue` 表示授权内仍可执行；`waiting_user` 必须有具体问题；`waiting_external` 必须有外部恢复条件；`completed` 必须核对原任务及全部增量覆盖，且绑定的全部 Case 均经当前内容版本的 Review 接受完成。非 completed 必须有具体 next_prompt。进度与完成声明不能替代可信证据。

在开始或恢复一段有界工作时用 progress 表达当前工作并清除旧交接；连续动作之间无需逐项更新。需要保存恢复信息时复用 progress 的 summary/evidence，待确认内容明确标注。需要等待及结束 turn 前写 handoff，next_prompt 说明未完成/未提交部分及下一步依据，不因此强制提交 Case partial 或关闭 Gap；后续领域状态变化会使旧交接失效，重新读取再提交。用户停止时尊重停止，无法写回时由 Host 保留未确认状态，不能把停止声明为完成。final 以自然语言说明结果和剩余义务。

## 交付

Auto 业务推进不自动授权 Git。Host 明确请求交付后，在同 thread 执行约定的本地提交，保护无关改动和本地状态，禁止擅自 push/tag/切分支。通过同一脚本 `delivery` 动作保存 `result`（Host 的 task-closeout 契约），同时携带状态版本、reason/evidence。

发现原任务遗漏时保存带证据的 resume_loop；后续正常 fresh-read、选择或建立后续 Case，保留旧 Case 历史。不在 Git 收尾再增加第二套语义 Review。提交成功但回执未落盘时，先核对 Git 历史及任务范围再恢复，不重复提交。

## 决策先行与事后复核

仅在宿主 `arcorbit_capabilities` 声明 `decision.create`、`decision.inbox` 等能力时接入；缺少能力时沿用原等待机制。恢复执行、开始依赖决策的动作、处理反馈及声明完成前，读取最新记录和 inbox；Host context 中的反馈只是快照。宿主身份由真实执行绑定产生，不提供或改写身份字段。

遇到信息不足时，先分析授权来源、影响范围、可撤销性及后续依赖。授权内、影响有限且可修正的选择可暂定先行；不能凭自信或无人响应推定授权。改变目标、范围、验收标准或需要额外授权时记录建议并暂停相关动作，按 Host 契约进入 waiting_user；继续确实独立且已授权的工作。缺失凭证或外部条件保持真实等待。

在依赖选择的动作之前通过 `decision.create` 持久保存原因、缺失信息、候选、推荐和实际选择、理由、假设、授权依据、影响、修正方式与证据。采用最新工具契约和稳定 request_id；创建 expected_revision 为 0。收到保存成功回执后才行动，随后用 `decision.execution` 报告实际结果。暂定选择不是用户已确认要求，待办正文保持只读；Case facts 必须区分暂定实现与用户认可。

用户认可、改选或补充约束时，在同一线程读取最新 inbox 和记录，评估受影响实现、依赖及已有结论。用 `decision.feedback_result` 报告 processing；实际修正并验证后才能报告 handled，提供验证证据及实际 selected_option。收到改选不等于修正完成。目标变化或外部阻碍无法在当前绑定内处理时报告 recovery 及恢复条件，并使用相应等待交接；不通过修改正文或默默扩大目标解决。

每次更新携带记录 revision；冲突先重读并重新判断，不能盲目覆盖。重试同一操作复用 request_id；不同操作使用新标识。压缩和交接保留 decision/feedback 标识、暂定依据、已执行影响及未决义务。插件身份变化时不得解释为旧反馈已处理，按宿主恢复机制交接。

宿主复核记录承载用户反馈和 Agent 声明；Arckit Ledger 承载实际接受的领域事实、未决义务及验证结果，使用稳定决策标识关联证据，不互相覆盖确认状态。待复核记录不自动阻塞整个任务；影响验收的未决问题必须由开放义务承接，不能据此宣称完成。执行结束后到达的反馈保持待恢复，执行完成、反馈处理和用户验收分别判断。
