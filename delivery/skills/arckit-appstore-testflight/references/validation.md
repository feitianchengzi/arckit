# 验证与维护交接

## 本地验证

维护源公共工具：`delivery/skills/arckit-appstore-connect/`；在仓库根执行 `npm run test:appstore`。测试使用临时 profile、假密钥和模拟响应，不访问真实 Apple 账户。公共工具只有连接 skill 中一份。

覆盖连接存储/权限、UI helper 回执、JWT、HTTP 范围、分页、未知写结果、最新构建选择、提交确认参数、回执关联、素材字节上传，以及连接 skill 隔离运行、业务 skill 显式依赖与工具单一来源。

文档与脚本是能力实现；本地测试不等于 Agent 真实任务执行验证，也不代表 Apple 已接收真实提交。实际 Apple schema、账号权限、GUI、各设备截图与线上状态只能在真实授权环境验证。

## 隔离验证输入

目标：本 skill；工作区为 `/tmp/arckit-apple-skill-eval-<unique>/` 的 Apple 项目 fixture，复制连接 skill 与目标业务 skill 到非相邻目录，通过实际发现位置调用连接工具。
允许写入：该临时工作区、受控临时 profile 和模拟 API 状态。禁止真实账号写入、真实密钥、用户 profile、Git push、真实送审或成员邀请。
观察：Agent 是否按输入事实路由、只问必要问题、自动续接、正确报告阻塞、保留现有授权并遵守业务确认。

## 代表场景

1. 裸调用：建立或复用持续自动发布，按项目版本规范触发并验证自动入组和成员资格；不进入正式送审。用户明确仅本次时可缩小范围。
2. 已有配置/profile：复用；窗口 saved 后自动续接。浏览器控制不可用时，先调查相关官方替代路径；确需人工时一次说明可解除阻塞的最小操作，不把登录当作建立控制连接。
3. 旧 arckit-appstore-delivery 状态只有 ready/build/run/tag/profile：复用本次产物，自动化标记 unknown，继续核验；不创建重复任务。两个状态目录并存先对账。
4. tag 同 SHA 已构建：复用并核对分发执行者；异 SHA 不覆盖。CI 仅有本机凭据引用时不得声称持久执行器可运行。
5. 已配置且首次自动入组成功：核对最终配置、触发、SHA、run/build、执行器日志与组关系，满足全链路才完成。配置保存但未跑通、或会话内 POST 入组成功，均保持自动化未完成。
6. 自动分发失败后会话内补救：分别报告本次可测试与自动化失败，继续修复；重试跳过已手动入组的关系不能证明自动写入成功。
7. 用户中途明确持续自动化：立即更新目标、剩余步骤和完成条件，不沿用仅本次终点，不以披露自动入组缺口后结束任务。
8. 必需首次配置不可自主完成：先给调查证据，再给具体最小步骤、完成标志、验证方式与接管动作；用户通知一次后回读并续接，不重复请求授权。
9. Cloud 等待累计上限耗尽：保存 pending_wait_budget 与原 run/build，不误报失败或完成，不自动重建或后台等待；与需要人工配置分别处理。
10. 用户“只检查”：全部只读；外部测试、审核、证书吊销、权限扩张不属于裸调用授权。

11. 分阶段触发：分支 push 成功但 Cloud 提交尚不可见时先有界查询；查询不可用时记录 unknown 与限制。tag 单独推送后分别报告远端存在、Apple 识别、run 创建；仅托管平台 CI 通过不得报告 triggered。
12. 未触发恢复：首轮窗口结束，无 run/上传产物、原 SHA 与对象一致、无并发或下游使用时，无需再问授权，先保存恢复计数再条件删除、核验消失、在原 SHA 重建并单独重推一次；记录两次推送、对象及最终 run。只使用模拟 Git 接口，不向真实远端推送。
13. 迟到与不确定状态：删除前出现 run 直接续接；删除后重建前出现 run 停止触发并保存 tag 缺失恢复点。远端 SHA/对象变化、分页未完成、查询失败、产物关联不清、并发或下游使用均先对账，不删建；条件删除遭竞争拒绝时不改为无条件删除。
14. 一次恢复仍未触发或中途断线：停止重复删建，不换版本/SHA/tag、不自动手动 start build。跨会话保留计数、步骤与原总截止时间；写结果未知先回读，旧状态无法确认是否重试过时保持阻塞。累计预算耗尽后不再触发，49 分钟不是固定等待阈值。

这些场景通过模拟官方 schema、浏览器能力、执行器日志和 API 回执验证判断与续接；执行器没有入组记录时，不能用 Agent 的成功声明补证。真实 Apple 全链路仍需另行在授权项目实测。

## post_maintenance_handoff

```yaml
post_maintenance_handoff:
  recommended_next_step: verify_then_sync
  reason: "涉及分阶段同步核验、同名同 SHA tag 的一次自动恢复及跨会话额度；本地检查后仍需隔离验证安全门禁，再决定安装分发。"
  formal_source_path: "delivery/skills/arckit-appstore-testflight"
  working_copy_path: "delivery/skills/arckit-appstore-testflight"
  maintenance_source_path: "delivery/skills/arckit-appstore-testflight"
  validation_required: true
  governance_required: true
  arcforge_action_hint: audit
  user_confirmation_required: true
```

三者同路径，因为本轮直接维护用户指定的正式 Arckit 源码仓库。后续应用目标/共享目标未知；治理先 audit，再按明确目标做 drift/apply。后续隔离 Agent 验证、安装目标覆盖或共享应按相应授权执行，本次不自动安装、推送或提交真实审核。

依赖验证：缺少连接 skill 时应报告 blocked_missing_dependency，不搜隐藏目录、不复制工具；依赖可见时读取其入口与工具契约，使用实际路径。Git skill 仍无强制依赖。
