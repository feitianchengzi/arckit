# Agent 直接语义提交

Direct Agent 与 Auto 在 manifest 提供 `case_command` 时优先使用此入口。它复用现有 semantic materializer、锁、版本校验与原子提交，不改变 Case/Transition schema；无需手工生成 canonical ID、revision、selected Gap 副本或内部 v8。Host 的结构化 semantic output 仍可直接提交。

## 从已观察的快照准备

先通过 `loop_snapshot read` 取得并阅读完整 fresh snapshot，再明确选择 Case、候选和本轮结论。保存该快照到本次临时文件，后续命令以项目根为 cwd。脚本路径从当前可信 manifest 解析；Auto 可直接使用 Host 的 `auto.command_script`。

```text
node <case_command> context --snapshot <snapshot.json> --case <Case ID>
node <case_command> prepare --snapshot <snapshot.json> --case <Case ID> --selected-ref <candidate ref> --conclusion <choice>
```

`context` 按完整 Case ID 返回 `case_ref`、`case_updated_at`、`content_revision`、`project_revision`、`selection_token`。需要绑定 Auto 时也使用此结果，不假设 `case_revisions` 是字典，不取 active_cases 的第一项。不存在、不唯一或内部版本不一致均拒绝。

`prepare` 返回**未完成草稿**。它使用传入快照的 token，不隐式 fresh-read 或替换 token；`selected-ref` 必须是所选 Case 在该快照中的 ready candidate。新发现的 fresh candidate 按 semantic 契约显式表达，不借准备工具自动选择。

`--conclusion` 是 Agent 明确作出的语义选择，工具只展开一致的字段组合：

| choice | conclusion_kind | establishes_expectations | delivers_realization |
| --- | --- | --- | --- |
| exploration | exploration | false | false |
| establishment | establishment | false | false |
| expectations | establishment | true | false |
| realization | establishment | false | true |

`establishment` 适合已有依据的正式结论、控制结果或 Review，不自动代表实现。选择 `realization` 仍须填写有效的 `expected_fact_refs`，说明预期足够指导本轮实现。结论类型不能仅为消除拒绝而切换；先核对实际主张，再修改。

草稿留空目标、理由、验收、证据、非选中候选 disposition、不变量判断和 round_outcome；Agent 完整填写后才可提交。工具不继承旧轮的语义声明，不默认为所有不变量 upheld，也不自动将其他候选延期。填写采用 [semantic-command-handoff.md](semantic-command-handoff.md) 的 typed refs；稳定上下文可按既有 context_ref 规则引用。

## 校验与提交

```text
node <case_command> validate --input <command.json|->
node <case_command> apply --input <command.json|->
```

两者接受纯 `arckit-semantic-case-command/v1`，不是 CLI 回执。准备命令的 `result` 是草稿；将其保存为 command.json 后补齐语义。`validate` 在当前状态上进行无写入预检；`apply` 在锁内重新检查并提交，预检通过不保证稍后的版本仍有效。

所有正常返回、主张拒绝、参数/JSON/读取错误都向 stdout 写一个 `arckit-case-command-cli/v1` JSON：`operation`、`ok`、`result`、`error`。成功 exit 0，失败 exit 1。进程被杀死等未产生回执的情况仍是执行故障，不能视为成功。

- `ok=false`：读取 `error.kind/reason`，结构化拒绝另有 issues 与 recovery_action；不把失败 result 当 closeout。
- `claim_invalid`：修正明确指出的主张。保留业务含义，不能调整校验器或改称完成。
- `snapshot_stale`：重新取得并阅读快照、比较候选，再构造当前主张；不能仅刷新 token 重放旧命令。
- 参数/JSON/读取错误：先处理输入或环境，再调用；不继续解析空 stdout 或猜测返回结构。
- `validate` 成功仅表示预检；`apply` 成功还必须检查 `result.written`，展示 `result.round_closeout`，然后用 post_commit_snapshot_token 独立 fresh-read。

自动脚本先检查子进程是否启动、退出码和回执的 `ok`，再读取成功结果。非零退出也保留原始 JSON 错误，避免覆盖成二次 JSONDecodeError；不要把提交与无条件解析串在一条 shell 命令里。相同命令重放仍受 freshness 门禁拒绝，工具不会自动重试提交。

现有 direct v8 接口保持兼容；只有可信包尚未提供此入口或显式要求 v8 时才使用旧路径，并先验证退出状态再消费输出。新增入口只在维护源修改后不会自动更新已安装的 skill 或 ArcOrbit 应用。
