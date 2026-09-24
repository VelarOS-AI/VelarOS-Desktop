# Agent Runtime

本文说明 `legacy/execution/Runtime.ts` 装配的宿主任务执行栈，当前主聊天链路见 [Platform 接入](../architecture/platform-core-integration.md)。

## 模块范围

> 包位置提醒：`@velaros-ai/agent` 住 **VelarOS-Platform 单仓**（`../VelarOS-Platform/packages/agent`）；
> 下文 `packages/agent/**` 路径指该仓内结构，本仓 `packages/` 下不含其源码。

- Main 宿主装配：`src/main/agent/**`
- Platform 包：`packages/agent/src/**`
- 上游：`src/main/platform/application/runtime/**`、`src/main/platform/application/services/ChatService.ts`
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

- `src/main/legacy/execution/Runtime.ts`：Desktop 宿主装配入口，通过 Platform `createAgentExecutionStack` 配置共享执行栈，再由 `createRunner` 连接宿主端口；宿主执行配置类型统一由 `src/main/agent/DesktopAgentConfig.ts` 提供。
- `packages/agent/src/agent/runner/AgentExecutionStack.ts`：包内默认装配工厂，配对 ModelRuntime、TurnRunner、RunContext、SoloLoop 及按需启用的 QueryLoop；工具面、治理登记处、提示词策略和执行限制由同一份配置连接。
- `src/main/platform/conversation/impl/SessionExecutionRouter.ts`：会话控制面；`SessionExecutionRouter` 只按 folder execution binding 选择当前 Platform 或原生引擎，统一准入/完成回执、运行状态、交互和取消，各运行时继续拥有队列与恢复状态。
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
- `packages/model/src/ProviderModelCatalogService.ts`：设置页和模型运行时共享的能力目录；具体运行时 metadata、动态目录与静态兜底按顺序解析窗口和输入模态。
- `src/main/tools/mcp/McpServerManager.ts`：MCP 连接世代、工具目录注册与断线恢复；协议连接及分页枚举由 Platform `McpClientConnection` 持有。
- `packages/agent/src/prompts/**`、`reminders/**`、`agent/history/**`、`agent/context/**`：prompt、提醒、history、上下文治理。

## 主流程

主聊天的准入、追加输入、取消和流交付由当前 Platform 会话适配持有，详见 [main 目录地图](../../src/main/README.md)。

下面的执行栈供后台任务及其他宿主调用使用。`Runtime.ts` 注入工具上下文、模型和权限策略，执行服务管理互斥、交互与持久化。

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

## 用户操作与执行事实

- Velar 运行中普通发送指导当前任务；明确“当前任务结束后执行”才进入输入队列。原生引擎按能力提供排队发送。队列归会话所有，切换视图不会丢失；停止、失败或准入失败后等待用户继续。
- 准入成功后才清除提交的原草稿。执行消费指导时发布 `input-applied`，UI 分别呈现已接收、已纳入执行上下文与暂停待执行。
- 停止进入 `stopping`，等待主执行、子执行及本次后台工作实际收束。原生引擎的中断请求回执不能替代真实执行终态。
- 拒绝工具只结束该次操作；相同操作的拒绝与授权保存在当前任务，可在会话授权面板查看、收回。停止任务有独立入口。
- 计划模式依据显式选择；目标模式依据明确开启请求与有效目标状态。普通领域措辞不改变执行模式。
- 来源暂停同时作用于发送前与运行中附加。使用已有记忆和保存本会话分别控制召回与采集，详情见 [会话上下文控制](agent-context-controls.md)。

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

- 执行限制由 Platform `ExecutionLimits.ts` 定义，Desktop 通过 `legacy/execution/utils.ts` 注入覆盖值。默认普通执行墙钟 24 小时、目标执行 7 天、子 Agent 软收尾 4 小时、模型流空闲判死 5 分钟；主/子 Agent 的轮次上限默认均为 `null`。有限轮次配置由 `LoopWindDownGuard` 负责软收尾。
- 用户停止主执行后，取消沿父信号传播到子 Agent、工具准备与实际执行。工具前置钩子的等待包含在取消作用域内，审批完成后、工具副作用发生前再次检查取消。
- 工具操作完成即保留真实结果；结果中间件失败或取消不能改写已发生的副作用。后处理失败单独终止后续执行，迟到转换不能覆盖历史与完成事件。
- 子 Agent 的取消依据父级与 worker 信号统一收束为 `aborted`。子任务无论成功、失败或取消，已发生的文件修改和待验证状态都回灌父会话。
- 用户运行中追加的原文立即进入主控队列并触发抢占；子 Agent relay 规划异步进行，结果返回后核对授权、当前 execution 所有权与终态。
- `ExecutionGuidanceQueue.port()` 在执行启动时创建输入通道；已清理通道不会被迟到消息或旧端口回调重新创建。
- `SoloFinishingGate` 先完成所有可能继续运行的检查，再原子消费末次输入或封口。目标检查期间到达的用户输入优先消费；执行结束、目标状态与验证结果分别投影，回复结束不会自动完成目标或步骤。显式目标模式等待目标工具提交终态。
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
- 主/子回合共用请求级取消作用域；流消费失败或停滞时取消本次 provider 请求，保持父执行信号可用于后续恢复。产生可见输出或工具调用后，上下文溢出不能整轮重放请求。
- **Loop 收尾路径必须 re-check abort**：`SoloLoop` 在 finishing gate 之后、`return { status: 'completed' }` 之前要再判一次 `abortController.signal.aborted`，`QueryLoop` 在 `return result.text` 之前要再判一次 `parentCtx.abortSignal.aborted`。Loop 头部的 abort 检查只覆盖"下一轮还没开始"的窗口；turn 内部走完最后一个工具调用之后的 reminder 消费仍可能让 abort 在"当前轮即将完成"时触发。少了这道检查，UI 会把取消显示成 'completed'，session 状态也会写错。

### 工具执行不变量

实现位置：Platform `tools/Executor.ts`、`tools/ExecutionPolicy.ts` 与 `kernel/tool-loop-guard.ts`。

- 工具按接收顺序调度；并发安全的相邻工具可并行，写操作按序独占执行。每个接受的 tool-call 都必须形成 tool-result，收集完成后检查配对完整性。
- 前置钩子、策略门与审批共同使用工具取消作用域；取消发生在任何异步准备期间，都不得继续启动副作用。
- 结果物化、存储或发布失败时保留可配对的内存结果并记录 `TOOL_RESULT_FINALIZATION_FAILED`，取消同轮后续工具。历史先写入工具结果，再上抛终止错误；诊断明确提示操作可能已生效，恢复前检查实际状态。
- Executor 按轮创建，`KernelToolLoopGuard` 按完整 solo/query 执行创建并透传，重试也复用。连续同参写成功两次后拦截重复；成功读取或不同写操作开启新的状态序列。连续失败批次以工具名、规范化参数与错误共同识别；探索不同目标分别计数，重复收集同一批结果不会重复计数。
- 工具曝光与执行策略使用同一轮的能力快照，执行前检查注册身份，保持模型看到的 schema 与实际执行契约一致。示例以真实 JSON 传输形态验证；参数错误返回字段路径与联合结构分支，供模型直接修正。
- Desktop 按动作收窄宿主接口：文件读取、记忆读取和截图权限只授予对应读取成员；命令执行、记忆修改和输入控制分别依赖其执行权限。嵌套项目与 Office 接口同样经过投影。
- 需要审批的 MCP 破坏性调用使用逐次确认，确认卡展示调用参数与授权范围；普通工具的会话级授权明确说明复用范围，显式配置的自动批准仍按用户设置执行。工具空返回规范化为明确的空结果，保持调用与结果配对。

### 上下文编译与压缩

详见 [context-governance-v2-design.md](../context-governance-v2-design.md) 与 [tool-result-compaction.md](../tool-result-compaction.md)。

- `TurnRunner` 把历史交给 `ProviderRequestCompiler`，通过宿主共享的 `ContextGovernanceSessionRegistry` 编译模型请求；loop 不直接改写历史来压缩上下文。
- 驻留账本按会话/子 Agent 独立治理键维护。自动回收依据完整请求是否超过可用输入容量；提供商实际超限进入有界恢复。
- 工具原文由 payload store 保留，模型侧使用可召回引用；存储失败属于显式执行错误。
- 用户正文的长文判定、摘录和持久化 hash 使用同一份纯文本；图片等附件单独保留。多段正文由一份摘录整体替代。长文引用按批次查找，避免每条历史消息重复读取整份会话 payload。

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

### Sub-agent 状态归属

- `LoopRuntime.createSubAgentContext` fork 子 Agent 的 coding tracker 与提醒状态；子任务完成、失败或取消后，修改和待验证状态合并到父会话。
- 主子 Agent 共享窄任务授权 owner；它只保存授权记录与修订号，不持有工具执行上下文。执行前检查当前记录，撤销立即约束后续调用。
- 工具启用范围由各自 Agent 持有，子 Agent 扩展工具不会扩大父 Agent 的可用工具面。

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

- Desktop 的 `legacy/execution/Runtime.ts` 负责宿主装配；通用 `AgentRunner`、loop 与工具执行机制由 Platform 持有。
- `ToolContext` 外部形状会影响所有工具，改动要跑 tools/team/agent 相关测试。
- prompt、role、tool visibility 相互影响，新增工具要同步角色白名单和分类映射。
- 改 reminder 控制流时不要回退到 loop 体里 `if (hasToolUse) buildXxx() else buildYyy()` 的散落写法；统一走 `tickLoopReminders` 是契约。
- 如果验证结果和实际运行表现不一致，注意确认 `@velaros-ai/*` 解析到的是本仓 `node_modules` 里的 Platform 产物（根 `tsconfig.json` 只把 `@velaros-ai/core` 钉成单实例），必要时重建 Platform dist，并同时跑 `bun run typecheck` 与 `bun run scripts:run check:architecture`。
- 给任何"会跑用户命令"的 helper 加 abort 时，必须把 `AbortSignal` 传到底层 command runner；只在 helper 入口检查会重新引入“取消后当前命令继续烧”的问题。
- 修改 `ToolRegistry` 注册/卸载链路时必须配套清 `schemaSerializedCharsCache`；override 后再 restore 旧工具的路径不会走 `register()`，跳过 cache delete 会让 schema 字节估算固化在被 override 工具的体积上。

## 当前安装来源

Desktop 通过 GitHub Packages 消费 `@velaros-ai/agent`，当前安装版本与发布包完整性以 `package.json`、`bun.lock` 和安装产物为准。执行工厂、提交回执、取消、工具结果收尾与上下文治理均由该公共包提供；Desktop 在宿主层接入模型、工具可见性、存储和产品策略。

版本升级需同时检查安装包的公共入口、执行回归与消费者类型/构建。Platform 的发布和跨仓升级流程见 [本轮架构交付记录](../architecture-review-2026-09-05.md)。

## 侧入口、确认与恢复身份

组件提示只负责分发意图，统一由 `useChatPageComposerDraftQueueSubmission` 和会话草稿队列提交。模式、技能、鉴权、预检和真实准入回执共用主输入路径。失败的组件输入保留于原任务；等待确认或停止时保持暂停，立即提交新输入不解除其他暂停输入。

Hook 的可见 `messageId` 可随 `commandId` 重试复用；本次准备以 `runId` 区分投递。工作区准备、上下文冻结与准入之间检查任务及本轮所有权，旧投递的完成或失败只能结算原轮。

所有确认入口携带所见 `confirmationId`。`HookPendingConfirmationProjection` 保留该字段，Hook CLI 使用 `--confirmation-id`；评测驱动透传已经观察到的 ID。原生确认以执行轮次与原生审批 ID 共同确定身份。

原生断线释放失效连接并保留 WAL，重连失败仍可再次恢复原轮。原生通知按 thread/turn 过滤，后台子作业在父作业结束或清理后仍保留取消和等待关系。任务删除销毁共享授权对象；旧引用的授权检查和迟到批准均失效。
