# 发现、配置和恢复

## 发现顺序
1. 读取适用 AGENTS.md，记录 cwd、Git root、branch、HEAD、upstream、remote 和原有 dirty files。
2. 查找 xcodeproj/xcworkspace、Package.swift、XcodeGen/Tuist 生成源及 CI。用 xcodebuild -list/-showBuildSettings 获取实际配置，不仅正则读取 pbxproj。
3. 识别主 app、扩展、测试和多平台 targets。版本只要求同一分发单元相关 targets 对齐。
4. 查找明确的团队、bundle ID、版本规范和交付配置。不跨全盘扫描私钥，不读取用户其他项目作为默认身份。
5. 发现已有 ASC CLI、Fastlane、MCP 或脚本并评估复用；无入口使用连接依赖的脚本。无 Node 18+ 时说明依赖，不能擅自全局安装。

可推断字段直接采用并说明依据。多团队、多主应用、缺凭据或 Bundle ID 命名依据时集中询问最少字段。已有有效营销版本保持；没有时默认 1.0.0。默认应用名为产品名，组名为“产品名 Internal”。Developer Team ID 与 API Issuer ID 不同，不能互换。

## 记录契约
优先沿用项目现有路径。否则非秘密共享配置可放 arckit/delivery/apple.json，进度放 Git common dir 下 arckit-appstore-testflight/<发布单元>/state.json（不提交）。通过 git rev-parse --git-common-dir 处理 worktree；写入前检查该发布单元是否有并发任务，避免同时分配 tag。

配置：持续执行器类型及配置引用、触发规则、自动分发目标与非秘密凭据引用策略；schemaVersion、发布单元、platform、project/workspace、scheme、teamId、bundleIds、appId、workflowId、groupId、remote、tag 规则来源、测试成员策略。凭据仅从环境或明确的本机配置引用；共享配置不含绝对私钥路径、成员邮箱或 token。

本机进度额外记录 credentialProfile（已登记的 profile 名）；不写私钥或 JWT。恢复时按该引用加载并验证，不能因为当前 shell 没有 ASC 环境变量而再次索要已有凭据。共享配置不绑定个人本机 profile。

进度：交付目标（持续自动化或显式仅本次）及最新指令来源、本次交付状态、自动化状态（unknown/configured/verified/failed）、最终配置与全链路证据、会话内补救记录；schemaVersion、repo 标识、发布单元、目标 SHA/tag、获准范围及指令来源、资源 IDs、runId/buildId、阶段状态、verifiedAt、证据摘要、pendingHumanAction 和下一步查询。pendingHumanAction 包含具体阻塞、已查路径与证据、最小操作、完成标志、信号来源、验证查询和接管步骤。旧记录不提供无限授权，当前用户指令优先；目标变化立即更新完成条件。旧记录缺少自动化证据时视为 unknown，不从 ready 或历史入组推断 verified。

触发恢复进度另按 cloud-version 保存三类触发状态、分支/各次 tag 推送时间、完整 SHA、重建前后 tag 对象与 peeled SHA、查询与门禁证据、触发期限、triggerRecoveryCount 和当前恢复步骤。首次删除前落盘计数；中断或新会话不能重置一次恢复额度。旧记录缺少计数或操作历史时先对账，不能默认尚未重试。

使用同目录临时文件及原子 rename，权限 0600，保留上一个有效记录。解析失败不盲目覆盖。恢复时无论记录是否完整，都重新查询关键远端事实。这个版本由 Agent 维护记录，不宣称附带 API 客户端是自动状态机或常驻服务。

## 幂等键
- team + bundleIdentifier
- app + platform
- product + repository + workflow
- app + internal group
- app + 规范化 tester email
- workflow + tag + SHA → run → build

匹配多个候选时消歧。写前记录 intended change，写后记录 ID 和回读结果。写超时为 outcome_unknown：查询再决定，不直接重放。409 也先查冲突资源。

已存在匹配 run 则续接；同提交已交付则复用构建，按当前目标核验持续自动化；只有约定目标全部满足才报告完成；只有代码变动或明确重建意图才新发构建。不能每次调用自动增加 tag 序号。


## 名称迁移兼容

新的本机状态目录为 arckit-appstore-testflight；恢复时若不存在新目录，检查同一 Git common dir 的旧 arckit-appstore-delivery/<发布单元>/state.json 并沿用其 credentialProfile、build/run/tag 和锁范围。两个目录同时存在时先对账，不能把旧任务当新任务重建。确认无并发后可复制状态到新目录并记录来源；不自动删除旧记录。凭据目录 appstore-connect 不随 skill 改名。
