# Agent Loop Conversation Protocol

```text
trusted ledger snapshot
-> incompatible: same-Agent semantic reconciliation -> trusted atomic apply -> fresh-read
-> compatible: state_definition + fresh Project decisions/invariants/advancement + all active Cases
-> select/create one Case
-> recover facts and actual target impacts
-> assess every current Project invariant against fresh Case facts and dynamically selected skills
-> compare persisted ready candidates with necessary work exposed in this turn
-> check local prerequisites, then select the concrete missing result with greatest advancement value; declare selection_assessment
-> select a candidate or define one Agent-owned, ready, current-turn fresh Gap
-> continuously act and absorb feedback for the selected result; preserve recovery context as needed
-> same goal/premises/acceptance: continue without a new opening or transition
-> accepted result, material decision change, or durable fact/obligation to commit: transition; unresolved work remains open
-> trusted ledger audit/writeback -> user-visible round closeout
-> post-commit trusted snapshot receipt
-> user-visible fresh-read; independently judge the next semantic Loop (not the next Chat turn)
```

协议恢复分支不创建 Case/Gap、不推进产品状态；它只恢复 canonical ledger 在当前协议下的可读性。恢复后从原始用户意图重新进入正常分支，不复用恢复前的 revision 或 candidate。

没有合适 Case 时，Agent 返回 `case_control.create_case`：包含 outcome、至少一个 accepted fact，以及由当前事实直接支持的 initial gaps，并保留已知义务和真实依赖。initial gap 选择当前最关键的独立缺口；诊断、产品、交互、技术验证或实现都可能自然胜出，不预定流程。`initial_impacts` 只有在现有证据已经表明 Project target 受到实际影响时才填写，否则为空；不得用它预测完整影响范围。注册后必须 fresh-read，不能预测 ledger 生成的 revision 或 candidate snapshot。

补充、纠错和目标变化先更新事实理解，再重新判断最重要的 candidate/fresh Gap；continuation 不按清单顺序或旧 prompt 选择，也不要求上一轮预排后续 gaps。Invariant 指导 Agent 发现必须显式判断的 Case 义务，但不生成固定工作类型：判断结果可以是 upheld、not relevant，或由 threatened/undetermined 暴露一个动态 Gap。不同 Case 可以并行，单个 Loop 每轮只接受一个 gap claim，canonical commit 按 Project 短暂串行。
