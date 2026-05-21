# 外部 AI Supervisor 控制平面

> 本文是 VelarOS 自我迭代主线的权威目标文档。
> 目标不是让内部 AI 自己无限循环，而是让 Codex、Cursor、Claude Code、VelarOS 外部 supervisor 或未来自研外部 agent，逐步代替人类开发者在 Dev Console 中完成调试、开发、测试、打断、追加、授权、复盘和下一轮修复。

## 终极目标

外部 AI 最终应能像人类开发者一样接管 VelarOS 内部 AI 产品迭代：

- 给内部 AI 下发真实开发 / debug / 验证任务。
- 实时观察内部 AI 的 run ledger、工具调用、质量证据、运行时错误、target chat、截图和日志。
- 在发现跑偏、卡住、权限阻塞、测试失败或上下文不足时，随时中断、停止 target、追加消息、补充上下文或发起 repair。
- 按任务设置内部 AI 的执行方式，例如 Solo / Team、模型、厂商、思考深度、maxSteps、maxRounds、质量策略、插件开关、测试范围和权限等级。
- 直接按当前会话 profile 试调用 VelarOS 内部工具，验证工具是否对内部 AI 可见、参数是否正确、权限是否阻塞、真实输出是什么。
- 运行模块化质量管线并根据报告修复内部 agent 的 prompt、工具、权限、测试、文档或产品代码问题。
- 把外部 AI 的所有动作写入同一份账本，并实时反馈到 Dev Console，让人类能随时观察、接管或复盘。

这个系统的核心不是“CLI 能发命令”，而是一个外部 supervisor control plane：页面中人能做的监督动作，外部 AI 也必须能通过结构化 API 做；外部 AI 做过什么，页面也必须能看到。

## 角色边界

| 角色 | 定位 | 能做什么 |
| --- | --- | --- |
| 人类开发者 | 最终 owner / 可接管者 | 在页面观察、打断、追加、授权、改变策略、查看报告 |
| 外部 AI supervisor | 开发者代理 / 老师 | 通过 CLI / HTTP / MCP 风格工具接管人类在页面中的监督动作 |
| VelarOS 内部 AI | 被测产品能力 / 学生 | 在受控 runner、权限和 worktree 中执行任务并产出证据 |
| Dev Console | 观测和 debug UI | 展示内部 AI 执行情况、外部 supervisor 决策轨迹、人工接管入口 |
| 质量管线 | 裁判和证据层 | 按模块跑测试、类型检查、架构检查、报告和 docs-sync |

外部 AI supervisor 可以主动开发和修复 VelarOS 代码，但它必须通过项目质量管线和权限边界工作。内部 AI 不允许无监督自触发、自 promotion 或自行扩大权限。

## 控制平面

外部 supervisor 控制平面由四层组成：

1. **任务层**：创建、配置、执行、等待、repair、promotion handoff。
2. **观测层**：读取 task status、run event tail、target runtime、质量报告、文档同步报告。
3. **控制层**：中断、停止、追加消息、提供批准、切换执行 profile、启停插件、调整权限策略。
4. **展示层**：Dev Console 同步显示内部 AI 执行状态和外部 supervisor 的可审计决策轨迹。

```text
外部 AI supervisor
  -> supervisor tools / CLI / HTTP
  -> app-local gateway
  -> SelfIterationService
  -> internal AI runner
  -> run ledger / task artifacts / quality reports
  -> Dev Console observation + supervisor lane
```

## Dev Console 产品形态

页面要分清两条流：

- **主区域**：显示内部 AI 的执行情况，包括当前 run、阶段、工具、质量证据、错误、target 状态、后台事件和最终 evaluation。
- **右侧小聊天框 / Supervisor Lane**：显示外部 AI supervisor 的循环轨迹，例如观察摘要、决策、调用了哪个控制工具、为什么中断、为什么追加消息、为什么发起 repair、下一步等待什么。

Supervisor Lane 不展示模型私有 chain-of-thought 原文，而是展示可审计的决策摘要和动作日志：

- `observed`：外部 AI 看到了什么证据。
- `decision`：本轮判断是什么。
- `action`：调用了哪个工具或 API。
- `reasonSummary`：面向人类复盘的简短理由。
- `result`：动作是否成功，是否写入 run ledger。
- `nextWatch`：下一次轮询或等待条件。

外部 AI 的每个控制动作都必须进入 ledger，页面实时可见。人类在页面里的打断、追加和授权动作也应写成同构事件，方便外部 AI 继续接手。

## 任务请求 vNext

`SelfIterationTaskRequest` 需要从“目标 + 质量策略”扩展为完整执行 profile。

```ts
interface SelfIterationTaskRequestVNext {
  objective: string
  mode: 'analyze' | 'edit' | 'verify' | 'repair' | 'full-loop'
  workspaceRoot: string
  targetBranch?: string
  qualityPolicy: 'focused' | 'changed' | 'full'
  requiredEvidence?: Array<'diff' | 'tests' | 'runtime' | 'target-chat' | 'screenshot' | 'docs' | 'log' | 'quality-report'>
  allowPromotion: boolean

  executionProfile: {
    agentMode: 'solo' | 'team'
    providerId?: string
    modelId?: string
    teamProfileId?: string
    thinkingDepth?: 'fast' | 'balanced' | 'deep'
    maxSteps?: number
    maxRounds: number
    timeoutMs?: number
  }

  pluginProfile?: {
    enabledPluginIds?: string[]
    disabledPluginIds?: string[]
    pluginConfigRefs?: string[]
    allowInactivePluginSuggestions?: boolean
  }

  permissionProfile?: {
    approvalMode: 'low-risk-auto' | 'full-access'
    allowHighRiskTools?: boolean
    allowDestructiveGit?: boolean
    allowOutsideWorkspaceWrite?: boolean
    requireHumanConfirmationFor?: string[]
  }

  supervisorProfile?: {
    loopMode: 'observe-only' | 'supervised-auto-repair' | 'full-supervisor'
    maxSupervisorTurns?: number
    stopOnFirstFailure?: boolean
    appendStrategy?: 'none' | 'on-blocker' | 'on-drift' | 'on-quality-failure'
  }
}
```

第一版可以不一次实现所有字段，但 schema 必须先把边界放出来，后续 CLI、HTTP、MCP tools、Dev Console 都复用同一份契约。

## 控制工具清单

外部 AI 最终需要这些能力。已落地的能力继续保留，未落地的按阶段补齐。

| 工具 | 用途 | 页面等价动作 | 状态 |
| --- | --- | --- | --- |
| `submit_task` | 创建并执行内部 AI 任务 | 人手动发起一次 debug / 开发任务 | 已有基础版 |
| `status_task` | 读取任务状态 | 查看任务卡片 | 已有基础版 |
| `watch_task` | 等待终态 | 人盯着任务跑完 | 已有基础版 |
| `observe_task` | 合并 task status 与 run events | 查看主区域后台事件 | 已有基础版 |
| `supervisor_events` | 读取外部监督事件流和控制动作尾巴 | 查看 Supervisor Lane 事件轨迹 | 已有专用 stream 版 |
| `repair_task` | 基于失败归因发起修复任务 | 人复制 repair request 继续调试 | 已有基础版 |
| `abort_run` | 中止当前 run / target | 点击停止 / 打断 | 已有基础版 |
| `append_message` | 给内部 AI 追加消息或上下文 | 在 debug 聊天框发消息 | 已有账本版 |
| `probe_tool` | 用内部 Agent 工具上下文真实试调用一个工具 | 人在页面 / 控制台手动验证工具是否可用 | 已有 app-local 执行 + 账本版 |
| `provide_approval` | 对等待确认的操作给出批准 / 拒绝 | 页面确认卡片 | 已有账本版 |
| `set_execution_profile` | 切换 Solo / Team、模型、maxSteps、思考深度 | 聊天页 + 菜单设置 | 已有账本版，下一轮 repair 会消费最新值 |
| `set_permission_profile` | 设置本会话授权级别 | `+` 菜单权限 | 已有账本版，下一轮 repair 会消费最新值 |
| `set_plugin_profile` | 启停插件和上传 / 引用配置 | 插件面板 | 已有账本版，下一轮 repair 会消费最新值 |
| `run_quality` | 跑 focused / changed / full 质量门禁 | 人在终端跑验证 | 已有外部执行 + 账本版 |
| `promote_or_handoff` | 生成或执行 promotion handoff | 人审查合入 | 已有外部决策 + 门禁版 |

工具实现原则：

- CLI、HTTP、MCP 风格工具只是同一控制面的不同 transport。
- 所有写操作必须写入 supervisor ledger event。
- 所有高风险动作必须走会话级权限策略；没有权限时返回 `needs-approval`，页面也显示同一张待处理卡片。
- 插件默认不自动启动；外部 AI 可以查询、建议、请求启用，但启用动作要落到会话配置和事件账本。
- 外部 AI 读取自己或其它 supervisor 的动作时，优先使用 `GET /tasks/:taskId/supervisor-events`、`task-client supervisor-events` 或 `velaros_self_iteration_supervisor_events`；通用 `/runs/events` 只作为底层事件尾巴，不要求外部 AI 自己筛选控制事件。

`probe_tool` 是外部 AI 优化内部 AI 工具链路前的地基动作，不是静态工具清单。外部 AI 可以调用：

```bash
node scripts/self-iteration/task-client.mjs probe-tool \
  --workspace-root <path> \
  --task-id <id> \
  --tool read_file \
  --args-json '{"path":"package.json"}' \
  --enable-plugin browser \
  --permission-mode low-risk-auto \
  --json
```

等价 HTTP 为 `POST /tasks/:taskId/tool-probe`，等价 MCP 风格工具为 `velaros_self_iteration_probe_tool`。请求可以携带 `executionProfile`、`pluginProfile`、`permissionProfile`、`allowHighRisk` 和工具 `args`；返回 `velaros.selfIterationToolProbe`，包含 `visible`、`categoryId`、`permissions`、`promptFeatures`、`enabledToolCategories`、`status=passed|failed|blocked`、`outputPreview`、`error` 和下一步建议。默认不执行高风险 probe；需要验证危险命令或系统控制时，必须显式传 `permissionProfile.approvalMode=full-access` 且 `allowHighRisk=true`。结果会以 `action=probe-tool` 写入 supervisor ledger，Dev Console Supervisor Lane 可见。

## Supervisor Loop

外部 AI supervisor 的标准循环：

1. `submit_task` 或接手已有 task。
2. `observe_task` 读取内部 AI 当前状态、事件、质量证据和页面可见摘要。
3. 必要时先 `probe_tool` 复现内部 AI 将要使用或刚刚失败的工具调用，确认问题是参数、权限、插件、上下文还是工具实现。
4. 分类判断：继续等待、追加上下文、中断、授权、切换 profile、发起 quality、repair 或停止。
5. 调用控制工具并写入 supervisor event。
6. Dev Console Supervisor Lane 显示动作和决策摘要。
7. 循环直到任务通过、阻塞需要人类、或达到预算上限。
8. 输出 supervisor evaluation：内部 AI 哪里表现好，哪里失败，应该改 prompt、tool、权限、测试、文档还是产品代码。

外部 AI 的循环可以自动运行，但必须有预算和退出条件，例如 `maxSupervisorTurns`、`pollTimeoutMs`、`maxRounds` 和 `stopOnFirstFailure`。

## 权限和安全边界

权限是会话级，不是全局临时写入：

- 默认 `low-risk-auto`：允许低风险工作区读写、模块化测试、状态读取和受控日志采集。
- `full-access`：允许高风险 Git、递归删除、非工作区写入等，需要显式确认，页面用红色提示。
- 插件启用、外部网络、浏览器自动化、系统控制、非工作区文件修改应按风险分类进入权限策略。
- 内部 AI 和外部 supervisor 都不能绕过 worktree 隔离、质量门禁和 promotion handoff。

权限结果要同时返回给外部 AI 和页面：

```ts
interface SupervisorPermissionDecision {
  status: 'approved' | 'denied' | 'needs-human-confirmation'
  scope: 'session'
  riskLevel: 'low' | 'high'
  reason: string
  confirmationEventId?: string
}
```

## 账本和可视化

需要新增 supervisor 事件流，不替代现有 self-iteration run ledger，而是和它关联：

```ts
interface ExternalSupervisorEvent {
  id: string
  taskId: string
  runId?: string
  supervisorSessionId: string
  kind:
    | 'observed'
    | 'decision'
    | 'tool-call'
    | 'append-message'
    | 'approval'
    | 'profile-change'
    | 'plugin-change'
    | 'quality-run'
    | 'repair'
    | 'abort'
    | 'handoff'
    | 'error'
  title: string
  summary: string
  payload: Record<string, unknown>
  createdAt: number
}
```

Dev Console 要显示：

- 内部 AI run：主区域。
- 外部 supervisor event：右侧 Supervisor Lane。
- 关联线索：同一个 `taskId`、`runId`、`supervisorSessionId`。
- 人类动作和外部 AI 动作用同构事件展示，方便交接。

## 分阶段落地

### S0：重新校准文档和协议

- 明确外部 AI 是最终接管人类 Dev Console 操作的 supervisor。
- 把 CLI / HTTP / MCP tools 定位为控制平面 transport，不是独立目标。
- 写清任务 vNext、控制工具、权限、插件、执行 profile、页面展示和 supervisor loop。

### S1：扩展 schema 和 artifact

- 扩展 `SelfIterationTaskRequest`：加入 `executionProfile`、`pluginProfile`、`permissionProfile`、`supervisorProfile`。
- 扩展 `task-tools list`：把新控制工具以 schema 方式暴露出来。
- task artifact 写入请求 profile、权限判断、插件配置和 supervisor session id。

当前已落地 S1 的第一段：`SelfIterationTaskRequest` / `SelfIterationTaskRunnerDispatch` 已接入 `executionProfile`、`pluginProfile`、`permissionProfile` 和 `supervisorProfile`，CLI gateway、main-process gateway、fixtures、task template 和 MCP 风格 `task-tools` manifest 都复用同一份 profile 合同。`task-tools list --json` 会把 profile schema 内联到 submit task 入参里，避免外部 AI / IDE 读取到悬空 `$ref`。`submit_task` 和 `repair_task` 支持顶层一次性 profile overlay；`task-client submit` / `repair` 也支持 `--agent-mode`、`--provider`、`--model`、`--team-profile`、`--thinking-depth`、`--max-steps`、`--enable-plugin`、`--disable-plugin`、`--plugin-config`、`--permission-mode`、`--allow-high-risk-tools` 等命令参数。`repair_task` 会继承原任务的 profile，并允许外部 AI 对下一轮 repair 做临时覆盖，防止第二轮修复丢失模型、权限、插件或 supervisor 策略。

当前已落地 S1 的第二段：app-local headless runner 已使用 `executionProfile.providerId`、`modelId`、`thinkingDepth`、`maxSteps` 和 `timeoutMs` 覆盖默认执行配置；`permissionProfile.approvalMode` 已映射到内部 Agent 的会话级 `permissionApprovalMode`，所以低风险默认自动批准、完全访问自动批准高风险确认会在下一轮内部 runner 中生效；`pluginProfile.enabledPluginIds` / `disabledPluginIds` 已映射到已知 prompt feature 开关，决定下一轮内部 runner 是否暴露 Browser / Office / Widget 等插件工具。`supervisorProfile` 目前先写入 dispatch、latest-task 指针和 run ledger，下一步在 S2 里接到 supervisor event 控制接口。

### S2：打通 app-local 控制 API

- `POST /tasks/:taskId/append-message`
- `POST /tasks/:taskId/approval`
- `POST /tasks/:taskId/supervisor-turn`
- `POST /tasks/:taskId/execution-profile`
- `POST /tasks/:taskId/permission-profile`
- `POST /tasks/:taskId/plugin-profile`
- `POST /tasks/:taskId/quality`
- `POST /tasks/:taskId/promotion`
- 所有接口写入 supervisor event，并能被 `observe_task` 读到。

当前已落地 S2 的第一段：`POST /tasks/:taskId/append-message` 已接入 app-local gateway，`node scripts/self-iteration/task-client.mjs append-message` 和 `velaros_self_iteration_append_message` tool 也已可用。该动作会把外部 supervisor 的补充消息写入对应 run ledger，返回 `velaros.selfIterationSupervisorControlResult`。当对应内部 runner session 正在 `awaiting_input` 时，app-local gateway 会把消息投递给 `ExecutionService.provideInputForSourceSession()`，并标记 `delivery=runtime-applied`；否则退回 `delivery=ledger-only`，作为下一轮 repair/control 可审计上下文。

当前已落地 S2 的第二段：`POST /tasks/:taskId/execution-profile`、`POST /tasks/:taskId/permission-profile` 和 `POST /tasks/:taskId/plugin-profile` 已接入 app-local gateway；`task-client` 对应提供 `set-execution-profile`、`set-permission-profile`、`set-plugin-profile`，`task-tools list --json` 也会暴露 `velaros_self_iteration_set_execution_profile`、`velaros_self_iteration_set_permission_profile`、`velaros_self_iteration_set_plugin_profile`。这些动作同样返回 `velaros.selfIterationSupervisorControlResult` 并写入 run ledger，当前语义是 `delivery=ledger-only`：外部 supervisor 的会话调参已可被页面、`observe_task` 和专用 `supervisor_events` 看到；`observe` / `repair` 会读取最新 profile 控制事件，并把它们覆盖进下一轮 repair request。事件 payload 会明确写出 `hotUpdateSupported=false`、`appliesTo=next-repair-task`、`effectiveScope=next-dispatched-internal-run` 和不能热更新的原因，避免外部 AI 误以为正在运行的模型 / 插件 / 权限快照已经被安全替换。

当前已落地 S2 的第三段：`POST /tasks/:taskId/approval` 已接入 app-local gateway；`task-client` 对应提供 `provide-approval`，`task-tools list --json` 也会暴露 `velaros_self_iteration_provide_approval`。它可以记录 `approved` / `denied`、`low` / `high` risk、`approvalId`、目标和理由，并进入 `observe_task.supervisorControls`。当对应内部 runner session 正在 `awaiting_confirmation` 时，app-local gateway 会调用 `ExecutionService.resolveConfirmationForSourceSession()` 释放或拒绝等待中的内部执行，并标记 `delivery=runtime-applied`；没有等待中的确认时保留 `delivery=ledger-only`。

当前已落地 S2 的第四段：`POST /tasks/:taskId/supervisor-turn` 已接入 app-local gateway；`task-client` 对应提供 `record-supervisor-turn`，`task-tools list --json` 也会暴露 `velaros_self_iteration_record_supervisor_turn`。它用于记录外部 AI 每一轮 observe -> decision -> act 的可审计摘要，字段包括 `observed`、`decision`、`actionSummary`、`reasonSummary`、`result` 和 `nextWatch`。这不是模型私有思维链，而是给页面、人类和下一轮外部 AI 复盘用的调试轨迹。

当前已落地 S2 的第五段：`POST /tasks/:taskId/quality` 已接入 app-local gateway；`task-client` 对应提供 `run-quality`，`task-tools list --json` 也会暴露 `velaros_self_iteration_run_quality`。这一步采用“外部执行、内部记账”：外部 supervisor 在源码工作区运行 `scripts/quality/run.mjs`，支持 `--suite`、`--changed` / `--all`、`--quality-policy`、`--base` 和 `--bail`，随后把质量 run id、suite、状态、摘要和报告产物写入 run ledger。它的 `delivery=external-executed`，让 Dev Console 和 `observe_task` 能看到外部 AI 何时跑了哪组模块化验证以及结果如何。

当前已落地 S2 的第六段：`observe_task` / `task-client observe` 已消费 `supervisorProfile` 的循环策略。decision 会返回 `loopPolicy`，包含 supervisor turn 计数、剩余额度、`stopOnFirstFailure`、`appendStrategy` 和 `autoRepairAllowed`；当 `record-supervisor-turn` 数量达到 `maxSupervisorTurns` 时，decision 会变成 `stop-budget-exhausted` 并移除 `repairRequest`。这让外部 AI 可以自动循环，但不会在预算耗尽后继续无限 repair。

当前已落地 S2 的第七段：`POST /tasks/:taskId/promotion`、CLI `promote-or-handoff` 和工具 `velaros_self_iteration_promote_or_handoff` 已接入外部 promotion 决策。`decision=handoff|reject` 只写入 run ledger；`decision=promote` 只有在原任务 `allowPromotion=true`、task/result status 均为 `passed`、evaluation outcome 为 `passed` 时，才调用现有 worktree promotion。该动作由外部 supervisor 触发并记录为 `request-promotion`，内部 AI 不能自 promotion。

### S3：Dev Console Supervisor Lane

- 右侧小聊天框改造成外部 supervisor lane。
- 显示外部 AI 的观察摘要、决策、工具调用、等待条件和失败归因。
- 人类在页面上的打断、追加、授权也写入同构 supervisor event。
- 主区域继续显示内部 AI 执行状态。

当前已落地 S3 的第一段：Dev Console 顶部栏新增 `Supervisor Lane` 入口，右侧面板会从 workspace 级 self-iteration run ledger 中抽取 `record-supervisor-turn`、`record-supervisor-evaluation`、`abort-run`、`append-message`、`provide-approval`、`run-quality`、`request-promotion` 和三类 profile 控制事件，按时间线展示外部 AI 的观察、决定、评估结论、动作摘要、停止请求、来源、投递方式、task/run、运行时投递结果、质量 run、授权结果、promotion 决策、目标和配置摘要。`append-message` / `provide-approval` 已能显示 `runtime-applied` 的内部 execution 摘要，人工可以看到外部 AI 何时真正恢复了内部 Agent。

当前已落地 S3 的第二段：Supervisor Lane 顶部新增监督概览。它会从最新 `record-supervisor-evaluation`、`record-supervisor-turn` 和 `run-quality` 事件汇总 outcome、stopReason、repair 次数、质量验证次数、最新质量状态、质量 run、suite、决策摘要和下一步观察点。这样页面右侧不只是事件列表，而是能直接回答“外部 AI 这一轮监督现在停在哪、证据是否通过、下一步等什么”。

### S4：外部 supervisor 自动循环

- `task-tools` 已增加 `supervise_task` 和 `supervise_loop`。
- 循环策略：observe -> classify -> act -> record -> continue/stop。
- 支持预算、退出条件、质量策略和失败归因。
- 输出 `ExternalSupervisorEvaluation`。

当前已落地 S4 的第一段：CLI `supervise` 和工具 `velaros_self_iteration_supervise_task` 已提供一轮外部 supervisor loop。它会先调用 `observe_task` 读取内部 AI 状态、decision、run ledger 和循环策略，再把本轮观察、判断、动作结果和下一步观察点写入 `record-supervisor-turn`。默认只观察和记账；只有显式 `--act` / `act=true` 且当前 `loopPolicy.autoRepairAllowed=true` 时，才会自动提交 `repair-task`。promotion、approval、append message、quality run 和高风险授权仍保持显式工具调用。

当前已落地 S4 的第二段：CLI `supervise-loop` 和工具 `velaros_self_iteration_supervise_loop` 已提供有界多轮 supervisor loop。它会在 `loopTurnLimit` 内重复执行单步 supervise，并在 repair 结果仍为 `repair` 时切换到新 repair task 继续观察；当结果 passed、预算耗尽、动作被策略阻止或遇到非 repair 决策时停止。输出包含 `velaros.selfIterationExternalSupervisorLoopRun` 和内嵌 `velaros.selfIterationExternalSupervisorEvaluation`，并会通过 `POST /tasks/:taskId/supervisor-evaluation` 写入 run ledger，事件 action 为 `record-supervisor-evaluation`。Dev Console Supervisor Lane 已识别该事件，用于让外部 AI / 页面知道本轮自动监督的 outcome、stopReason、repairActions、issues 和 nextActions。

当前已落地 S4 的第三段：`supervise-loop` 支持 `--verify-after-action` / `verifyAfterAction`。外部 AI 可以在同一次循环中传入 `suiteIds`、`qualityPolicy`、`qualityMode`、`baseRef` 和 `bail`，让每个自动 repair action 后立刻执行模块化质量验证，并把结果写入 `/tasks/:taskId/quality`。最终评估会记录 `qualityRuns`、`latestQualityStatus`、`latestQualityRunId`；如果质量未通过，循环会以质量 stopReason 停下，等待外部 AI 读取报告、修复内部 agent 的执行链路或下发下一轮 repair。

### S5：自我优化闭环

- 根据 supervisor evaluation 生成产品改进任务。
- 外部 AI 修复内部 AI 的 prompt、工具能力、权限策略、测试覆盖、Dev Console 展示或 agent runtime bug。
- 质量管线和文档同步作为每轮闭环出口。

## 当前缺口

- profile 合同已进入 task request / dispatch / manifest / repair 继承；execution / permission / plugin profile 已有 app-local 账本控制接口，且下一轮 repair 会消费最新 profile 控制事件；其中 execution profile、permission profile 和已知插件 prompt feature 已能影响下一轮 app-local runner。正在运行的 internal AI runner 不做热替换，事件会明确 `hotUpdateSupported=false` 和作用范围。
- `task-tools` 目前已有基础 submit/status/watch/observe/supervisor-events/supervise/supervise-loop/repair/abort/health、append、approval、supervisor-turn、run-quality、promote-or-handoff、三类 profile 更新，以及 submit/repair/supervise/supervise-loop 自动 repair 分支的一次性 profile overlay；`supervise-loop` 已支持行动后质量验证参数，append 和 approval 已能在内部 runner 等待态下投递到运行时，profile / plugin / permission 控制会作为下一轮 runner 快照生效并可被 `observe` 与 `supervisor-events` 明确读出。
- app-local HTTP gateway 已有 append-message、approval、supervisor-turn、supervisor-evaluation、quality、promotion 与三类 profile 控制接口；append-message 和 approval 已接入运行中等待态恢复，profile / plugin / permission 控制明确走下一轮 runner 快照，不对活跃执行做不安全热替换。
- Dev Console Supervisor Lane 已能展示外部 supervisor 控制轨迹、observation / decision / nextWatch 摘要，以及 append / approval 的 `runtime-applied` 运行时投递结果。
- 外部 AI 的动作已能通过 run ledger 展示，尚未拆成独立 supervisor event stream。
- Team 真实执行主路由已从 CLI / HTTP profile 贯穿到内部 runner：`executionProfile.agentMode=team` 会进入 `TeamExecutionService`，`solo` 继续进入 `SoloExecutionService`。`teamProfileId` 支持 `system` / `current` / 空值使用当前系统 Team 矩阵，`builtin` / `builtin:openrouter` 使用内置 Team 矩阵和默认 Team 步数；也支持工作区 profile registry，命名 id 读取 `.velaros/self-iteration/team-profiles/<id>.json`，`file:<path>` 读取工作区内显式配置文件。所有覆盖都只作为本次运行快照，不写入全局设置。
- 插件 profile refs 已进入本次 runner 快照：`pluginConfigRefs` 支持 `builtin:self-iteration`、`builtin:browser`、`builtin:office`、`builtin:widget`，也支持 `.velaros/self-iteration/plugin-profiles/<id>.json` 和工作区内 `file:<path>`。解析结果只控制 prompt feature 暴露，不负责自动启动插件。仍未完成的是将账本版控制升级为运行中热控制。
