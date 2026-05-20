# 外部 AI Supervisor 控制平面

> 本文是 VelarOS 自我迭代主线的权威目标文档。
> 目标不是让内部 AI 自己无限循环，而是让 Codex、Cursor、Claude Code、VelarOS 外部 supervisor 或未来自研外部 agent，逐步代替人类开发者在 Dev Console 中完成调试、开发、测试、打断、追加、授权、复盘和下一轮修复。

## 终极目标

外部 AI 最终应能像人类开发者一样接管 VelarOS 内部 AI 产品迭代：

- 给内部 AI 下发真实开发 / debug / 验证任务。
- 实时观察内部 AI 的 run ledger、工具调用、质量证据、运行时错误、target chat、截图和日志。
- 在发现跑偏、卡住、权限阻塞、测试失败或上下文不足时，随时中断、停止 target、追加消息、补充上下文或发起 repair。
- 按任务设置内部 AI 的执行方式，例如 Solo / Team、模型、厂商、思考深度、maxSteps、maxRounds、质量策略、插件开关、测试范围和权限等级。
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
| `repair_task` | 基于失败归因发起修复任务 | 人复制 repair request 继续调试 | 已有基础版 |
| `abort_run` | 中止当前 run / target | 点击停止 / 打断 | 已有基础版 |
| `append_message` | 给内部 AI 追加消息或上下文 | 在 debug 聊天框发消息 | 已有账本版 |
| `provide_approval` | 对等待确认的操作给出批准 / 拒绝 | 页面确认卡片 | 已有账本版 |
| `set_execution_profile` | 切换 Solo / Team、模型、maxSteps、思考深度 | 聊天页 + 菜单设置 | 已有账本版，下一轮 repair 会消费最新值 |
| `set_permission_profile` | 设置本会话授权级别 | `+` 菜单权限 | 已有账本版，下一轮 repair 会消费最新值 |
| `set_plugin_profile` | 启停插件和上传 / 引用配置 | 插件面板 | 已有账本版，下一轮 repair 会消费最新值 |
| `run_quality` | 跑 focused / changed / full 质量门禁 | 人在终端跑验证 | 已有外部执行 + 账本版 |
| `promote_or_handoff` | 生成或执行 promotion handoff | 人审查合入 | 待补 |

工具实现原则：

- CLI、HTTP、MCP 风格工具只是同一控制面的不同 transport。
- 所有写操作必须写入 supervisor ledger event。
- 所有高风险动作必须走会话级权限策略；没有权限时返回 `needs-approval`，页面也显示同一张待处理卡片。
- 插件默认不自动启动；外部 AI 可以查询、建议、请求启用，但启用动作要落到会话配置和事件账本。

## Supervisor Loop

外部 AI supervisor 的标准循环：

1. `submit_task` 或接手已有 task。
2. `observe_task` 读取内部 AI 当前状态、事件、质量证据和页面可见摘要。
3. 分类判断：继续等待、追加上下文、中断、授权、切换 profile、发起 quality、repair 或停止。
4. 调用控制工具并写入 supervisor event。
5. Dev Console Supervisor Lane 显示动作和决策摘要。
6. 循环直到任务通过、阻塞需要人类、或达到预算上限。
7. 输出 supervisor evaluation：内部 AI 哪里表现好，哪里失败，应该改 prompt、tool、权限、测试、文档还是产品代码。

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

当前已落地 S1 的第一段：`SelfIterationTaskRequest` / `SelfIterationTaskRunnerDispatch` 已接入 `executionProfile`、`pluginProfile`、`permissionProfile` 和 `supervisorProfile`，CLI gateway、main-process gateway、fixtures、task template 和 MCP 风格 `task-tools` manifest 都复用同一份 profile 合同。`task-tools list --json` 会把 profile schema 内联到 submit task 入参里，避免外部 AI / IDE 读取到悬空 `$ref`。`repair_task` 会继承原任务的 profile，防止第二轮修复丢失模型、权限、插件或 supervisor 策略。

当前已落地 S1 的第二段：app-local headless runner 已使用 `executionProfile.providerId`、`modelId`、`thinkingDepth`、`maxSteps` 和 `timeoutMs` 覆盖默认执行配置；`permissionProfile.approvalMode` 已映射到内部 Agent 的会话级 `permissionApprovalMode`，所以低风险默认自动批准、完全访问自动批准高风险确认会在下一轮内部 runner 中生效；`pluginProfile.enabledPluginIds` / `disabledPluginIds` 已映射到已知 prompt feature 开关，决定下一轮内部 runner 是否暴露 Browser / Office / Widget 等插件工具。`supervisorProfile` 目前先写入 dispatch、latest-task 指针和 run ledger，下一步在 S2 里接到 supervisor event 控制接口。

### S2：打通 app-local 控制 API

- `POST /tasks/:taskId/append-message`
- `POST /tasks/:taskId/approval`
- `POST /tasks/:taskId/supervisor-turn`
- `POST /tasks/:taskId/execution-profile`
- `POST /tasks/:taskId/permission-profile`
- `POST /tasks/:taskId/plugin-profile`
- `POST /tasks/:taskId/quality`
- 所有接口写入 supervisor event，并能被 `observe_task` 读到。

当前已落地 S2 的第一段：`POST /tasks/:taskId/append-message` 已接入 app-local gateway，`bun run self-iteration:task-client -- append-message` 和 `velaros_self_iteration_append_message` tool 也已可用。该动作会把外部 supervisor 的补充消息写入对应 run ledger，返回 `velaros.selfIterationSupervisorControlResult`，并标记 `delivery=ledger-only`。这一步先解决“外部 AI 做了什么，页面和 observe_task 能看到”的账本闭环；实时注入正在运行的内部 AI 执行流仍在后续控制 API 中继续补齐。

当前已落地 S2 的第二段：`POST /tasks/:taskId/execution-profile`、`POST /tasks/:taskId/permission-profile` 和 `POST /tasks/:taskId/plugin-profile` 已接入 app-local gateway；`task-client` 对应提供 `set-execution-profile`、`set-permission-profile`、`set-plugin-profile`，`task-tools list --json` 也会暴露 `velaros_self_iteration_set_execution_profile`、`velaros_self_iteration_set_permission_profile`、`velaros_self_iteration_set_plugin_profile`。这些动作同样返回 `velaros.selfIterationSupervisorControlResult` 并写入 run ledger，当前语义是 `delivery=ledger-only`：外部 supervisor 的会话调参已可被页面和 `observe_task` 看到；`observe` / `repair` 会读取最新 profile 控制事件，并把它们覆盖进下一轮 repair request。真实运行中热更新、插件启停和权限执行仍在下一段打通。

当前已落地 S2 的第三段：`POST /tasks/:taskId/approval` 已接入 app-local gateway；`task-client` 对应提供 `provide-approval`，`task-tools list --json` 也会暴露 `velaros_self_iteration_provide_approval`。它可以记录 `approved` / `denied`、`low` / `high` risk、`approvalId`、目标和理由，并进入 `observe_task.supervisorControls`。当前仍是 `delivery=ledger-only`，先保证外部 AI 的授权动作对页面和后续 supervisor 循环可见；实时释放正在等待的工具调用属于下一段权限执行器集成。

当前已落地 S2 的第四段：`POST /tasks/:taskId/supervisor-turn` 已接入 app-local gateway；`task-client` 对应提供 `record-supervisor-turn`，`task-tools list --json` 也会暴露 `velaros_self_iteration_record_supervisor_turn`。它用于记录外部 AI 每一轮 observe -> decision -> act 的可审计摘要，字段包括 `observed`、`decision`、`actionSummary`、`reasonSummary`、`result` 和 `nextWatch`。这不是模型私有思维链，而是给页面、人类和下一轮外部 AI 复盘用的调试轨迹。

当前已落地 S2 的第五段：`POST /tasks/:taskId/quality` 已接入 app-local gateway；`task-client` 对应提供 `run-quality`，`task-tools list --json` 也会暴露 `velaros_self_iteration_run_quality`。这一步采用“外部执行、内部记账”：外部 supervisor 在源码工作区运行 `scripts/quality/run.mjs`，支持 `--suite`、`--changed` / `--all`、`--quality-policy`、`--base` 和 `--bail`，随后把质量 run id、suite、状态、摘要和报告产物写入 run ledger。它的 `delivery=external-executed`，让 Dev Console 和 `observe_task` 能看到外部 AI 何时跑了哪组模块化验证以及结果如何。

### S3：Dev Console Supervisor Lane

- 右侧小聊天框改造成外部 supervisor lane。
- 显示外部 AI 的观察摘要、决策、工具调用、等待条件和失败归因。
- 人类在页面上的打断、追加、授权也写入同构 supervisor event。
- 主区域继续显示内部 AI 执行状态。

当前已落地 S3 的第一段：Dev Console 顶部栏新增 `Supervisor Lane` 入口，右侧面板会从 workspace 级 self-iteration run ledger 中抽取 `record-supervisor-turn`、`abort-run`、`append-message`、`provide-approval`、`run-quality` 和三类 profile 控制事件，按时间线展示外部 AI 的观察、决定、动作摘要、停止请求、来源、投递方式、task/run、质量 run、授权结果、目标和配置摘要。它当前读取的是已写入账本的 supervisor control events，先完成“外部 AI 做了什么、为什么做、页面可见”的展示闭环；下一步再把页面人工动作和运行中热控制统一到同一条事件流。

### S4：外部 supervisor 自动循环

- `task-tools` 增加 `supervise_task` 或 `run_supervisor_loop`。
- 循环策略：observe -> classify -> act -> verify -> repair。
- 支持预算、退出条件、质量策略和失败归因。
- 输出 `ExternalSupervisorEvaluation`。

### S5：自我优化闭环

- 根据 supervisor evaluation 生成产品改进任务。
- 外部 AI 修复内部 AI 的 prompt、工具能力、权限策略、测试覆盖、Dev Console 展示或 agent runtime bug。
- 质量管线和文档同步作为每轮闭环出口。

## 当前缺口

- profile 合同已进入 task request / dispatch / manifest / repair 继承；execution / permission / plugin profile 已有 app-local 账本控制接口，且下一轮 repair 会消费最新 profile 控制事件；其中 execution profile、permission profile 和已知插件 prompt feature 已能影响下一轮 app-local runner，但还没有热更新正在运行的 internal AI runner。
- `task-tools` 目前已有基础 submit/status/watch/observe/repair/abort/health、append、approval、supervisor-turn、run-quality 和三类 profile 更新，且 abort 事件会进入 Supervisor Lane；仍缺少 promotion 控制。
- app-local HTTP gateway 已有 append-message、approval、supervisor-turn、quality 与三类 profile 控制接口，仍缺少 promotion 等细粒度控制接口。
- Dev Console Supervisor Lane 已能展示外部 supervisor 控制轨迹和 observation / decision / nextWatch 摘要，但这些事件仍是账本版，还没有接入实时热控制。
- 外部 AI 的动作已能通过 run ledger 展示，尚未拆成独立 supervisor event stream。
- Team 真实执行主路由已从 CLI / HTTP profile 贯穿到内部 runner：`executionProfile.agentMode=team` 会进入 `TeamExecutionService`，`solo` 继续进入 `SoloExecutionService`。`teamProfileId` 支持 `system` / `current` / 空值使用当前系统 Team 矩阵，`builtin` / `builtin:openrouter` 使用内置 Team 矩阵和默认 Team 步数；也支持工作区 profile registry，命名 id 读取 `.velaros/self-iteration/team-profiles/<id>.json`，`file:<path>` 读取工作区内显式配置文件。所有覆盖都只作为本次运行快照，不写入全局设置。
- 插件 profile refs 已进入本次 runner 快照：`pluginConfigRefs` 支持 `builtin:self-iteration`、`builtin:browser`、`builtin:office`、`builtin:widget`，也支持 `.velaros/self-iteration/plugin-profiles/<id>.json` 和工作区内 `file:<path>`。解析结果只控制 prompt feature 暴露，不负责自动启动插件。仍未完成的是 supervisor loop 预算热控制和 promotion 控制。
