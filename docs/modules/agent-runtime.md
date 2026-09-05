# Agent Runtime

## 模块范围

> 包位置提醒：`@velaros-ai/agent` 住 **VelarOS-Platform 单仓**（`../VelarOS-Platform/packages/agent`）；
> 下文 `packages/agent/**` 路径指该仓内结构，本仓 `packages/` 下不含其源码。

- Main 宿主装配：`src/main/agent/**`
- Platform 包：`packages/agent/src/**`
- 上游：`src/main/execution/**`、`src/main/chat/**`
- 下游：`packages/model`、`src/main/tools`、各 domain/runtime facade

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

- `src/main/execution/Runtime.ts`：Desktop 宿主装配入口，通过 Platform `createAgentExecutionStack` 配置共享执行栈，再由 `createRunner` 连接宿主端口；`src/main/agent/AgentRunner.ts` 只提供宿主泛型类型。
- `packages/agent/src/agent/runner/AgentExecutionStack.ts`：包内默认装配工厂，配对 ModelRuntime、TurnRunner、RunContext、SoloLoop 及按需启用的 QueryLoop；工具面、治理登记处、提示词策略和执行限制由同一份配置连接。
- `src/main/chat/SessionExecutionPort.ts`：会话控制面；`SessionExecutionResolver` 只按 folder execution binding 选择 Agent 或原生引擎，统一准入/完成回执、运行状态、交互和取消，各运行时继续拥有队列与恢复状态。
- `src/main/agent/context/ToolContext.ts`：构建工具可见的 main facade。
- `packages/agent/src/agent/run-context/RunContext.ts`：准备 system prompt、turn context 和 coding signals。
- `@velaros-ai/agent` 的 `ModelRuntime`：由默认执行栈工厂创建；Desktop 向工厂注入 `ModelRuntimeComposition.agentModelRuntime`。
- `src/main/agent/CodingSessionTracker.ts`：给包内 tracker 注入 main 工具分类和 workspace path 规则。
- `packages/agent/src/agent/RoleRegistry.ts`：内置角色、工具白名单和 role prompt（角色引擎已入包）；main 侧 role 桥接在 `src/main/agent/AgentRoleEngine.ts`。
- `packages/agent/src/agent/SoloLoop.ts`：solo stream loop。
- `packages/agent/src/agent/SoloRunPlanPreparer.ts`：把 `AgentRunPlan` 应用到 solo turn，集中处理工具暴露、bootstrap state 和 before-model reminders。
- `packages/agent/src/agent/control-plane/**`：`AgentRunPlan`、intent/context/capability/recovery/prompt/verification planner 和 backend-only ledger。
- `packages/agent/src/agent/QueryLoop.ts`：子 agent query loop。
- `packages/agent/src/agent/TurnRunner.ts`、`StreamTurn.ts`、`QueryTurn.ts`：turn 执行。
- `packages/agent/src/tools/Executor.ts`、`ExecutionPolicy.ts`：工具队列与执行策略。
- `packages/agent/src/prompts/**`、`reminders/**`、`agent/history/**`、`agent/context/**`：prompt、提醒、history、上下文治理。

## 主流程

`Chat_Send` 在本条 `accepted` 后返回，两类引擎含义一致。`completed` 只属于本条输入的执行收尾，业务成功/失败由原执行流投影；Hook 用真实完成回执开始去重保留期。Platform `ChatKernelSessionBridge.submit` 分开提供两个 Promise，兼容 `send` 仍只等准入；wake 合并与 steer 不合并排队输入的完成回执，排队取消或准备失败必须结清本条回执。

```text
ExecutionService / SubAgentDispatcher
  -> AgentRunner.streamSoloWorker() 或 AgentRunner.query()
  -> RunContext
  -> ToolContextBuilder.buildToolContext()
  -> SoloStreamLoop / QueryLoop                       packages/agent
  -> SoloRunPlanPreparer / AgentRunPlan control-plane packages/agent
  -> TurnRunner / StreamTurn / QueryTurn              packages/agent
  -> ToolExecutor.enqueue()                           packages/agent
  -> ToolExecutionPolicy.prepareExecution()           packages/agent
  -> VelaTool.execute()
  -> history / events / reminders / verification
```

## 提交与持久化边界

执行的 completed 与存储的 committed 分属不同 owner。`StorageCommitReceipt` 由存储层返回；聊天 StateStore 提交成功后，ChatService 才确认同份快照的实际应用 checkpoint。定时任务 runner 带回本轮 transcript 提交回执，Service 在运行记录保存成功后确认恢复日志；建议任务的 `finishRun` 在同一 SQLite 事务内提交正文与终态，再确认本轮回执。日志确认结束后释放任务运行互斥。

## ReAct 链路关键约束

下面这些约束是 SoloLoop / QueryLoop 当前共同遵守的契约，新增 turn 行为或修改 loop 控制流前必须先核对。

### Reminder 调度统一入口

- 唯一入口：`tickLoopReminders({ mode, phase, toolContext })`，在 `packages/agent/src/coding/AutoVerification.ts`。
- 路由矩阵（行为层面与历史散落写法一致）：

  | mode      | phase      | 注入                                               |
  | --------- | ---------- | -------------------------------------------------- |
  | solo      | after-tool | 无；收尾 gate 只消费宿主注入的失败提醒，不代跑验证 |
  | solo      | finishing  | 宿主注入的 finishing reminder                      |
  | sub-agent | after-tool | 宿主注入的 urgent post-tool reminder               |
  | sub-agent | finishing  | 宿主注入的 finishing reminder                      |

- 新增 reminder 类别：在 `reminders/types.ts` 加 trigger、由宿主经 `agent/runner/host-ports.ts` 的 `reminderProducers` 注册 producer，再到 `tickLoopReminders` 把 phase 映射到 trigger，loop 体不需要碰。

### 终止、输入与目标收尾

- 执行限制由 Platform `ExecutionLimits.ts` 定义，Desktop 通过 `EnvSchema.ts` 注入覆盖值。默认普通执行墙钟 24 小时、目标执行 7 天、子 Agent 软收尾 4 小时、模型流空闲判死 5 分钟；主/子 Agent 的轮次上限默认均为 `null`。有限轮次配置由 `LoopWindDownGuard` 负责软收尾。
- 用户停止主执行后，取消沿父信号传播到子 Agent、工具准备与实际执行。工具前置钩子的等待包含在取消作用域内，审批完成后、工具副作用发生前再次检查取消。
- 用户运行中追加的原文立即进入主控队列并触发抢占；子 Agent relay 规划异步进行，结果返回后核对授权、当前 execution 所有权与终态。
- `ExecutionGuidanceQueue.port()` 在执行启动时创建输入通道；已清理通道不会被迟到消息或旧端口回调重新创建。
- `SoloFinishingGate` 先完成所有可能继续运行的检查，再原子消费末次输入或封口。目标检查期间到达的用户输入优先消费；可完成目标在封口后提交，提交失败按执行错误收束。
- 目标存入 active-context 的 session requirement artifact。`goal:update` 支持 `active / paused / complete / blocked / cancelled`；活动目标含失败步骤时继续推进并保持输入通道开放。
- `plan:update` 支持 `active / paused / completed / archived`，`plan:get` 读取持久化生命周期。

### 连接重试策略

实现位置：`packages/agent/src/agent/retry.ts`。

- 指数退避 + ±jitter：`base × 2^(attempt-1)` capped by max，再叠加 `±jitter`。
- 默认参数：`base=3s`、`max=30s`、`jitter=±750ms`、`MaxConnectionRetryAttempts=5`。
- 各次延迟近似：`3s / 6s / 12s / 24s / 30s`（cap）+ ±750ms。
- 哪些算 transient（可重试）：网络层错误（`UND_ERR_SOCKET`、`ETIMEDOUT`、`AI_RetryError` 解包后的 socket cause）、HTTP `5xx / 408 / 425`。
- 哪些算 terminal（不可重试）：`401 / 403 / 404 / 429`、context_length_exceeded、insufficient_quota、billing 类、content_policy_violation、明确的 invalid_api_key 等。

### 流取消纪律

- `StreamTurn` / `QueryTurn` 在 `connectionRetryHelper.runWithConnectionRetry` 返回后必须 **再检查一次** `abortSignal.aborted`。
- 中止时直接返回 `{ hasToolUse: false }`（QueryTurn 还要补 `text: ''`），**不写 `appendAssistantMessage` / `appendToolResultsToHistory` / `emitAssistantRaw`**。这条规则用来防止历史拖出半截 assistant content。
- `streamText.onError` 必须 warn-log（`AppError.from(error).message`），不能再静默 swallow，否则 provider 端错误吞噬后排查无锚点。
- **Loop 收尾路径必须 re-check abort**：`SoloLoop` 在 finishing gate 之后、`return { status: 'completed' }` 之前要再判一次 `abortController.signal.aborted`，`QueryLoop` 在 `return result.text` 之前要再判一次 `parentCtx.abortSignal.aborted`。Loop 头部的 abort 检查只覆盖"下一轮还没开始"的窗口；turn 内部走完最后一个工具调用之后的 reminder 消费仍可能让 abort 在"当前轮即将完成"时触发。少了这道检查，UI 会把取消显示成 'completed'，session 状态也会写错。

### 工具执行不变量

实现位置：Platform `tools/Executor.ts`、`tools/ExecutionPolicy.ts` 与 `kernel/tool-loop-guard.ts`。

- 工具按接收顺序调度；并发安全的相邻工具可并行，写操作按序独占执行。每个接受的 tool-call 都必须形成 tool-result，收集完成后检查配对完整性。
- 前置钩子、策略门与审批共同使用工具取消作用域；取消发生在任何异步准备期间，都不得继续启动副作用。
- 结果物化、存储或发布失败时保留可配对的内存结果并记录 `TOOL_RESULT_FINALIZATION_FAILED`，取消同轮后续工具。历史先写入工具结果，再上抛终止错误；诊断明确提示操作可能已生效，恢复前检查实际状态。
- Executor 按轮创建，`KernelToolLoopGuard` 按完整 solo/query 执行创建并透传，重试也复用。连续同参写成功两次后拦截重复；成功读取或不同写操作开启新的状态序列。连续失败批次跨轮累计，重复收集同一批结果不会重复计数。
- 工具曝光与执行策略使用同一轮的能力快照，执行前检查注册身份，保持模型看到的 schema 与实际执行契约一致。

### 上下文编译与压缩

详见 [context-governance-v2-design.md](../context-governance-v2-design.md) 与 [tool-result-compaction.md](../tool-result-compaction.md)。

- `TurnRunner` 把历史交给 `ProviderRequestCompiler`，通过宿主共享的 `ContextGovernanceSessionRegistry` 编译模型请求；loop 不直接改写历史来压缩上下文。
- 驻留账本按会话/子 Agent 独立治理键维护。历史重建与新增 `context:distill` 请求通过稳定调用身份区分。
- 工具原文由 payload store 保留，模型侧使用可召回引用；存储失败属于显式执行错误。

### Solo coding signals 节奏刷新

- `SoloLoop` 内部按 `CodingSignalsRefreshIntervalTurns` 节奏调用 `refreshCodingSignals` 回调（由 `AgentRunner` 注入 `codingContextCoordinator.collectSignals`）。
- 长会话中项目 / 记忆 / 召回信号会随 history 演进；一次性快照会让后期 turn 的提示陈旧。
- 刷新失败仅 warn，保留上一份 signals 继续工作，不会中断 loop。
- QueryLoop 子 Agent 通常短命，暂不做 incremental refresh。

### 验证提醒与命令执行边界

实现位置：`packages/agent/src/coding/AutoVerification.ts`。

- `runAutomaticVerification` 是历史名称，当前只消费宿主注入的收尾提醒，绝不准备或执行验证计划。
- Desktop 默认不注入验证 reminder producer；模型需要验证时，显式调用 Project 空间的 `project:run` 或 System 空间的 `system:run`。
- 显式命令与当前执行共享 `ToolContext.abortSignal`；底层 foreground runner 在中止后先终止进程，必要时再强制结束。
- 不得重新建立 `WorkspaceVerificationService`、`ws_validate` 或自动代跑验证的旁路。

### Sub-agent 与父 session 共享 codingSession（不变量）

- `LoopRuntime.createSubAgentContext` 以浅拷贝方式让 sub-agent 复用父 ToolContext，**`codingSession` / reminder scheduler 是同一个实例**。
- 这意味着：父 loop 已经消费过的 reminder 在同一 `editVersion` 内不会再被 sub-agent 触发；reminder scheduler 的 issued scope 也是父子共享。
- 这是当前的契约（一次编辑只提醒一次），不是 bug。如果后续要让 sub-agent 看到独立的 reminder 状态，需要在 `createSubAgentContext` 给它单独 fork tracker / scheduler，并明确文档边界。

### Sub-agent dispatch

- 主 Agent 通过 `agent:dispatch` 工具调用 `SubAgentDispatcher`；子 Agent 走 `AgentRunner.query()` → `QueryLoop`。
- 模型路由复用 `TeamModelRouter`；类型映射见 `SubAgentTypeRouting`。
- 子 Agent 失败时返回错误摘要给主 Agent，不中断整次 execution。

## 扩展点

- 新增角色：改 `packages/agent/src/agent/RoleRegistry.ts` 和 skill provider。
- 新增 prompt 段：改 `packages/agent/src/prompts/**`。
- 新增 runtime prompt facts：改 `packages/agent/src/agent/PromptState.ts`。
- 新增工具能力：走 `ToolRegistry`、`ToolCollections` 和对应 tool package。
- 新增工具上下文能力：改 `src/main/agent/context/*Tools.ts` 或 `ToolContext.ts`。
- 新增动态提醒：改 `packages/agent/src/reminders/**` 加 producer，loop 入口不需要再改。
- 调整 reminder 触发矩阵：改 `tickLoopReminders` 内部 phase → trigger 映射，loop 体保持单点调用。
- 新增或收紧 solo coding 阶段编排：以 Platform `packages/agent/src/agent/**`、`src/tools/**` 和当前执行契约为权威，不再恢复旧阶段化 orchestrator。
- 调整重试策略：改 `retry.ts` 中 `ConnectionRetryBaseDelayMs / MaxDelayMs / JitterMs / MaxConnectionRetryAttempts`。

## 验证锚点

- `bun run scripts:run check:architecture`
- `bun run typecheck`

## 常见风险

- Desktop 的 `execution/Runtime.ts` 负责宿主装配；通用 `AgentRunner`、loop 与工具执行机制由 Platform 持有。
- `ToolContext` 外部形状会影响所有工具，改动要跑 tools/team/agent 相关测试。
- prompt、role、tool visibility 相互影响，新增工具要同步角色白名单和分类映射。
- 改 reminder 控制流时不要回退到 loop 体里 `if (hasToolUse) buildXxx() else buildYyy()` 的散落写法；统一走 `tickLoopReminders` 是契约。
- 如果验证结果和实际运行表现不一致，注意确认 `@velaros-ai/*` 解析到的是本仓 `node_modules` 里的 Platform 产物（根 `tsconfig.json` 只把 `@velaros-ai/core` 钉成单实例），必要时重建 Platform dist，并同时跑 `bun run typecheck` 与 `bun run scripts:run check:architecture`。
- 给任何"会跑用户命令"的 helper 加 abort 时，必须把 `AbortSignal` 传到底层 command runner；只在 helper 入口检查会重新引入“取消后当前命令继续烧”的问题。
- 修改 `ToolRegistry` 注册/卸载链路时必须配套清 `schemaSerializedCharsCache`；override 后再 restore 旧工具的路径不会走 `register()`，跳过 cache delete 会让 schema 字节估算固化在被 override 工具的体积上。

## 当前安装来源

Desktop 通过 GitHub Packages 消费 `@velaros-ai/agent@0.6.9`，版本要求和发布包完整性由 `package.json`、`bun.lock` 共同记录。执行工厂、提交回执、取消、工具结果收尾与上下文治理均由该公共包提供；Desktop 在宿主层接入模型、工具可见性、存储和产品策略。

版本升级需同时检查安装包的公共入口、执行回归与消费者类型/构建。Platform 的发布和跨仓升级流程见 [本轮架构交付记录](../architecture-review-2026-09-05.md)。
