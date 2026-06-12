# Agent Runtime

## 模块范围

- Main 宿主装配：`src/main/agent/**`
- 可独立包：`packages/agent-runtime/src/**`
- 上游：`src/main/execution/**`、`src/main/chat/**`
- 下游：`packages/model-runtime`、`src/main/tools`、各 domain/runtime facade
- 相关测试：`src/test/main/agent/**`、`src/test/services/team/**`

## 职责

- 执行 solo/query loop、stream turn、tool turn、history 写回和 compaction。
- 构建 prompt/runtime state/reminder/coding memory context。
- 构建 `AgentRunPlan` control-plane，统一记录工具暴露、ContextOS 预算、prompt reminder、recovery 和验证策略。
- 执行工具队列、工具策略和 orchestrator policy。
- 管理角色路由、skills、coding session 状态和自动验证。
- 在 main 层把 workspace/system/browser/execution/memory/knowledge 能力装进 `ToolContext`。

## 不负责

- 不注册 IPC。
- 不直接实现 Electron browser session、文件系统、数据库或模型 provider。
- 不绕过 `ToolRegistry` 直接调用工具集合。

## 入口文件

- `src/main/agent/AgentRunner.ts`：main 侧 agent 执行入口和宿主上下文装配。
- `src/main/agent/context/ToolContext.ts`：构建工具可见的 main facade。
- `src/main/agent/context/RunContext.ts`：准备 system prompt、turn context 和 coding signals。
- `src/main/agent/ModelRuntime.ts`：组合 model-runtime 与 agent-runtime event helper 的 main bridge。
- `src/main/agent/CodingSessionTracker.ts`：给包内 tracker 注入 main 工具分类和 workspace path 规则。
- `src/main/agent/RoleRegistry.ts`：内置角色、工具白名单和 role prompt。
- `packages/agent-runtime/src/agent/SoloLoop.ts`：solo stream loop。
- `packages/agent-runtime/src/agent/SoloRunPlanPreparer.ts`：把 `AgentRunPlan` 应用到 solo turn，集中处理工具暴露、bootstrap state 和 before-model reminders。
- `packages/agent-runtime/src/agent/control-plane/**`：`AgentRunPlan`、intent/context/capability/recovery/prompt/verification planner 和 backend-only ledger。
- `packages/agent-runtime/src/agent/QueryLoop.ts`：子 agent query loop。
- `packages/agent-runtime/src/agent/TurnRunner.ts`、`StreamTurn.ts`、`QueryTurn.ts`：turn 执行。
- `packages/agent-runtime/src/tools/Executor.ts`、`ExecutionPolicy.ts`：工具队列与执行策略。
- `packages/agent-runtime/src/prompts/**`、`reminders/**`、`agent/history/**`、`agent/memory/**`：prompt、提醒、history、coding memory。

## 主流程

```text
ExecutionService / SubAgentDispatcher
  -> AgentRunner.streamSoloWorker() 或 AgentRunner.query()
  -> RunContext
  -> ToolContextBuilder.buildToolContext()
  -> SoloStreamLoop / QueryLoop                       packages/agent-runtime
  -> SoloRunPlanPreparer / AgentRunPlan control-plane packages/agent-runtime
  -> TurnRunner / StreamTurn / QueryTurn              packages/agent-runtime
  -> ToolExecutor.enqueue()                           packages/agent-runtime
  -> ToolExecutionPolicy.prepareExecution()           packages/agent-runtime
  -> VelaTool.execute()
  -> history / events / reminders / verification
```

## ReAct 链路关键约束

下面这些约束是 SoloLoop / QueryLoop 当前共同遵守的契约，新增 turn 行为或修改 loop 控制流前必须先核对。

### Reminder 调度统一入口

- 唯一入口：`tickLoopReminders({ mode, phase, toolContext, autoVerificationMode })`，在 `packages/agent-runtime/src/coding/AutoVerification.ts`。
- 路由矩阵（行为层面与历史散落写法一致）：

  | mode      | phase        | 注入                                                |
  |-----------|--------------|----------------------------------------------------|
  | solo      | after-tool   | 无（solo 由 `runAutomaticVerification` gate 处理）  |
  | solo      | finishing    | finishing reminder（postEdit / verification-remind） |
  | sub-agent | after-tool   | urgent post-tool reminder（仅验证失败通知）          |
  | sub-agent | finishing    | finishing reminder（postEdit / verification-remind） |

- **`autoVerificationMode` 必填**：传 `args.systemConfig.autoVerificationMode`。缺省会让 'remind' 模式下专属的 `verification-remind-mode` producer 永远命不中，提醒静默退化为通用 postEdit。
- 新增 reminder 类别：在 `reminders/producers.ts` 加 trigger 后，再到 `tickLoopReminders` 把 phase 映射到 trigger，loop 体不需要碰。

### 终止与兜底（删除了可调 maxSteps，保留隐藏步数熔断 + 墙钟）

- **删除的是「可调 maxSteps」**：不再把步数预算暴露给用户/模型当配置或 prompt 信号——对齐主流（Cursor / Codex / Claude Code）。但仍保留一层**隐藏步数熔断**作纯内部安全兜底。
- **两道兜底互补**：墙钟兜「慢挂」（某一步卡很久），隐藏步数兜「快转」（大量便宜轮次飞速烧 token，墙钟还没到就已失控）。
- **隐藏步数熔断（软收尾，不暴露）**：到软上限（`硬上限 - AgentTurnCapWindDownMargin`）时循环注入一条收尾提醒让模型停手；之后最多再放行 `AgentTurnCapWindDownMargin`（2）轮工具调用即强制收尾。硬上限：`SoloLoopMaxTurnsHardCap`（solo 150）、`SubAgentMaxTurnsHardCap`（子 Agent 80）。solo 直接结束本次执行（返回 `completed`，模型收尾轮文本已推流），子 Agent 带当前进展返回父 Agent。
- finishing reminder 仍有循环护栏：收尾轮注入提醒最多 `MaxFinishingReminderRounds`（2）轮，超过即强制收尾，避免 reminder 生产者出现循环时无限轮询。
- 子 Agent **运行软上限（时间或步数，先到先触发，均不硬杀）**：`SubAgentDispatcher` 给每个子 Agent 算一个 `softDeadlineAt = now + DefaultSubAgentSoftDeadlineMs`（5 分钟）透传进 `QueryLoop`；同时步数到 `SubAgentMaxTurnsHardCap - AgentTurnCapWindDownMargin` 也触发同一收尾。触发后注入收尾提醒（要求模型立即停止调工具、汇报进展/卡点/下一步并结束），子 Agent 带着**当前进展**正常返回父 Agent，由父 Agent 决定续派或接手——中断权在父线程，不在 dispatcher。若模型无视提醒继续调工具，最多再放行 `AgentTurnCapWindDownMargin`（2）轮即强制收尾返回。
- **目标模式生命周期**：目标模式不再只是 prompt 文案或墙钟放宽。模型必须通过 `get_goal` / `create_goal` / `update_goal` 维护当前 session 的活动目标；目标存入 active-context 的 session requirement artifact（`metadata.goal=true`），因此能随 active context 注入与历史压缩保留。`update_goal({status:"complete"})` 成功或阻塞审计达标后的 `update_goal({status:"blocked"})` 成功后，Solo 收尾门才允许本次执行进入 completed。若目标缺失或仍是 active，`SoloFinishingGate` 注入内部 follow-up 并继续下一轮。
- **最终硬熔断**是整次执行墙钟：普通执行使用 `DefaultExecutionWallClockDeadlineMs`（20 分钟），目标模式使用 `GoalExecutionWallClockDeadlineMs`（60 分钟），超时 abort 整条链路，含所有子 Agent。目标模式会启用上述目标生命周期门，并放宽墙钟，但不关闭隐藏步数熔断、子 Agent 软期限或子 Agent 轮次上限。
- **人类只控制父线程**：用户点停止 → 父 `abortSignal` 触发 → 沿 `parentCtx.abortSignal` 级联结束所有在跑的子 Agent。子 Agent 不再被 dispatcher 单独定时强杀。
- 相关常量（`DefaultSubAgentSoftDeadlineMs` / `DefaultExecutionWallClockDeadlineMs` / `GoalExecutionWallClockDeadlineMs` / `SoloLoopMaxTurnsHardCap` / `SubAgentMaxTurnsHardCap` / `AgentTurnCapWindDownMargin`）定义在 `@velaros/core/constants/subAgent`。

### 连接重试策略

实现位置：`packages/agent-runtime/src/agent/retry.ts`。

- 指数退避 + ±jitter：`base × 2^(attempt-1)` capped by max，再叠加 `±jitter`。
- 默认参数：`base=3s`、`max=30s`、`jitter=±750ms`、`MaxConnectionRetryAttempts=5`。
- 各次延迟近似：`3s / 6s / 12s / 24s / 30s`（cap）+ ±750ms。
- 哪些算 transient（可重试）：网络层错误（`UND_ERR_SOCKET`、`ETIMEDOUT`、`AI_RetryError` 解包后的 socket cause）、HTTP `5xx / 408 / 425`。
- 哪些算 terminal（不可重试）：`401 / 403 / 404 / 429`、context_length_exceeded、insufficient_quota、billing 类、content_policy_violation、明确的 invalid_api_key 等。

### 流取消纪律

- `StreamTurn` / `QueryTurn` 在 `connectionRetryHelper.runWithConnectionRetry` 返回后必须 **再检查一次** `abortSignal.aborted`。
- 中止时直接返回 `{ hasToolUse: false }`（QueryTurn 还要补 `text: ''`），**不写 `appendAssistantMessage` / `appendToolResultsToHistory` / `emitAssistantRaw`**。这条规则用来防止历史拖出半截 assistant content。
- `streamText.onError` 必须 warn-log（`AppError.from(error).message`），不能再静默 swallow，否则 provider 端错误吞噬后排查无锚点。
- **Loop 收尾路径必须 re-check abort**：`SoloLoop` 在 verification gate 之后、`return { status: 'completed' }` 之前要再判一次 `abortController.signal.aborted`，`QueryLoop` 在 `return result.text` 之前要再判一次 `parentCtx.abortSignal.aborted`。Loop 头部的 abort 检查只覆盖"下一轮还没开始"的窗口；turn 内部走完最后一个工具调用之后的所有异步操作（`tickLoopReminders`、`runAutomaticVerification`、reminder push）都可能让 abort 在"当前轮即将完成"时触发。少了这道检查，UI 会把取消显示成 'completed'，session 状态也会写错。

### 工具执行不变量

实现位置：`packages/agent-runtime/src/tools/Executor.ts`。

- **Tool-call / tool-result 配对不变量**：`collectAll` 进入 `while (this.hasPending)` 但 `promises.isEmpty` 时立即 `throw new AppError('TOOL_INVARIANT', ...)`，绝不静默 break；否则历史会留下没有 tool-result 的 tool-call，触发 provider 端 validation 错误。
- **两阶段调度**：`drainQueue` 先派发 `isConcurrencySafe === true` 的工具一批并发执行，再串行派发非 safe 工具。前者类似 read 操作可叠加，后者覆盖写改类副作用。
- **`ToolExecutionPolicy` 单实例化**：每轮 `new ToolExecutor(toolContext, events, this.executionPolicy)`，policy 在 loop 构造时初始化一次共享，避免无状态策略对象每轮重建。

### History sanitize / compaction 契约

详细规则见 [../tool-result-compaction.md](../tool-result-compaction.md) 与 [../context-compaction.md](../context-compaction.md)。要点：

- `LoopHistory.prepareHistory` 用 `sanitizeHistory({ skipPerMessageBudget: true })`，把 per-message budget sanitize 推到 `sanitizeHistoryForProvider` 单一调用点，避免双次截断。
- `LoopHistory.buildContextUsageOptions` 优先用 `toolRegistry.estimateToolsSerializedChars(toolContext, allowedTools)` 精确测量 schema 体积；缺省回退到 `tools.length × 800` 启发式。
- `compactHistory` 当前 `minRecentTurnsToKeep = 2`（之前是 1），保留更多围绕 tool output 的上下文，避免压扁后丢失下一步决策依据。
- `sanitizeModelHistory` 触发 aggregate tool-result 截断时通过 `logRuntime.tag('HistorySanitize')` warn，附 `truncatedCount` / `bytesSaved` / `budgetCharsCap` / `protectedRecentCount`，便于排查"窗口里到底丢了什么"。

### Solo coding signals 节奏刷新

- `SoloLoop` 内部按 `CodingSignalsRefreshIntervalTurns` 节奏调用 `refreshCodingSignals` 回调（由 `AgentRunner` 注入 `codingContextCoordinator.collectSignals`）。
- 长会话中项目 / 记忆 / 召回信号会随 history 演进；一次性快照会让后期 turn 的提示陈旧。
- 刷新失败仅 warn，保留上一份 signals 继续工作，不会中断 loop。
- QueryLoop 子 Agent 通常短命，暂不做 incremental refresh。

### Auto-verification gate 与 abort 协作

实现位置：`packages/agent-runtime/src/coding/AutoVerification.ts`、`src/main/workspace/domain/Verification.ts`。

- `runAutomaticVerification` 在入口先检查 `args.toolContext.abortSignal?.aborted`：用户在 turn 收尾后立刻取消时，gate 不再发起 verification plan，也不写 followupMessage。
- `WorkspaceVerificationService.runVerificationPlan(options, abortSignal)` 会在每条命令之间 re-check abort：取消后剩余命令被跳过、`stoppedEarly = true`。
- 同一个 signal 会继续传到底层 command runner；`CommandProcessRunner.runForeground` 在 abort 后先对 foreground process 发 `SIGTERM`，进程仍未退出时再用 `SIGKILL` 兜底。
- 这条链路把 abort 从 `ToolContext.abortSignal` → `AutoVerification` → `WorkspaceTools` → `WorkspaceDomainService` → `WorkspaceVerificationService` → `CommandProcessRunner.runForeground` 串起来。新增任何"会跑用户命令"的 gate 都要照样接 signal。

### Sub-agent 与父 session 共享 codingSession（不变量）

- `LoopRuntime.createSubAgentContext` 以浅拷贝方式让 sub-agent 复用父 ToolContext，**`codingSession` / reminder scheduler 是同一个实例**。
- 这意味着：父 loop 已经消费过的 reminder（如 `verification-remind-mode`）在同一 `editVersion` 内不会再被 sub-agent 触发；`verificationReminderIssuedForCurrentEdits` 也是父子共享。
- 这是当前的契约（一次编辑只提醒一次），不是 bug。如果后续要让 sub-agent 看到独立的 reminder 状态，需要在 `createSubAgentContext` 给它单独 fork tracker / scheduler，并明确文档边界。

### Sub-agent dispatch

- 主 Agent 通过 `dispatch_agent` 工具调用 `SubAgentDispatcher`；子 Agent 走 `AgentRunner.query()` → `QueryLoop`。
- 模型路由复用 `TeamModelRouter`；类型映射见 `SubAgentTypeRouting`。
- 子 Agent 失败时返回错误摘要给主 Agent，不中断整次 execution。

## 扩展点

- 新增角色：改 `src/main/agent/RoleRegistry.ts` 和 skill provider。
- 新增 prompt 段：改 `packages/agent-runtime/src/prompts/**`。
- 新增 runtime prompt facts：改 `packages/agent-runtime/src/agent/PromptState.ts`。
- 新增工具能力：走 `ToolRegistry`、`ToolCollections` 和对应 tool package。
- 新增工具上下文能力：改 `src/main/agent/context/*Tools.ts` 或 `ToolContext.ts`。
- 新增动态提醒：改 `packages/agent-runtime/src/reminders/**` 加 producer，loop 入口不需要再改。
- 调整 reminder 触发矩阵：改 `tickLoopReminders` 内部 phase → trigger 映射，loop 体保持单点调用。
- 新增或收紧 solo coding 阶段编排：先读 [../solo-coding-workflow-orchestrator-v3.md](../solo-coding-workflow-orchestrator-v3.md)，再改 `packages/agent-runtime/src/tools/**` 和 loop/turn 入口。
- 调整重试策略：改 `retry.ts` 中 `ConnectionRetryBaseDelayMs / MaxDelayMs / JitterMs / MaxConnectionRetryAttempts`，并同步 `AgentTurnHelper.test.ts` 范围断言。

## 测试锚点

- `src/test/main/agent/ToolExecutor.test.ts`
- `src/test/main/agent/control-plane/**`：`AgentRunPlan` 组成、ledger、intent/context/capability/recovery/prompt/verification planner。
- `src/test/main/agent/SoloRunPlanPreparer.test.ts`：plan side effect application。
- `src/test/main/agent/utils/AgentContextHelper.test.ts`（历史测试名，目标实现为 `ToolContextBuilder`）
- `src/test/main/agent/utils/AgentHistoryHelper.test.ts`：history sanitize / compaction，含 `keptRecentTurns` 断言。
- `src/test/main/agent/utils/AgentTurnHelper.test.ts`：连接重试、stream onError、retry 退避范围断言。
- `src/test/main/agent/utils/AutoVerificationHelper.test.ts`：remind / block / urgent 分支 + auto-verify gate；含 `abortSignal aborted → short-circuit` 用例。
- `src/test/main/agent/reminders/RuntimeReminderScheduler.test.ts`：reminder 路由矩阵与 per-edit-version dedup。
- `src/test/services/team/**`

## 常见风险

- main 的 `AgentRunner` 只做宿主装配，不要把通用 loop 再搬回 main。
- `ToolContext` 外部形状会影响所有工具，改动要跑 tools/team/agent 相关测试。
- prompt、role、tool visibility 相互影响，新增工具要同步角色白名单和分类映射。
- 改 reminder 控制流时不要回退到 loop 体里 `if (hasToolUse) buildXxx() else buildYyy()` 的散落写法；统一走 `tickLoopReminders` 是契约。
- 调连接重试参数后必须同步 `AgentTurnHelper.test.ts` 的范围断言；指数退避+jitter 下硬期定值会随机假阳。
- 如果改动只通过 `bun test` 验证但没经过 `electron-vite dev` 实际启动，注意确认根 `tsconfig.json` 的 path alias 把 `@velaros/agent-runtime` 等指向 `packages/*/src/index.ts`——否则 bun 会回退到 stale `dist/`，测试看到的不是当前源码。详见 [testing.md](./testing.md)。
- 给 `runVerificationPlan` / 任何"会跑用户命令"的 helper 加 abort 时，必须把 `AbortSignal` 传到底层 command runner；只在 helper 入口或命令间检查会重新引入“取消后当前命令继续烧”的问题。
- 修改 `ToolRegistry` 注册/卸载链路时必须配套清 `schemaSerializedCharsCache`；override 后再 restore 旧工具的路径不会走 `register()`，跳过 cache delete 会让 schema 字节估算固化在被 override 工具的体积上。
