# ArcOrbit

ArcOrbit automates the work a person normally performs around one continuous Codex conversation. It does not replace the Codex Agent's semantic reasoning, workspace execution, native skill discovery, validation, or Git capability.

ArcOrbit is source-available under the [PolyForm Perimeter License 1.0.1](LICENSE) ([Simplified Chinese reference translation](LICENSE.zh-CN.md)). Personal, team, and enterprise internal use and modification are permitted. Providing a product or service that competes with ArcOrbit is not permitted, even when provided free of charge. Commercial, OEM, white-label, and competing-use licensing inquiries may be sent to `hi@feitianchengzi.com`.

## Runtime boundary

The Runtime kernel owns:

- task-source synchronization, claiming, and remote closeout;
- Project/Case snapshot reads and serial one-gap loop scheduling;
- one persistent Codex thread binding per todo;
- process-restart recovery through `thread/resume`;
- deterministic schema, revision, authorization, and ledger gates;
- trusted `arckit-development-ledger` entrypoint invocation;
- token/context telemetry, same-thread compaction, lifecycle tracing, and operator intervention;
- same-thread final validation, repair, and Git closeout.

The Codex Agent owns:

- selecting one active Case and one current candidate gap;
- interpreting the gap and repository facts;
- choosing any Codex-discoverable installed skills and tools;
- editing, building, testing, diagnosing, and self-reviewing;
- returning one evidence-backed Case control, Case transition, or responsibility handoff.

Runtime capability policy binds one self-contained package through two explicit interfaces:

- `using-arckit`: the natural `$using-arckit` Agent entry trigger;
- `arckit-development-ledger`: trusted deterministic Case control/writeback entrypoints.

Runtime has no fixed skill routing, skill allowlist for gap execution, execution-role registry, predicted path scope, or separate planning/review/commit Agent pipeline.

## Operator-supplied product feedback configuration

ArcOrbit does not embed its Feedback project credential in public source or packaged defaults. Operators that enable the built-in product-feedback surface must explicitly provide `ARCORBIT_FEEDBACK_PROJECT_ID` and `ARCORBIT_FEEDBACK_API_KEY` to the Desktop process. When either value is absent or invalid, ArcOrbit starts normally and the product-feedback surface fails closed as unconfigured. Public code never imports or reads the sibling `arckit-ops` repository; deployment tooling is responsible for supplying these values from a controlled secret source.

## One todo, one Codex thread

The first Agent invocation starts a non-ephemeral Codex thread. Runtime writes the opaque thread id to its task binding file before starting the first turn. Every later gap, validation, repair, completion review, and Git closeout uses the same thread.

After a process or Desktop restart, the binding file is loaded before spawning Runtime and app-server calls `thread/resume`. A missing persisted thread is the only condition that permits a replacement thread; transient resume failures remain recoverable errors instead of silently discarding context.

After each successful ledger transition, Runtime projects the ledger-owned round closeout, then reads the latest request's context utilization. At 80% or above it runs Codex compaction on the same loaded thread and records the compaction. It then uses the closeout's post-commit token with the trusted ledger snapshot entrypoint; only a verified fresh-read can continue to the next gap.

There is no Token allowance, wall-clock limit, productive-round limit, or long-command watchdog. The Agent owns semantic task-progress assessment and the decision to continue, stop, request human input, or wait for an external dependency. Runtime follows the validated handoff and records the Agent's progress claims without scoring them or imposing a consecutive no-progress cutoff. Missing progress claims, preparatory work, and Case registration do not imply failure. Progress judgment and continuation method live in `using-arckit`; the Runtime prompt supplies context and output contracts. New handoffs omit `progress_guard`. Historical `progress_guard` objects and the deprecated `--max-no-progress-rounds` CLI option remain accepted for compatibility but are not required or used to control execution.

Host-owned round observations are persisted separately from canonical Project/Case state and supplied to the same Agent thread for context recovery. Only protocol retry guards are counted: invalid claims use the configured repair budget, and stale-snapshot conflicts allow eight fresh replans. Their counters survive restart and reset after the respective failure is cleared, independently of task progress. Version 1 progress journals retain their observations on migration; the retired no-progress block is removed, while protocol failures and explicit user stops remain effective. The prompt references a context resource containing state, contracts, and progress history rather than embedding their JSON. Continuation context never expands the user's task authorization.

Operator stop persists a separate stop marker and terminates the owned Runtime/app-server process tree. A restart cannot silently clear the marker; explicit recovery reuses the bound thread. Activity distinguishes stopped, failed, waiting, and accepted completion, and shows each Loop's progress evidence and remaining acceptance work. Multiple Loops can advance the same Gap.

Automation with an explicit Git delivery policy withholds commit authorization during ordinary Loops and requests one final local commit only after accepted task completion, using the same thread. A durable completed delivery is not invoked again on restart; interrupted delivery must check existing commits and remaining task diff before acting. Generic State Driven Loop completion carries no Git delivery policy. These host controls belong to Runtime, not the skill's semantic method.

## State-driven loop

```text
claim todo
-> load or establish persistent thread binding
-> read the trusted ledger snapshot and persisted candidate catalog
-> invoke $using-arckit once for one gap
-> Agent compares persisted/fresh candidates, executes, verifies, and returns a structured claim
-> Runtime validates and calls trusted ledger writeback
-> inspect context usage and compact at >= 80%
-> show canonical round closeout
-> verify a post-commit fresh-read and continue automatically
-> when Case is resolved, use the same thread for final checks and Git commit
-> complete the remote todo
```

Automatic execution pauses only for an explicit human-responsibility handoff. External waits and recoverable Runtime failures are reported with their actual responsibility and recovery action; they are not mislabeled as human decisions.

## Prompt contract

Each gap turn begins with the manifest-declared natural trigger:

```text
$using-arckit
```

The remaining input is a compact invocation containing the original user intent on the first turn, the current continuation increment, fresh canonical Project/Case facts, revisions, locale, and execution authorization. If canonical records do not satisfy the manifest-declared ledger protocol, Runtime passes the typed compatibility result to the same Agent thread instead of terminating before Agent execution; the Agent owns semantic reconciliation and the trusted ledger entrypoint owns freshness, validation, and atomic writeback. Runtime does not locate or read Codex-installed `SKILL.md` files, compare installed skill versions or directory drift, duplicate skill contents, inject a second skill input item, list other installed skills, or encode which skill the Agent should choose.

Codex structured output uses `schemas/agent-loop-result.schema.json`. Runtime persists semantic activity rather than raw prompt transcripts or high-frequency deltas.

## CLI

### Codex installation lifecycle

Setup Readiness keeps a complete installation inventory rather than treating the first `which`/`where` result as the whole machine. Each candidate is probed through its absolute executable, assigned a native execution scope, normalized version, owner hint and owner confidence, while one deterministic active binding is shared by Chat and Automation.

ArcOrbit proves npm and Homebrew ownership from exact package-manager metadata before enabling mutation. Standalone ownership is persisted only after an ArcOrbit-managed installer operation; inferred or unknown owners remain runnable but fail closed for update. Update availability is advisory and source-aware: standalone reads the OpenAI stable release channel, npm uses the proving npm registry configuration, and Homebrew uses the proving cask metadata. Successful results are cached, manual checks bypass the cache, and network failure never makes a healthy Codex unavailable.

When no healthy installation exists, standalone is recommended on macOS, Linux, and Windows. npm or Homebrew is offered only when the existing tool and target write capability are verified; ArcOrbit never installs a package manager as a side effect. Application requests and installer/update children use the ArcOrbit proxy setting; Codex chat, automation, login, model discovery, and terminal handoff use a separate Agent setting. Each supports system (new-user default), manual, or direct. Existing settings migrate conservatively. Fixed system proxies are resolved with a bounded cache; unsupported PAC rules fail explicitly for child processes. Saved changes affect new Agent processes. Credentials are redacted from Renderer state.

#### Windows discovery

ArcOrbit accepts both native `codex.exe` executables and npm-installed `codex.cmd` shims. Resolution is fail-closed: every candidate must exist and complete `--version` successfully before Desktop stores it for Chat or Automation. Windows candidates are evaluated in this order:

1. the explicit `ARCORBIT_CODEX_BIN` override (`ARCKIT_CODEX_BIN` remains a legacy fallback);
2. `codex.exe` or `codex.cmd` found through `PATH`;
3. the conventional `%APPDATA%\npm\codex.cmd` npm shim;
4. the standalone installer candidates under `%USERPROFILE%\.local\bin`;
5. versioned Codex Desktop runtimes under `%LOCALAPPDATA%\OpenAI\Codex\bin\<runtime>\codex.exe`, newest first, followed by the unversioned `bin\codex.exe` fallback.

After ArcOrbit installs or explicitly migrates to standalone, fresh discovery temporarily prefers standalone candidates so the operation succeeds only if the intended executable is actually selected. Codex Desktop runtimes are reported as `desktop-runtime`; they remain eligible for explicit standalone migration but never for ArcOrbit-managed in-place updates.

Native executables launch directly. Command shims launch through a non-interactive Windows PowerShell boundary that transports the executable path and argument array in environment-backed JSON, preserving `app-server` and `--stdio` as separate arguments without interpolating them into a shell command. ArcOrbit does not execute binaries directly from the access-controlled `Program Files\WindowsApps` package directory.

The Desktop runtime fallback lets ArcOrbit work when Codex Desktop is installed and has prepared its per-user runtime but no standalone CLI is installed. That location is treated as a discovered, version-probed candidate rather than a guaranteed OpenAI installation contract. If neither a CLI nor a runnable Desktop runtime is present, Setup Readiness remains blocked and asks the user to install or repair Codex instead of starting a Loop that cannot initialize app-server.

On macOS and Linux, ArcOrbit checks its process `PATH`, explicit overrides, standalone and common package-manager locations, then falls back to the user's login-shell `PATH` when no executable was discovered. Optional NVM, FNM, or shell-path discovery failures do not suppress independently runnable candidates. Setup Readiness keeps `missing`, `check-failed`, and `broken` distinct, and preserves the path of an executable that was found but failed `--version` instead of reporting it as absent.

Dry-run the current repository:

```bash
node runtime/arcorbit/bin/arcorbit.mjs run \
  --project . \
  --task "Advance the next evidence-backed Case gap" \
  --dry-run \
  --json
```

Run with Codex app-server and a durable task binding:

```bash
node runtime/arcorbit/bin/arcorbit.mjs run \
  --project /path/to/project \
  --task "Implement and verify the confirmed todo" \
  --task-id TASK-123 \
  --thread-binding-file /path/to/runtime-data/thread-bindings/TASK-123.json \
  --adapter codex-app-server \
  --stream-events \
  --json
```

Resume explicitly when an existing thread id is already known:

```bash
node runtime/arcorbit/bin/arcorbit.mjs run \
  --project /path/to/project \
  --task-id TASK-123 \
  --thread-id THREAD-ID \
  --adapter codex-app-server \
  --json
```

Probe app-server compatibility:

```bash
npm --prefix runtime/arcorbit run probe:app-server
```

Run verification:

```bash
npm --prefix runtime/arcorbit run check
```

## Local provider and Runtime build

Native terminal builds support Python 3.13 through `@electron/rebuild` 3.7.2 and its updated `@electron/node-gyp`. The root `package.json` override also applies this rebuilder to `app-builder-lib` 25.1.8, whose default dependency is the older 3.6.1. Keep the override and the Runtime dev dependency aligned until the packager is upgraded. Install dependencies from the repository root with `npm ci` to use the shared lockfile; a global `node-gyp` install does not replace this build dependency. Build failures print both child output streams, including the underlying native compiler diagnostics.

With `arckit` and `arcforge` checked out as sibling directories and dependencies already installed in both repositories, run this command from the Arckit repository root:

```bash
npm --prefix runtime/arcorbit run package:local
```

The command validates both repositories, builds `../arcforge`'s embedded provider, binds its local-only version, manifest and SHA-256 into Runtime resources, smoke-tests the provisioning payload, builds the current host's unsigned installer, and repeats provisioning verification against the final unpacked application's resources. Host metadata is excluded before resource manifests are generated; missing declared files still fail verification. Supported hosts are macOS arm64/x64, Windows x64 and Linux x64. Provider artifacts are written to `../arcforge/release/provider-release`; Runtime resources and installers are written to `runtime/arcorbit/dist-package` and `runtime/arcorbit/release`.

For a faster development loop that prepares and verifies `dist-package/resources` without invoking Electron Builder:

```bash
npm --prefix runtime/arcorbit run package:local -- --resources-only
npm --prefix runtime/arcorbit run desktop
```

Use `--arcforge-root <path>` when ArcForge is not the sibling checkout, and `--build-id <id>` when a stable local identifier is useful; build IDs follow SemVer prerelease identifier rules. Local outputs are explicitly versioned as `local`, always use signing mode `disabled`, and are development-validation artifacts only. They are not substitutes for immutable-tagged artifacts from the governed manual packaging workflows.

## Desktop recovery and observability

Desktop persists active-task checkpoints for Case identity, thread identity, closeout state, and remote completion state. Canonical Case state remains in the project ledger; Runtime execution records and thread bindings remain in Desktop-owned data.

Lifecycle traces cover readiness, task claim, Agent turns, commands, ledger application, compaction, same-thread closeout, and remote completion. Traces contain bounded identifiers and timings, not prompt text, command arguments, environment values, credentials, or hidden reasoning.

The Workbench shows the bound Codex thread, current Agent Loop result, token/cache totals, context pressure and compactions, command timing, ledger state, and Git closeout result.

### Desktop stall diagnostics

An independent Node worker watches main-process heartbeats (250 ms) and visible
main-window renderer heartbeats (500 ms). A gap of at least 2 seconds writes an
atomic, private JSON record under Electron `userData/diagnostics/stalls/`, even
while the main event loop is blocked. Records contain observation/recovery times,
maximum heartbeat gap, app/OS/runtime versions, and timestamped CPU/memory samples
for up to six app processes. They do not contain chat text, file contents, command
arguments, credentials, or an asserted root cause. Samples are taken every five
seconds, plus a fresh sample explicitly requested after stable recovery. This is
a hang detector, not a detector for every dropped frame.
Sleep, page reload, hidden/minimized windows and whole-process suspension are
excluded where observable. A crash can leave a record without a recovery time.

Version 2 records additionally retain:

- Main-thread V8 CPU sampling at 10 ms intervals, controlled from the watchdog via
  `inspector.Session.connectToMainThread()` with no inspector socket or debugger
  pauses. Thirty-second windows rotate in memory (two retained). Recovery retains
  up to six hot call chains with function, sanitized source location and sampled
  self time, filtered to the approximate incident window. This is a bounded profile
  summary, not a full `.cpuprofile`; native stacks and renderer JS are not captured.
  Inspector failure is explicit, and samples lost to window rotation are visible
  through coverage timestamps. A process crash before recovery may leave the
  profile pending. Continuous sampling has overhead; the 10 ms interval bounds
  sampling frequency but is not a guarantee of zero performance impact.
- Up to 128 recent main-process operations, with up to 12 retained per report:
  registered Desktop IPC handling and desktop-store file reads/writes and JSON
  parsing/serialization. Names, start/end, status, elapsed time and available data
  counts are recorded; no IPC arguments, file paths, payloads or errors are copied.
  IPC wall time includes asynchronous waits and is not CPU self time. Uninstrumented
  operations and work in other processes remain outside this trail.
- Main-process RSS, JS heap used/total, external and ArrayBuffer bytes. ArrayBuffers
  are a subset of external memory and must not be added to it. Main V8 GC entries
  include actual event timestamps/durations/kinds and bounded recent detail; totals
  between resource samples preserve counts/duration when the 64-event ring overflows.
  Observer callbacks arrive after the main loop resumes, not during its blockage.
- `first_responsive_at` (first observed healthy interval), `last_responsive_at`
  (start of the final healthy interval), and `recovered_at` (stable recovery).
  `metrics_after` comes from a new request after `recovered_at`, or is null with
  an explicit unavailable status. Main and relayed renderer heartbeat maxima are
  separate; main blockage can delay both and takes precedence in `source`.

Retained v2 records are bounded with explicit omission counts for trimmed call
chains, operations and GC details; v1 records remain readable. The watchdog keeps
recording silently, with no prompt, reminder cooldown, or diagnostic task API.

Settings → 运行诊断 shows this device's records for the last 24 hours, seven days,
or all retained history, including count, maximum heartbeat interval and recent
occurrence. History uses incremental display. Users select an existing authorized
Chat workspace and click 分析卡顿 to open a new Chat and automatically send the
analysis prompt containing the absolute log directory and fixed UTC
start/end timestamps (or all retained records up to the click time). The Agent
reads the files itself and filters by `started_at`. No record bodies are embedded,
no logs are read while preparing the request, and no analysis copies are created.
Subsequent Chat actions are entirely user-directed. Chat failures use existing retry behavior.

The default prompt covers log evidence, business-level causes, architecture and
core technical choices, then prioritized optimization and verification. Its default
authorization is analysis only, without code changes or todo creation. Settings →
运行诊断 → 查看和编辑分析 Prompt displays the editable template. `{日志目录}` and
`{时间范围}` are required literal placeholders filled at analysis time. Save keeps
the template on this device in `diagnostics/stall-analysis-prompt.json`; reset
removes that override and follows the bundled default. Unsaved edits disable
analysis until saved or reset. Invalid/failed saves retain the draft and prior
persisted template. Clearing diagnostic records does not remove this preference.


Analysis never deletes source records. Manual range cleanup confirms deletion of
records whose content tokens still match the displayed view; changed,
new and actively collected records remain. Incomplete crash leftovers are removable. The worker serializes cleanup with writes.
Records are pruned at startup and every minute: seven-day retention and a 20 MiB
budget, oldest records first; active incident writes are retained. Old analysis
copies from previous versions continue to expire under their existing seven-day /
20 MiB budget, but no new copies or analysis directory are created. Limits apply
to recognized valid diagnostic files; unreadable files are reported, not silently
discarded. The Agent reads whatever matching logs remain at analysis time.

## Governed installer packages

The repository workflow `.github/workflows/arcorbit-package.yml` is manually dispatched. The operator chooses an existing immutable `tf/vx.x.x-bN`, `beta/vx.x.x-rcN`, or `appstore/vx.x.x` tag, one installer target (or all), the signing gate, an exact ArcForge provider release, and its SHA-256. The workflow validates the selected tag commit, package version, active `release/*` baseline, and higher release lines. It never creates or moves a branch or tag.

Every installer carries three independently verifiable resources outside ASAR:

- trusted Runtime capability manifests and ledger entrypoints;
- the complete governed Arckit skill payload and its source/content manifest;
- the exact `arcforge-embedded-provider/v1` package selected by release tag and digest.

The application package also carries the ArcOrbit license, its Simplified Chinese reference translation, and third-party notices in both languages. The governed Arckit skill payload carries the authoritative English Apache License 2.0 with each independently distributed skill.

On startup, Desktop validates the distribution and ArcForge provider capability lock, then requests a read-only installation/update plan for the shared ArcForge user catalog. All associated Product Workspaces are checked through the provider's digest-bound migration plan. Checks only display the full proposed cleanup list. Deletion requires explicit user acknowledgement and confirmation of the current plan digest; users may defer cleanup and continue. Only then are unchanged, proven legacy project copies removed without backups; modified, unknown or competing ownership is preserved and reported. ArcForge records catalog provenance and updates old installation relations. ArcOrbit owns scene selection and Codex bindings, and does not install skills into project directories.

Automation task starts have an independent Setup Readiness preflight in addition to the existing Runtime project/capability preflight. A later drift therefore routes back to setup instead of letting the Runtime Kernel infer or repair Codex skill discovery itself.

The embedded `distribution-lock.json` binds those inputs before packaging. Because a file cannot contain its own final digest, each completed installer also has an external `distribution-attestation.json` that binds the installer SHA-256 to the embedded lock digest; the downloadable `checksums.txt` sits beside the installers so its relative filenames verify directly. Actions artifacts are always retained; attaching them to a GitHub Release requires the explicit `draft-release` option and never publishes or mutates an already published release.

For a private ArcForge repository, configure the minimal read-only `ARCFORGE_READ_TOKEN` repository secret. Target signing secrets live in the workflow-selected `internal`, `beta`, or `appstore` GitHub Environment. `required` applies to macOS packaging and needs `MAC_CSC_LINK`, `MAC_CSC_KEY_PASSWORD`, and either `APPLE_API_KEY_BASE64` plus its key ID/issuer/team ID or the Apple ID credential set. The API-key secret contains the base64-encoded `.p8` bytes; the macOS job validates and decodes them into an owner-only file under `RUNNER_TEMP`, exports only that temporary path as `APPLE_API_KEY`, and prefers API-key authentication when both credential sets exist. Electron Builder signs the app and final disk image without notarizing the intermediate app; after the DMG exists, the workflow submits that outermost distribution container to Apple's notary service, staples its ticket, and requires the DMG Gatekeeper assessment to pass before checksums or attestations are generated. Windows and Linux packages are currently built and attested as unsigned regardless of the macOS signing gate. The governed workflow defaults to `required`; `disabled` remains an explicit unsigned macOS internal-test choice, while `auto` records and verifies a macOS signature only when credentials were available.


## Release 本地交付工作台

Release 使用顶部已有产品集和项目范围。项目已关联本地目录后，可以在页面内运行 package scripts、自定义命令、多个 Shell 终端、Git 操作与源码编辑，并使用与 Chat 相同的 Agent 消息和输入组件。后台任务按启动时的账号、项目、目录保留；切换项目不会转移或终止任务。停止 Agent 回答不会停止构建。

开发启动仍使用 `npm run desktop --workspace @arckit/arcorbit`，前置脚本自动构建 xterm/Monaco 离线资源。直接调用 `scripts/build-package-config.mjs` 也会构建这些资源并准备 node-pty 辅助程序权限。Git 使用本机安装和已有凭据；初次签名、凭据输入及完整交互 Git 可使用内置 Shell。

高级 Git 入口优先使用随包 Lazygit，其次发现登录 Shell 中的 Lazygit。不存在时页面显示未安装，保留内置 Git 与终端。构建者可以显式运行 `npm run prepare:lazygit --workspace @arckit/arcorbit -- darwin-x64`（也支持 darwin-arm64、win32-x64、linux-x64/arm64），脚本按版本清单校验 SHA-256，打包配置仅收录与分发目标对应的现有二进制及许可证；启动应用不会下载软件。

验证入口：`npm run test:release --workspace @arckit/arcorbit`；设置 `ARCORBIT_RELEASE_ELECTRON_TEST=1` 后运行 `npm run test:release:electron --workspace @arckit/arcorbit`。Electron 测试使用临时仓库、真实 Git/进程/编辑器和确定性 Agent 替身，不调用真实发布渠道。`scripts/prepare-release-asar-smoke.mjs` 可用已安装依赖准备离线 ASAR 验证载荷；它不代替签名安装包验证。

源码文本编辑上限 2 MiB；执行保留最近 200 条已结束记录，每条保留最多 512 KiB 日志，Agent 分页读取。应用退出清理受管理进程，异常退出后未结束记录标记中断，不通过旧 PID 恢复。发布渠道、健康监控和自动回滚尚未接入；可以执行项目既有命令并查看真实结果。

### ArcForge 内置技能管理

内置技能由随包 ArcForge Embedded Provider 管理。开发态需先准备包含 `stable-catalog/v1`、`project-skill-migration/v1` 与 `catalog-retirement/v1` 的资源；没有兼容 Provider 时环境检查失败，不回退到独立 catalog 或直接删除。Provider 沿用 ArcForge catalog v2 与 projects/appliedSources 安装关系；统一索引位于 stateRoot/catalog/index.json，技能文件位于 catalog/<skillName>/，迁移明细位于 migrations/。首次安装和更新（含 on-demand）均须先展示计划并确认，清理单独确认。Provider 根据历史安装证据与来源缺失检测稳定 catalog 中的退役技能，核验完整内容和其他来源/消费者引用；清理同时维护 catalog 索引和安装关系。Runtime 不按技能名称自行推断或删除退役项。

运行场景集成测试时，可通过 `ARCFORGE_TEST_PROVIDER=/absolute/path/to/arcforge/dist/provider/index.js` 显式指定已编译 Provider；默认使用本地分发资源中的 Provider。`package:local` 在资源组装前将已编译 Provider 显式传给测试。测试只操作临时目录。

无 Provider 资源的普通测试运行会明确跳过场景 Provider 集成测试。分发 CI 在资源组装后设置 `ARCFORGE_REQUIRE_PROVIDER_TESTS=1` 强制运行，资源缺失即失败；本地双仓库构建通过显式 Provider 路径强制运行。

安装状态、来源类型和场景启用是不同维度：统一用户 catalog 可存储所有来源类型，按需类型仍单独展示。旧版独立 catalog 目录不会自动删除；新路径不再读写 managed-catalogs 账本。普通 CLI `catalog list/resolve` 默认查询同一用户索引，支持 `--state-root <绝对路径>`；已有安装关系的 `applied list/drift/run` 支持显式 `--state-root` 并保留原目标策略。


### 执行历史、恢复与清理

Automation 的“执行历史与恢复”保留活动、异常、已停止的普通执行，以及验收问题记录。已停止问题不会重新自动领取，也不会因退出应用而从历史中消失。

- **恢复执行**：重新建立原执行关联，复用原 Agent thread、Case 与执行检查点；支持启动失败而没有 Run ID 的旧记录。工作区已有其他活动执行时，先处理该执行；缺少来源待办、项目或原对话时，显示具体原因并保留历史。
- **停止执行**：结束运行并保留未完成事项。停止控制按 Automation execution ID 隔离，不影响同一待办的另一条验收问题。
- **取消执行**：取消误提交的问题或不再继续的执行，解除本地占位，保留历史和 Case 事实。正在运行时须先停止；不将来源待办或 Case 标记为完成。
- **归档 / 取消归档**：控制历史默认可见性，不删除执行证据；“显示已归档”可以找回记录。
- 执行对话中的消息只发送给选中的执行；“继续”“继续执行”不会创建验收问题。新问题通过待办详情中的“提出验收问题”提交。
- 应用退出使用可恢复中断，不写入人工停止标记。升级前遗留的停止记录可手动恢复；恢复操作兼容旧的按待办存储的停止控制。

清理误建问题时，先取消并按需归档，再恢复原问题。不要通过修改来源待办状态代替验收问题恢复。

## Agent YOLO 模式

在“账号与 Runtime → Codex Runtime”勾选 **YOLO 模式**并保存。设备设置 `settings.codex.yolo_mode` 默认 `false`，只接受布尔值；覆盖 Chat、Idea、Release、项目事情台、Automation 和终端 Agent 接力。开启后 Codex 使用 `never` 审批与 `dangerFullAccess` 沙箱策略，应用业务确认保持有效。保存影响后续消息、新 Run 和终端接力，活动调用保持原配置；关闭后复用线程也显式恢复场景沙箱。设置不会修改全局 Codex 配置。

独立 Runtime CLI 使用 `run --yolo` 开启，`run --no-yolo` 显式恢复常规执行；直接 adapter 调用对应 `yoloMode: true/false`。仅设置 `--approval-policy never` 不会解除沙箱。

## Desktop visual system

Desktop consumes the approved ArcOrbit design in `arckit/visual/_library/brief.md` and its generated tokens. `desktop/renderer/visual-tokens.css` is an exact packaged copy of `arckit/visual/_library/generated-tokens.css`; `visual-system.css` applies those roles across the app shell, workbench, conversations, setup, settings and legacy pages. The application reads only bundled files. Release terminals retain a dark reading surface using the same neutral tokens.

After changing the authoritative YAML, run `python3 arckit/visual/_library/build-preview.py` at the repository root, then `npm run sync:visual --workspace @arckit/arcorbit`. Development startup also synchronizes the CSS. `npm run check:visual --workspace @arckit/arcorbit` and `test/visual-system.test.mjs` detect stale projections.

Run `ARCORBIT_ELECTRON_LAYOUT_TEST=1 node --test runtime/arcorbit/test/visual-system.test.mjs` at the root to check rendered controls across the legacy navigation pages. Set `ARCORBIT_VISUAL_EVIDENCE` to a temporary directory for optional screenshots; screenshots are not design source files and should not be committed. Thing 页面已移除；Chat 共用的待办创建、会话绑定、场景与执行互斥服务保留在 `src/workbench/`，供后续 Chat 与待办一一对应复用。

### Bind an existing todo to Chat

Chat exposes `arcorbit_todo` action `bind` and Desktop exposes “关联已有待办” / “更改关联待办”. Both use the same checked operation. Supply `task_id`, `expected_task_id` (empty for an unassociated Chat), and a stable `request_id`.

Supported cases are deliberately limited:

- An unassociated Chat can adopt an existing todo with no conversation, thread binding, execution history, queued execution or pending Auto request. Its messages and existing thread are retained.
- Binding the current todo again succeeds without changing anything.
- An associated Chat can change from A to B only before either todo has a thread or execution record, before the Chat has a thread, and while B has no conversation. A's content remains intact.

Conflicts return an error; binding does not merge histories, replace a thread, switch conversations, start Auto, or change either todo's content/state. Desktop waits for an idle Chat; the Agent can bind its own unassociated running Chat. Task leases exclude competing executions and concurrent binding requests. A persisted binding intent permits retry after interruption between the session store and thread file writes; a pending request reserves the destination and must be completed before opening it separately. The next Chat turn also resumes that intent. Rebinding clears the old brief review and seed metadata.
