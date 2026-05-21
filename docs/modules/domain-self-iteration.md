# Self Iteration

## 模块范围

- Main domain/service/runtime/storage：`src/main/selfIteration/**`
- Target inspector package：`packages/agent-runtime/src/self/**`
- System tools：`packages/system-tools/src/SelfIteration.ts`
- 外部任务契约草稿：`scripts/self-iteration/task-schema.mjs`
- 外部 supervisor 控制面：`docs/harness/external-agent-supervisor-control-plane.md`
- 相关测试：`src/test/domain/selfIteration/**`、`src/test/tools/collections/SystemSelfIterationTools.test.ts`、`src/test/renderer/features/devConsole/**`

## 职责

- 管理自迭代 run、target process、target workspace 和诊断。
- 提供 self-iteration service 和 IPC。
- 为系统工具提供 developer-context gated 的 target 控制能力。
- 固定外部 AI 调内部 AI 的任务 request / result / evidence schema，供后续 gateway、CLI、MCP/tool 和 Dev Console 复用。
- 提供 `task-tools` 工具清单与调用层，让外部 AI 以 MCP 风格发现 submit/status/watch/observe/supervisor-events/supervise/supervise-loop/repair/abort/health、append-message、probe-tool、provide-approval、record-supervisor-turn、run-quality、promote-or-handoff、三类 profile 控制能力，以及 submit/repair/supervise/supervise-loop 自动 repair 分支的一次性 profile overlay；真正执行仍走 app-local gateway 和受控 task-client。
- `SelfIterationTaskRequest` / `SelfIterationTaskRunnerDispatch` 已带 `executionProfile`、`pluginProfile`、`permissionProfile` 和 `supervisorProfile`；外部 AI repair 任务会继承这些 profile，latest-task 指针和 run ledger 也会记录它们，方便页面和外部 supervisor 对齐。
- 当前 `executionProfile` 的 provider、model、thinkingDepth、maxSteps、timeoutMs、`permissionProfile.approvalMode` 和 `pluginProfile` 的已知 prompt feature 开关已贯穿到 app-local runner；`agentMode=solo` 路由到 `SoloExecutionService`，`agentMode=team` 路由到 `TeamExecutionService`。`teamProfileId=builtin` / `builtin:openrouter` 会以本次运行快照覆盖内置 Team 矩阵，空值 / `system` / `current` 使用当前系统 Team 矩阵；命名 id 会加载 `.velaros/self-iteration/team-profiles/<id>.json`，`file:<path>` 会加载工作区内显式 Team 配置文件。`pluginConfigRefs` 会加载内置插件 profile 或 `.velaros/self-iteration/plugin-profiles/<id>.json` / 工作区内 `file:<path>`，再与显式 `enabledPluginIds` / `disabledPluginIds` 合并成本次 runner 的 prompt feature 快照；它不会自动启动插件或写全局设置。approval、run-quality 与 execution / permission / plugin profile 已有账本控制接口；下一轮 repair 会读取最新 execution / permission / plugin profile 控制事件并覆盖 repair request。profile 控制事件会显式记录 `hotUpdateSupported=false` 和 `appliesTo=next-repair-task`，说明不会热替换正在运行的内部 AI。
- 按 supervisor 控制平面逐步补齐页面同等控制能力：append message、approval、Solo / Team / 模型 / maxSteps、插件 profile、会话权限 profile、quality run 和 promotion handoff；append message / approval 已能在内部 runner 等待态下投递到运行时；promotion 只能由外部 supervisor 显式触发，并受 `allowPromotion`、status 和 evaluation 门禁保护。
- Dev Console 右侧 Supervisor Lane 已展示外部 supervisor 控制轨迹，并接入 `record-supervisor-turn`、`record-supervisor-evaluation`、`append-message`、`provide-approval`、`run-quality`、profile 控制和 `abort-run` 停止事件。页面在知道最新外部任务后会通过 app IPC 调用 `SelfIterationService.getSupervisorEventStream()`，与 HTTP `GET /tasks/:taskId/supervisor-events`、CLI `supervisor-events` 和工具 `velaros_self_iteration_supervisor_events` 共用同一份 summary stream；没有外部任务时回退到 workspace raw ledger 归一化。
- `observe_task` 已按 `supervisorProfile` 输出循环策略：统计 supervisor turn、计算剩余额度、在 `maxSupervisorTurns` 耗尽时停止生成 repair handoff，并按 `appendStrategy` 给出建议的 supervisor 下一步动作。
- `supervise_task` / CLI `supervise` 已把一轮外部 AI observe -> decision -> optional repair -> record loop 收成单步入口；默认只观察和记账，只有显式启用 action 且策略允许时才自动提交 repair。
- `supervise_loop` / CLI `supervise-loop` 已把多轮外部 AI loop 收成有界执行入口，并输出与写回 `ExternalSupervisorEvaluation`，用于描述 outcome、stopReason、repairActions、qualityRuns、latestQualityStatus、issues 和 nextActions；开启 `verifyAfterAction` 后会在自动 repair 后运行模块化质量验证，Supervisor Lane 已能展示 `record-supervisor-evaluation`。
- 将外部 AI 的监督动作写入可观察账本，让 Dev Console 右侧 Supervisor Lane 能显示外部 AI 的观察摘要、决策、工具调用和下一步等待条件。
- 明确外部 AI 是开发者 / 老师，内部 AI 是被观察、被评估、被优化的 VelarOS 产品能力；本模块提供观测、证据和受控执行边界，不把内部 AI 升级成无监督的自驱开发者。
- 涉及修改 VelarOS 自身代码时，继续通过 target workspace/worktree 隔离执行，再由质量门禁和 promotion 决定是否合回源工作区。
- 为 Dev Console 提供 workspace 级 run 观测视图：外部 AI 通过 gateway 创建的 `gateway:<taskId>` 会话，也应能在同一 workspace 的观测台中被看到、检查、打断和补充消息。
- Dev Console 可展示外部任务 decision 和 repair request 调试入口，但不直接接管外部任务调度。
- focused 质量策略统一落到 `node scripts/quality/run.mjs --changed --quality-policy focused`，由质量选择器解析直接命中的模块 suite；self-iteration 任务网关不再生成 `<focused-suite>` 占位命令。
- 每次质量运行会产出 `docs-sync.md` / `docs-sync.json`，self-iteration 的外部 AI 报告应引用该 artifact 说明文档同步状态或待判断项。

## 不负责

- 不直接修改 agent loop。
- 不绕过显式人工确认把宿主消息发给分身。
- 不管理普通 workspace domain 的文件写入规则。
- 不把 Dev Console 当作任务调度器；Dev Console 只做外部任务观测、debug chat、打断和补充消息。
- 不让 Dev Console 的本地聊天 runtime 自动改写外部 run 状态；外部任务的状态、事件和证据应由 gateway / 内部 runner 写入账本。
- 不做无外部 AI / 人类开发者监督的长期自触发、自 promotion 或自我改写主线。

## 入口文件

- `src/main/selfIteration/Domain.ts`
- `src/main/selfIteration/Service.ts`
- `src/main/selfIteration/Runtime.ts`
- `src/main/selfIteration/RuntimeProcess.ts`
- `src/main/selfIteration/RuntimeWorkspace.ts`
- `src/main/selfIteration/RunStore.ts`
- `src/main/selfIteration/TargetProcess.ts`
- `src/main/selfIteration/TargetWorkspace.ts`
- `src/main/selfIteration/AppTaskServer.ts`
- `src/main/selfIteration/InternalRunner.ts`
- `src/main/selfIteration/TaskArtifactStore.ts`
- `src/main/selfIteration/TaskGateway.ts`
- `packages/agent-runtime/src/self/target-inspector.ts`
- `scripts/self-iteration/task-schema.mjs`
- `scripts/self-iteration/task-client.mjs`
- `scripts/self-iteration/task-gateway.mjs`
- `scripts/self-iteration/task-server.mjs`
- `scripts/self-iteration/task-tools.mjs`
- `docs/harness/external-agent-supervisor-control-plane.md`

## 测试锚点

- `src/test/domain/selfIteration/SelfIterationDomainService.test.ts`
- `src/test/domain/selfIteration/SelfIterationTaskGateway.test.ts`
- `src/test/tools/collections/SystemSelfIterationTools.test.ts`
- `src/test/renderer/features/devConsole/**`
- `node scripts/self-iteration/task-schema.mjs`
- `node scripts/self-iteration/task-gateway.mjs plan`
- `node scripts/self-iteration/task-gateway.mjs dispatch`
- `node scripts/self-iteration/task-client.mjs`
- `node scripts/self-iteration/task-client.mjs submit --file <request.json> --agent-mode team --model openrouter/auto --max-steps 24 --enable-plugin browser --permission-mode full-access --json`
- `node scripts/self-iteration/task-client.mjs repair --workspace-root <path> --task-id <id> --agent-mode solo --max-steps 12 --permission-mode low-risk-auto --json`
- `node scripts/self-iteration/task-client.mjs supervise --workspace-root <path> --task-id <id> --act --agent-mode team --max-steps 20 --json`
- `node scripts/self-iteration/task-client.mjs supervise-loop --workspace-root <path> --task-id <id> --act --verify-after-action --suite self-iteration:task-schema --loop-turn-limit 3 --json`
- `node scripts/self-iteration/task-client.mjs supervisor-events --workspace-root <path> --task-id <id> --event-limit 50 --json`
- `node scripts/self-iteration/task-client.mjs probe-tool --workspace-root <path> --task-id <id> --tool <tool-name> --args-json '<json>' --json`
- `node scripts/self-iteration/task-tools.mjs list --json`
- `node scripts/self-iteration/task-client.mjs append-message --workspace-root <path> --task-id <id> --message <text> --json`
- `node scripts/self-iteration/task-client.mjs provide-approval --workspace-root <path> --task-id <id> --decision approved --risk-level low --json`
- `node scripts/self-iteration/task-client.mjs record-supervisor-turn --workspace-root <path> --task-id <id> --observed <text> --decision <text> --json`
- `node scripts/self-iteration/task-client.mjs run-quality --workspace-root <path> --task-id <id> --suite self-iteration:task-schema --quality-policy focused --json`
- `node scripts/self-iteration/task-client.mjs promote-or-handoff --workspace-root <path> --task-id <id> --decision promote|handoff|reject --json`
- `node scripts/self-iteration/task-client.mjs set-execution-profile --workspace-root <path> --task-id <id> --profile-json <json> --json`
- `node scripts/self-iteration/task-client.mjs set-permission-profile --workspace-root <path> --task-id <id> --profile-json <json> --json`
- `node scripts/self-iteration/task-client.mjs set-plugin-profile --workspace-root <path> --task-id <id> --profile-json <json> --json`
- `node scripts/self-iteration/task-tools.mjs call --name velaros_self_iteration_append_message --input <json> --json`
- `node scripts/self-iteration/task-tools.mjs call --name velaros_self_iteration_probe_tool --input <json> --json`
- `node scripts/self-iteration/task-tools.mjs call --name velaros_self_iteration_provide_approval --input <json> --json`
- `node scripts/self-iteration/task-tools.mjs call --name velaros_self_iteration_record_supervisor_turn --input <json> --json`
- `node scripts/self-iteration/task-tools.mjs call --name velaros_self_iteration_supervise_task --input <json> --json`
- `node scripts/self-iteration/task-tools.mjs call --name velaros_self_iteration_supervise_loop --input <json> --json`
- `node scripts/self-iteration/task-tools.mjs call --name velaros_self_iteration_supervisor_events --input <json> --json`
- `node scripts/self-iteration/task-tools.mjs call --name velaros_self_iteration_set_execution_profile --input <json> --json`
- `node scripts/self-iteration/task-tools.mjs call --name velaros_self_iteration_set_permission_profile --input <json> --json`
- `node scripts/self-iteration/task-tools.mjs call --name velaros_self_iteration_set_plugin_profile --input <json> --json`
- `node scripts/self-iteration/task-tools.mjs call --name velaros_self_iteration_run_quality --input <json> --json`
- `node scripts/self-iteration/task-tools.mjs call --name velaros_self_iteration_promote_or_handoff --input <json> --json`
- `node scripts/self-iteration/task-tools.mjs call --name velaros_self_iteration_observe_task --input <json> --json`
- `node scripts/self-iteration/task-client.mjs observe --workspace-root <path> --task-id <id>`
- `node scripts/self-iteration/task-client.mjs repair --workspace-root <path> --task-id <id>`
- app IPC：`selfIteration.executeSelfIterationTaskRun`、`selfIteration.getSelfIterationSupervisorEventStream`
- app HTTP：`POST /tasks/execute`、`GET /tasks/latest`、`GET /tasks/:taskId`、`GET /tasks/:taskId/supervisor-events`、`POST /tasks/:taskId/append-message`、`POST /tasks/:taskId/tool-probe`、`POST /tasks/:taskId/approval`、`POST /tasks/:taskId/supervisor-turn`、`POST /tasks/:taskId/supervisor-evaluation`、`POST /tasks/:taskId/quality`、`POST /tasks/:taskId/promotion`、`POST /tasks/:taskId/execution-profile`、`POST /tasks/:taskId/permission-profile`、`POST /tasks/:taskId/plugin-profile`、`POST /runs/events`、`POST /runs/abort`
- `node scripts/self-iteration/task-gateway.mjs run`
- `node scripts/self-iteration/task-gateway.mjs status`
- `node scripts/self-iteration/task-server.mjs --smoke`
