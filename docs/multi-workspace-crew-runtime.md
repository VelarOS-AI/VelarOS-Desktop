# 单会话多工作区协同运行时（Crew Runtime）方案

> **【2026-07 现状说明】** 本文描述的 broker/priority-mailbox/correlation-future 分布式协议层已在 2026-07 的编排系统收敛中移除：单进程内三套并发编排（SubAgentDispatcher / crew broker / kernel background-jobs）裁决以 `SubAgentDispatcher` 为正统。crew 现在是 dispatcher 上的薄封装——信封被接受后直接经执行桥交给 dispatcher 执行，并发节流靠 dispatcher 信号量、写串行化靠 workspace-mutate 写租约。保留下来的是：`WorkspaceEnvelopeLedger`（幂等去重、终态生命周期、presence/debug 投影，`packages/agent-runtime/src/workspace-crew/envelope-ledger.ts`——`@velaros-ai/agent-runtime` 已随拆仓迁出至 kernel 仓 `../VelarOS-Kernel/packages/agent-runtime`）、`WorkspaceInstanceRegistry`、`WorkspaceCrewRuntime`（截止 abort、cancel/retry、lane 空闲挂起）与浏览器租约仲裁。下文的 broker/mailbox/future 设计仅作历史决策记录。
>
> 目标：在同一个 chat session 里，让多个项目工作区、浏览器工作区和系统工作区以隔离的 actor 形式协同。它们可以互相委托、发布有限状态、处理插队和共享资源冲突，但不能共享原始 transcript，也不能绕过现有 workspace/tool/browser 边界。
>
> 结论：方向可行，但不能按“已有能力 70% 直接拼起来”的方式实现。现有系统已经有工具空间策略、子 agent 执行、执行账本、写租约、浏览器 driver 边界和协作协调器；缺的是面向多 workspace instance 的 broker、寻址注册表、envelope/future 协议，以及把这些能力接进当前 chat/run-plan 入口的薄编排层。

---

## 0. 可行性判断

这套能力可以做，但应按“先把跨实例委托链跑通，再扩成调度系统”的路线推进。

可复用的地基：

- `toolSpacePolicy` 是 system/project/browser 工具空间的单一策略源，适合继续作为工具隔离规则。
- `access-policy.ts` 已经把当前运行态映射成空间访问决策，但当前输入仍是“当前 session 是否 browser/是否有 workspace root”，不是“目标 instance”。
- `SubAgentDispatcher` 已经有并发限制、子 agent session、模型路由、写租约、relay/abort 和 worker 事件投影。
- `ExecutionRecords`、`ExecTaskLedger`、`ExecStateMachine` 已能记录任务、计划步骤、状态变化和 debug timeline。
- `WorkspaceCollaborationCoordinator` 已是主进程内 actor/lease 事实源，适合保留为资源冲突和协作提示中心。
- `@velaros-ai/browser-runtime` 已有 `BrowserPageDriver`、外部 CDP driver、target switch、cookie 读取、用户活动 idle 等能力，适合承载后续浏览器资源仲裁。

需要新建或改造的部分：

- 多个 `WorkspaceSpaceKind.Project` 实例的稳定寻址和生命周期。
- 跨 instance 的 envelope 协议、correlation/future 表、deadline、环路/深度守卫。
- 将 broker 事件映射到现有 execution task ledger，而不是把 envelope 状态硬塞进 `ExecutionStatus`。
- 将目标 workspace root/toolspace 注入子 agent 执行上下文，而不是只继承当前父 session 的 root。
- Renderer 侧的 workspace 切换和 presence 可视化。

---

## 1. 需要修正的原方案问题

### 1.1 “工具隔离零改动”不成立

`toolSpacePolicy` 可以复用，但 `access-policy.ts` 当前输入是：

- `browserModeActive`
- `hasWorkspaceRoot`
- 当前 role

多实例场景需要的是：

- `activeSpace = targetInstance.spaceKind`
- `hasProjectWorkspace = !!targetInstance.root`
- 工具执行时的 `workspaceRoot = targetInstance.root`

所以策略源不用改太多，但运行态解析和工具上下文注入必须改。否则 A 委托 B 时，B 的子 agent 仍可能在 A 的 root/tool context 下执行。

### 1.2 “SubAgentSessionStore 演化成 WorkspaceSessionStore”要谨慎

当前 `SubAgentSessionStore` 是单次 execution 内存存储，并且 `clearExecution()` 会清掉该 execution 的子 agent session/history。它不适合直接升级成常驻 workspace history。

正确做法是新增 `WorkspaceInstanceStore`，只存实例元数据、短摘要、mailbox 和 presence；长期 conversation/history 仍以现有 chat session / sub-agent thread 机制承载。不要把常驻 workspace 变成另一个无限增长 transcript 容器。

### 1.3 “ok / timeout / rejected / cancelled 走现有 ExecStateMachine”不准确

现有 `ExecutionStatus` 是：

- `pending`
- `awaiting_confirmation`
- `running`
- `awaiting_input`
- `aborted`
- `completed`
- `failed`

Envelope 需要自己的结果枚举：

```ts
type WorkspaceEnvelopeStatus =
  | 'accepted'
  | 'running'
  | 'completed'
  | 'failed'
  | 'timeout'
  | 'rejected'
  | 'cancelled'
```

映射规则：

- `completed` -> execution task `completed`
- `failed` / `timeout` / `rejected` -> execution task `failed`，错误 payload 保留具体 status/code
- `cancelled` -> execution task `aborted`
- `accepted` / `running` -> execution task `pending` / `running`

这样不污染现有状态机，同时保留跨 workspace 协议的语义。

### 1.4 “PriorityMailbox 复用 relay+abort”只能部分成立

`SubAgentGuidanceRelayRegistry` 是 execution 内活跃 worker 的 FIFO relay 队列，能做“给正在跑的子 agent 补充指令/中断”。它不是多工作区 mailbox：

- 它按 `executionId -> threadId` 索引。
- 它只跟活跃 worker 生命周期绑定。
- 它没有跨 execution 持久队列、优先级、deadline 或目标 instance 准入策略。

所以 `PriorityMailbox` 应该是 broker 的新组件。可以复用 relay/abort 作为“worker 已经 running 后的 interrupt 实现”，但不能把 relay registry 当 mailbox。

### 1.5 `WorkspaceCollaborationCoordinator` 不应被替换

原方案把 Broker 同时写成调度、资源仲裁、presence、状态事实源。当前系统已经有 `WorkspaceCollaborationCoordinator` 做 actor/lease 事实源，且 Git、Workbench、workspace command、sub-agent 写回都接入这里。

新设计应分层：

- `WorkspaceCrewBroker`：跨 instance envelope、future、deadline、调度。
- `WorkspaceCollaborationCoordinator`：资源租约、actor 注册、冲突检测、prompt hint。

Broker 在需要写盘、Git、worktree、前台浏览器时向 coordinator 申请 lease，不复制冲突规则。

### 1.6 浏览器后台池不是 Phase 1

浏览器 driver 边界已经存在，但“前台 lease + headless pool + cookie capability handle”会跨 browser runtime、browser tools、session manager、用户活动协调和安全边界。它是可做的，但不应塞进第一阶段。

Phase 1 只需要做到：浏览器 instance 可寻址，但跨工作区委托默认不允许抢前台浏览器；需要 browser 能力时先走现有 browser 工具边界和用户 idle 保护。

### 1.7 对 Claude 活性反馈的修正

Claude 补充的“死锁与活性”方向是对的：长链路真正危险的不只是 timeout/retry，而是静默 hold-and-wait、worker/lease 泄漏和等待图成环。但它有几处不能按字面落地：

1. **“等待让槽”只能释放 broker 的运行预算，不能等同于释放现有 `SourceSessionGuard`。** 当前 `SourceSessionGuard` 是同一 chat session 的 execution 互斥守卫，新 execution 会 abort 旧 execution。多 workspace instance 的 running slot 必须是 broker 自己的调度预算，或者复用 sub-agent/background job 这种不抢 source session 主执行的路径；不能把多个 workspace principal 直接映射成同一个 source session 下的多个 `runManagedExecution()`。
2. **“lease 全局顺序由 `WorkspaceCollaborationCoordinator` 定义”目前还不存在。** 现在 coordinator 只有单个 `tryAcquireLease()` / `withLease()`；多 lease 调用点只是自己循环 acquire，失败后反向 release。Phase 2 前需要在 coordinator 增加 `acquireLeaseBatch()` 或 `planLeaseOrder()`，由它集中排序、all-or-nothing 获取和回滚。Broker 不应私下发明另一套资源顺序。
3. **“强制释放 lease”必须走 owner/handle，不要让 broker 直接改 coordinator 内部状态。** 级联取消时，Broker 应持有 envelope -> worker/thread -> actor/lease handle 的索引，通过 abort signal、background job cancel、`CollaborationLeaseHandle.release()` 和 `CollaborationActorHandle.complete()` 收尾。只有 coordinator 可以拥有最终兜底 reap API。
4. **“子 agent 之间不互等”不是天然真理，取决于工具授权。** 现有 `dispatch_agent` 明确不进入子 agent 工具白名单，防止递归编排。新的 `workspace_delegate` 也应先作为 control/编排工具，Phase 1 默认只给 principal/main agent，不给子 agent。若以后允许 worker 继续 delegate，必须强制 async、释放 worker slot、带深度上限和级联取消，否则 wait-for 图会重新变密。

---

## 2. 推荐架构

### 2.1 分层

```text
L4 UI / Debug Projection
  - workspace switcher / worker threads / presence board
  - broker event timeline and envelope result render
  - debug scope router for crew / instance / run / envelope

L3 WorkspaceCrewBroker
  - WorkspaceInstanceRegistry
  - Envelope validator
  - PriorityMailbox
  - CorrelationFutureStore
  - DeadlineReaper
  - loop/depth/concurrency guards

L2 Existing Execution Runtime
  - ExecutionService / ExecutionRecords / ExecTaskLedger
  - SubAgentDispatcher
  - TeamRouter
  - SubAgentGuidanceRelayRegistry for active worker relay/abort only

L1 Existing Resource Coordinators
  - WorkspaceCollaborationCoordinator for actor and mutable-resource leases
  - WriteLeaseCoordinator where team write serialization is still needed
  - BrowserActivityCoordinator and BrowserPageDriver boundary

L0 Tool Space Policy
  - toolSpacePolicy
  - access-policy with target instance runtime state
```

### 2.2 核心对象

```ts
interface WorkspaceInstance {
  instanceId: string
  spaceKind: WorkspaceSpaceKind
  root: Nullable<string>
  label: string
  parentCrewSessionId: string
  laneSourceSessionId: string
  status: 'idle' | 'ready' | 'running' | 'blocked' | 'suspended'
  createdAt: number
  updatedAt: number
}

interface WorkspaceEnvelope {
  envelopeId: string
  fromInstanceId: string
  toInstanceId: string
  verb: 'delegate' | 'notify' | 'query'
  priority: 'interrupt' | 'high' | 'normal' | 'background'
  correlationId: string
  causationChain: string[]
  prompt: string
  contextRefs: ArtifactHandle[]
  constraints: {
    readonly: boolean
    toolScope?: ToolScope
    maxTurns?: number
    deadlineMs: number
    idempotencyKey?: string
    needsPrincipal?: boolean
  }
}

interface WorkspaceEnvelopeResult {
  envelopeId: string
  correlationId: string
  status: WorkspaceEnvelopeStatus
  summary: string
  artifacts: ArtifactHandle[]
  error?: {
    code: string
    message: string
  }
}
```

设计约束：

- `instanceId` 是寻址主键，不能用 `WorkspaceSpaceKind` 代替。
- `spaceKind` 只决定工具空间类型，`root` 决定项目实例和写锁范围。
- `parentCrewSessionId` 指向用户可见的 crew 容器/父 chat session，instance 不持有完整父 transcript。
- `laneSourceSessionId` 是 broker 为该 instance 分配的 execution lane id，会传给 `ExecutionService` / `WorkspaceRootService`，并绑定侧边栏可见的 `AgentRunRecord`；不同 instance 不能共享同一个 lane id。
- `contextRefs` 只能是显式 artifact handle，不能传原始历史。

---

## 3. 运行模型

### 3.1 Delegate 生命周期

```text
A calls workspace_delegate(...)
  -> Broker validates envelope
     - target exists
     - deadline/idempotency present
     - causationChain no repeated instance
     - depth and session concurrency budget ok
     - tool request allowed by target instance space/root
  -> Broker creates correlation future
  -> Broker creates/updates execution task record
  -> Broker enqueues target mailbox
  -> Target admission policy decides:
     - default: spawn isolated sub-agent in target instance context
     - needsPrincipal: enqueue for target principal turn boundary
     - resource/tool denied: rejected
  -> Worker runs through SubAgentDispatcher with target root/tool context
  -> Result becomes WorkspaceEnvelopeResult
  -> Broker resolves future
  -> Requester receives structured result at its next turn boundary
```

关键点：

- 物理投递永远是 `requester -> broker -> target`。
- 子 agent 执行可以异步，broker 负责 future 和 deadline。
- 请求方不被强行注入当前活跃 turn；结果在下一个 turn 边界以结构化事件加入。
- `needsPrincipal` 只用于必须由目标主线程消化的请求，默认不走主线程。

### 3.2 Query 生命周期

`query` 只允许只读、短 deadline、低 token 预算。它优先读取 broker/presence/known artifact metadata；只有确实需要目标 workspace 工具时才派只读子 agent。

### 3.3 Notify 生命周期

`notify` 不创建阻塞 future。它只进入目标 mailbox 或 presence/event timeline，用于“下次你看见时处理”。如果 mailbox 满或目标不存在，返回 typed rejection。

---

## 4. 准入和调度策略

### 4.1 第一阶段只做三态

MVP 不做完整五态和 suspend/resume。先做：

- `idle`
- `running`
- `blocked`

`ready` 可以由 mailbox 表示，`suspended` 等跨 session 持久化稳定后再引入。

### 4.2 并发预算

建议两层预算：

- `maxRunningInstancesPerSession = 2`
- `maxWorkersPerInstance = 2`

超出预算时：

- `interrupt/high` 可以进入优先队列，但不能抢占已有独占资源。
- `normal/background` 排队。
- deadline 不足以等待时直接 `rejected`，不要入队后必然 timeout（预测式拒绝：若仅排队等待就会超 deadline，立刻拒，不要先入队再 timeout）。

**承重规则（防死锁）：等待 future 的实例必须让出 broker running 槽。** 一个实例对外发了同步 `delegate` 并停在 turn 边界 await 时，立即从 `running` 迁到 `blocked` 并**释放它占用的 broker 并发槽**，future resolve 后再重新竞争槽。否则会出现"A 占槽等 B、B 因槽满起不来、槽在 A 手里"的 hold-and-wait 死锁——这是预算 + 同步委托组合下最容易踩的坑，`blocked` 态的存在意义就在这里。

### 4.3 插队

插队只影响 mailbox 出队顺序和可中断 worker：

- 对尚未开始的 envelope，重新排序。
- 对已运行 worker，可复用 `SubAgentGuidanceRelayRegistry.abortWorker()` 或 relay 补充指令。
- 对前台浏览器、Git HEAD/history、workspace-mutate 等共享资源，插队不能抢 lease，只能等待或失败。

### 4.4 死锁与活性（这才是"长链路出问题"的真正来源）

上一版把"链路变长"更多当成**脆性**问题（超时/重试/幂等），但更阴险的是**死锁与活性**——链不会报错，它会**静默卡住**。必须显式设计四道闸：

1. **等待即让 broker 槽（hold-and-wait 断点）。** 见 §4.2 承重规则：await future 的实例迁 `blocked` 并释放 broker 并发槽。这是把"等待"和"占用 crew 预算"解耦。注意它不等于释放当前 `SourceSessionGuard` execution；broker 预算必须独立于现有 chat session 互斥守卫。
2. **lease 批量获取必须中心化。** 一条 envelope 若需要多把 lease（写盘范围 + 前台浏览器等），必须按全局固定顺序申请，或用 try-acquire 全有或全无 + 退避。禁止"各持一把、互等对方"。这个顺序应由 `WorkspaceCollaborationCoordinator` 的新 batch API 定义，而不是 Broker 私自排序。
3. **取消向下传播（防泄漏）。** `DeadlineReaper` 砍掉超时 envelope 时，必须沿 correlation 树**级联取消**：它派生的所有子 envelope、in-flight sub-agent worker（复用现有 abort signal）、background job、actor handle 和 lease handle 都要收尾。只砍顶层会泄漏 worker 和 lease，链越长泄漏越多——这正是用户担心的"越长越容易出问题"的实体。
4. **wait-for 图稀疏要靠授权策略保证。** 跨工作区委托的**默认形态是"借目标的工位（space + root + toolspace）派一个隔离子 agent"，而不是占用目标的主线程**。但这只有在 `workspace_delegate` 默认不开放给子 agent 时才成立；否则 worker 可以继续同步 delegate，等待图会重新变密。Phase 1 必须把 `workspace_delegate` 当 control/编排工具，只给 principal/main agent。只有 `needsPrincipal=true` 才会让两个 principal 互等——把它保持为**罕见特例**（默认 false），死锁面才会被压到最小。

兜底：所有等待都有 deadline，环路检测 + 深度上限兜 causationChain，`blocked` 实例若超过自身 deadline 仍未拿到 future，按 `timeout` 终态返回并触发级联取消。**没有任何一条路径是开放式等待。**

### 4.5 并行的执行载体：每实例一条可观测 execution lane

§1.7 第 1 条点出了 `SourceSessionGuard` 的硬约束（同一 source session 同时只能有一个活跃执行，新执行 abort 旧执行），但约束需要一个落地解，否则"多工作区并行"无从谈起。承重决策：

> **一个 workspace instance = 一条独立 execution lane；每条 lane 都必须有可观测、可持久化、可在侧边栏选择的 Agent Run 记录。**

推论：
- **运行时层面是 N 条联邦化 execution lane**，由 `WorkspaceCrewBroker` 编排；对用户呈现为一个 crew workspace 下的多条可见 agent run。"一个会话三个工作区"是 **UX 层的 crew 容器为真，运行时层是 N 条隔离执行通道**——这个区分必须写清。
- 因此 §4.2 的 running 槽 / 并发预算是 **broker 自己的调度预算**，不是某个 `SourceSessionGuard` 的派生；"等待让槽"释放的是 broker 预算，**不去碰任何 source session 的互斥语义**。
- 每个 instance 内部仍可正常 `dispatch_agent` 并行 fan-out 子 agent——这恰好支撑了用户设想的"对方收到委托后派一个子 agent 去处理，完事再交还"：**跨工作区永远是 principal ↔ broker ↔ principal，每一侧各自在自己的 lane source session 内 fan-out**。§1.7 第 4 条"子 agent 不能 `workspace_delegate`"与这个设想**不冲突**——受限的是"子 agent 再发起跨工作区委托"，不是"目标用子 agent 干活"。
- `WorkspaceInstance.laneSourceSessionId` 字段（见 §2.2）由此落定：它是 broker 为该实例创建的 **execution lane id**，可以喂给 `ExecutionService` / `WorkspaceRootService`，同时必须绑定一个侧边栏可见的 `AgentRunRecord`。
- lane 的 workspace root 通过 `WorkspaceRootService.forkSessionContext(parentCrewSessionId, laneSourceSessionId, { activeRootOverride })` 建立；不能只靠 `ExecutionRecords.createExecution()` 时读取当前 active root，否则目标 worker 仍可能落到发起方 root。
- lane 的 `sessionLineage` 必须回指 crew 容器/父可见会话（至少保留 `parentCrewSessionId`、active branch/checkpoint、visible branches），否则 memory/context retrieval 会把该 run 当成完全独立会话，破坏召回边界。
- lane 产生的 stream/debug/worker-thread 事件需要由 `WorkspaceCrewExecutionBridge` 同步到 `AgentRunRecord`，并以 `instanceId/envelopeId/correlationId` 标注来源；父 chat transcript 只接收结构化 summary/result，不吞掉完整后台 transcript。

### 4.6 可观测记录与侧边栏隔离

新增硬约束：**每个后台 agent 都不能隐藏。** 它必须满足：

- **可观测**：运行状态、当前阶段、最后输出、错误、等待用户输入/确认、持有的 lease、派生 worker 都可在 UI 查看。
- **可记录**：完整后台 transcript、tool calls、debug events、worker thread summaries、artifact handles 持久化到该 agent run 的记录里。
- **可恢复**：应用重启后，侧边栏仍能看到该 agent run 的终态；重启前仍处于 `running` 的 orphan lane 必须归一化为 `interrupted`/`aborted`，用户可以重新打开查看详情。
- **可管理**：用户可从侧边栏选择、停止、继续、重命名、归档或删除该 agent run；这里的“继续”是基于旧记录发起新请求/新 lane，不是复活已丢失的旧进程。停止/删除必须走资源和后台任务清理。

**但这四个"可X"里有四处会和前面的设计打架，必须先钉死：**

1. **"可恢复"≠续跑，它是重启时的孤儿对账。** broker 的 future/mailbox/in-flight worker 都是内存态，应用重启即全丢——一个 `running` 的后台 agent 重启后**实际已死**。所以"可恢复"只能是：重启时把孤儿 `running` lane **归一化为终态**（`interrupted`/`aborted`）并照此展示，**不是**把它复活续跑。这有现成先例可复用：现有 `restoreSessionFromDisk()` 已经在做"清空流式临时 runtime、关 `isStreaming`"的归一化（见 `docs/chat-session-persistence.md`）。后台 lane 套同一套对账即可，但必须显式写出来——否则会有人去实现一个根本不可能存在的"重启续跑"。
2. **不要造第二份 transcript 存储（呼应 §1.2）。** lane 本身就是一条后台 session，它的 transcript/debug 应**直接复用现有 chat-session 持久化**（`manifest.json` + message chunks）。`AgentRunRecord` 是一层**薄索引/投影**，`transcriptRef`/`debugRef` 指向既有存储，而不是把完整后台 transcript 再拷一份进 run 记录。否则就正中 §1.2 警告的"另一个无限增长 transcript 容器"。
3. **stop/delete 必须走 broker 取消路径，不能直接 kill lane。** 如果用户删/停的是一条 A 正在 `await` 的 B 后台 run，必须把 `cancelled` 终态**回传给 A 的 future**，否则 A 永久挂起——直接违反 §4.4"无开放式等待"。这是 §4.4 gate 3（级联取消）的**反向**：系统超时要级联取消，用户手动取消同样要级联 resolve 所有等待方。侧边栏的停止/删除动作本质是一个取消 envelope，不是一个 UI 删除。
4. **run status 不要复用 `WorkspaceEnvelopeStatus`（同 §1.3 的纪律）。** 一条 run 一生会服务多个 envelope；run 的生命周期是 `idle/running/blocked/awaiting-input/interrupted/completed/...`，而 envelope status 是 per-request。把 envelope 枚举塞进 `AgentRunRecord.status` 是重蹈"别污染 ExecutionStatus"的覆辙。记录里可以**单列**"当前/最后一个 envelope 的状态"，但 run 自己用独立枚举。

分阶段提醒：上面"可观测/可记录"是**投影类**工作，可以早做（Phase 0/1）；但"可恢复（孤儿对账）"和"可管理（删除 + 资源/后台任务清理）"涉及持久化与取消传播，属于后期（随 §4.4 级联取消和 Phase 5 生命周期一起做），**不要塞进 Phase 1**。

推荐数据模型（注意 `status` 已按上面第 4 点拆分）：

```ts
interface AgentRunRecord {
  runId: string
  parentCrewSessionId: string
  instanceId: string
  laneSourceSessionId: string
  runKind: 'principal' | 'background'
  spaceKind: WorkspaceSpaceKind
  workspaceRoot: Nullable<string>
  title: string
  runStatus: 'idle' | 'running' | 'blocked' | 'awaiting-input' | 'interrupted' | 'completed' | 'failed'
  lastEnvelopeStatus: Nullable<WorkspaceEnvelopeStatus>
  createdAt: number
  updatedAt: number
  transcriptRef: string
  debugRef: string
  artifactRefs: ArtifactHandle[]
}
```

侧边栏也要按这套工作区模型隔离，不能只按 `PageSessionKind` 过滤 chat/dev：

- 顶层是 crew/session 容器。
- 容器下按 `WorkspaceInstance` 分组：Project A、Project B、Browser、System。
- 每个分组下显示该 instance 的 principal run、background agent runs、worker thread summaries。
- 不同 workspace 分组之间不混排；搜索、重命名、删除、停止后台任务等动作默认只作用于当前 workspace 分组，跨 workspace 操作必须显式选择。
- 当前已有 `dev` run 投影到 sidebar 的模式可作为参考，但 crew agent 不能简单塞进普通 chat/dev 列表；需要让 sidebar list item 带 `parentCrewSessionId / instanceId / spaceKind / workspaceRoot / runKind`，再由 `SidebarSessionPane` 按 workspace 维度分组渲染。

### 4.7 Debug 面板重设计

这次改动不能只把更多事件塞进现有 debug timeline。当前 `ChatDebugPaneSurface` 基本是单 session 视角：输入是 `sessionId / turnContexts / trace / executionGraph / runtime / contextView`。Crew Runtime 引入多个 `WorkspaceInstance`、多条 `laneSourceSessionId`、多个 `AgentRunRecord` 和 envelope/future 等待图后，debug 面板必须改成**作用域化 debug cockpit**：

```ts
interface CrewDebugSnapshot {
  parentCrewSessionId: string
  selectedScope: CrewDebugScope
  instances: WorkspaceInstanceDebugSummary[]
  runs: AgentRunDebugSummary[]
  envelopes: WorkspaceEnvelopeDebugEntry[]
  waitForGraph: WorkspaceWaitForGraphSnapshot
  leaseSnapshot: WorkspaceCrewLeaseSnapshot
  toolSpaceSnapshot: WorkspaceToolSpaceDebugSnapshot[]
}

type CrewDebugScope =
  | { kind: 'crew' }
  | { kind: 'instance'; instanceId: string }
  | { kind: 'run'; runId: string }
  | { kind: 'envelope'; envelopeId: string }
```

Debug 面板需要四层过滤，而不是一个全局时间线：

- **Crew 总览**：只显示跨 workspace 拓扑、运行数量、blocked/running/failed 摘要、wait-for 图、全局 deadline/reaper 状态、lease 占用摘要；不展开任何后台 transcript。
- **Workspace instance 视角**：显示该 instance 的 runs、mailbox、toolspace/root、当前 lease、被谁委托/委托给谁。
- **Agent run 视角**：复用现有单 session debug 模块，展示该 `laneSourceSessionId` 的 runtime、turnContexts、trace、executionGraph、contextView、workerThreads；这层才允许打开该 run 的 transcript/debug 细节。
- **Envelope 视角**：显示 envelope payload 摘要、correlation/causationChain、deadline、idempotency、status 映射、future 等待方、result/error、级联取消路径。

事件模型必须带完整身份字段，避免 debug UI 只能靠时间排序猜来源：

```ts
interface WorkspaceCrewDebugEvent {
  eventId: string
  parentCrewSessionId: string
  instanceId: string
  laneSourceSessionId: Nullable<string>
  runId: Nullable<string>
  envelopeId: Nullable<string>
  correlationId: Nullable<string>
  causationChain: string[]
  sequence: number
  timestamp: number
  kind: string
  payload: Record<string, unknown>
}
```

关键约束：

- `WorkspaceCrewExecutionBridge` 同时写两类 debug：run 级事件写入该 lane 现有 chat-session debug/trace；crew 级 broker/envelope/wait/lease 事件写入 `CrewDebugSnapshot` 的事件源。
- Debug 面板默认跟随侧边栏当前 workspace 分组；跨 workspace 的 Crew 总览只能看摘要。要看某个后台 run 的详细 transcript/debug，必须显式选择该 run。
- Debug 可见性是给用户/开发者的，不等于模型上下文共享。即使 debug 面板能看到多个 run，也不能把 A 的 raw transcript 送进 B 的 prompt/context。
- 现有 `ChatDebugPaneSurface` / `buildChatDebugPaneState` 可以保留为**单 lane 详情组件**；上层新增 `CrewDebugPaneSurface` 或 `ChatDebugPaneSurface` 的 `crewDebug` slice，负责 scope selector、聚合视图和把选中的 run 映射回现有单 session debug props。
- debug download/export 也要 scope 化：导出 crew 总览时只含摘要和 ids；导出 run 详情时才包含该 run 的 trace/turnContexts/transcript refs。禁止默认把所有 workspace 的原始 transcript 打包到一个 debug zip。
- Debug 面板的性能边界要明确：大 crew 下默认懒加载 run 详情，timeline 按 `instanceId/runId/envelopeId` 分桶，不能每次 render 全量 merge 所有 lane 的 trace。

---

## 5. 资源边界

### 5.1 工作区写入

写入必须同时满足：

- 目标 instance 是 project space 且有 root。
- 工具空间允许 workspace edit/execute。
- `WorkspaceCollaborationCoordinator` 没有冲突 lease。
- 需要团队内串行化时继续走 `WriteLeaseCoordinator`。

`WorkspaceCrewBroker` 不重新实现 path overlap/Git HEAD/worktree 规则。

### 5.2 浏览器

第一阶段策略：

- 前台浏览器默认属于当前 foreground turn。
- 后台跨 workspace delegate 不允许抢前台浏览器。
- 需要 browser 工具的任务必须通过 browser space instance，并保留现有用户 idle 检测。

后续阶段再加：

- `BrowserDriverLease`
- headless/external CDP driver pool
- cookie/capability handle
- foreground yield 请求

### 5.3 系统工具

System instance 只暴露 system space 允许的工具。project/browser instance 不能因为 broker 委托而绕过 system-control 边界。

---

## 6. 现有代码映射

| 能力 | 当前代码 | 结论 |
|---|---|---|
| 工具空间策略 | `packages/core/src/constants/toolSpacePolicy.ts` | 可复用，需要以 target instance 作为运行态输入 |
| 工具访问解释 | `packages/agent-runtime/src/tools/access-policy.ts` | 需要扩展输入，不再只看当前 session |
| 子 agent 执行 | `apps/desktop/src/main/agent/SubAgentDispatcher.ts` | 可复用，但要支持 target root/tool context |
| 子 agent session | `packages/agent-runtime/src/sub-agent/SubAgentSessionStore.ts` | 只适合作 execution 内 worker history，不适合常驻 workspace history |
| relay/abort | `packages/agent-runtime/src/execution/SubAgentGuidanceRelayRegistry.ts` | 可复用为 running worker interrupt，不适合作 mailbox |
| 任务账本 | `packages/agent-runtime/src/execution/task-ledger.ts`、`Records.ts` | 可复用，需要 envelope status 映射层 |
| 状态机 | `packages/agent-runtime/src/execution/state-machine.ts` | 不扩展终态；新增 envelope status |
| 写租约 | `packages/agent-runtime/src/team/WriteLease.ts` | 可继续用于 team worker 写串行化 |
| 协作事实源 | `apps/desktop/src/main/workspace/collaboration/Coordinator.ts` | 必须保留，Broker 调用它做资源冲突裁决 |
| 模型路由 | `packages/agent-runtime/src/team/model-router.ts` | 可复用，但注意非 OpenRouter 只复用当前聊天模型 |
| 浏览器 driver | `packages/browser-runtime/src/BrowserPageDriver.ts`、`CdpExternalBrowserLauncher.ts` | 后续阶段可扩展为 driver allocator |
| 用户浏览器 idle | `packages/browser-runtime/src/BrowserActivityCoordinator.ts` | 前台浏览器保护应继续使用 |
| UI 投影 | `worker-threads` 面板、debug timeline | 可承接 run 详情，但 crew 总览需要新增作用域化 debug projection |
| Debug 面板 | `ChatDebugPaneSurface`、`buildChatDebugPaneState`、`ChatDebugPane`、debug download package | 保留为单 lane 详情；新增 crew/instance/run/envelope scope 聚合层 |

---

## 7. 推荐落地阶段

### Phase 0：协议和纯逻辑测试

目标：不接真实工具，先把 broker 语义跑通。

- 新增 `WorkspaceInstanceRegistry`
- 新增 `WorkspaceEnvelope` / `WorkspaceEnvelopeResult` 类型
- 新增 `WorkspaceCrewBroker`
- 新增 `CorrelationFutureStore`
- 新增 `PriorityMailbox`
- 单测覆盖：
  - 目标不存在 -> rejected
  - deadline 缺失/过短 -> rejected
  - causationChain 环路 -> rejected
  - priority 排序
  - idempotency 去重
  - result/failure/timeout 映射
  - `workspace_delegate` 作为 control/编排工具默认不进入子 agent 工具白名单
  - execution lane id 与 crew 容器 session id 分离，但每条 lane 都创建可见 `AgentRunRecord`
  - sidebar entry 按 `parentCrewSessionId / instanceId / spaceKind / workspaceRoot` 分区，不混进普通 chat/dev 列表
  - debug events 必须带 `parentCrewSessionId / instanceId / runId / envelopeId / correlationId / sequence`
  - debug scope 过滤不能把其他 workspace 的 raw transcript 泄漏进当前 run 详情

### Phase 1：双项目只读委托

目标：一个 session 里两个 project instance，可以从 A delegate 到 B，B 用只读子 agent 返回结果。

- 为目标 instance 创建可观测 execution lane 和 `AgentRunRecord`，并通过 `WorkspaceRootService.forkSessionContext()` 绑定目标 root。
- broker 接入 `dispatch_agent` 同类执行能力，但使用 target instance root/toolspace。
- 只允许 `readonly=true`。
- 只支持 `verb=delegate`。
- `workspace_delegate` 只给 principal/main agent；目标 worker 不允许同步再委托。
- 结果在请求方下一 turn 边界加入结构化事件。
- UI 先在侧边栏按 workspace 分组显示 agent run 列表和状态，不做完整 presence board。
- Debug 面板先做最小作用域化：Crew 总览显示 instances/runs/envelopes 摘要；选择某个 run 后复用现有单 session debug 详情。

验收：

- A 工作区询问 B 工作区某个文件/模块，B 的 worker 确实在 B root 下读文件。
- A 的 transcript 不暴露给 B，B 只收到 envelope prompt/contextRefs。
- B 的结果不插入 A 的活跃 turn，只在边界整合。
- B 的后台 agent run 在侧边栏 Project B 分组可见，打开后能查看 transcript/debug/tool events/artifacts。
- 侧边栏不会把 Project A、Project B、Browser、System 的 runs 混排；切换 workspace 分组只显示该分组内 runs。
- Debug 面板能在 Crew 总览看到 A -> B envelope，并能切到 B run 查看该 lane 的 trace/turnContexts；默认不把 B transcript 混进 A 的 debug 详情。

### Phase 2：写入和资源冲突

目标：允许跨 project instance 的受控写入。

- 先在 `WorkspaceCollaborationCoordinator` 增加 lease batch API，集中排序、all-or-nothing 获取和回滚。
- 接入 `WorkspaceCollaborationCoordinator.withLease()`。
- 写入范围必须显式声明。
- Git HEAD/history/worktree 冲突 fail-fast。
- envelope result 带具体 conflict error。

验收：

- 两个 instance 写不同路径可以并行。
- 写重叠路径或 Git HEAD 变化时正确拒绝。
- debug/prompt hint 能看到活跃 actor 和 lease。

### Phase 3：异步 mailbox、query、notify、presence

目标：从同步委托扩展成工作队列。

- `notify`
- `query`
- `PriorityMailbox`
- presence board
- worker-threads UI 投影
- debug wait-for / mailbox / presence 聚合视图

验收：

- 高优先级 envelope 先出队。
- `query` 强制只读且短 deadline。
- presence 只暴露摘要、队列深度、状态，不暴露 transcript。
- Debug 面板能展示 wait-for 图、mailbox 深度、blocked 原因和 correlation 链。

### Phase 4：浏览器资源仲裁

目标：把 browser instance 纳入 broker 但不破坏前台安全。

- `BrowserDriverLease`
- foreground turn lease
- external/headless CDP pool
- cookie/capability handle
- foreground yield 请求

验收：

- 后台 browser 任务不能抢前台 WebView。
- 用户操作期间模型 browser action 等待 idle。
- 登录态能力只通过受控 handle 进入后台 driver。

### Phase 5：生命周期和成本控制

目标：再引入完整调度系统。

- `ready/running/blocked/suspended`
- idle suspend/resume
- session-level budget K
- reaper/cleanup，包括重启 orphan lane 对账和 stop/delete -> broker cancel -> future resolve 的路径
- 压测长链、timeout、取消、重试和异常恢复。
- debug download/export scope 化，避免默认导出所有 workspace 的 raw transcript。

---

## 8. 不做的事

- 不做工作区点对点通讯，一律通过 broker。
- 不共享原始 transcript/history。
- 不让 broker 绕过 `toolSpacePolicy` 或 `WorkspaceCollaborationCoordinator`。
- 不把 envelope 的 `timeout/rejected/cancelled` 直接加进 `ExecutionStatus`。
- 不把 `SubAgentGuidanceRelayRegistry` 当作跨 workspace mailbox。
- 不在 Phase 1 做 browser headless pool、cookie handle、suspend/resume。
- 不做无界自动 spawn workspace instance。

---

## 9. 实现入口建议

优先新增小而明确的模块，避免把 broker 逻辑塞进现有大类：

```text
packages/agent-runtime/src/workspace-crew/
  envelope.ts
  instance-registry.ts
  priority-mailbox.ts
  correlation-store.ts
  broker.ts
  envelope-status.ts

apps/desktop/src/main/workspace/crew/
  WorkspaceCrewRuntime.ts
  WorkspaceCrewToolContext.ts
  WorkspaceCrewExecutionBridge.ts
  WorkspaceCrewDebugProjection.ts

apps/desktop/src/main/tools/collections/builtin/
  WorkspaceDelegate.tool.ts

apps/desktop/src/renderer/src/features/chat/crew-debug/
  CrewDebugPaneSurface.tsx
  buildCrewDebugPaneState.pure.ts
  crewDebugScope.utils.ts
```

如果后续实际包边界不适合放 `packages/agent-runtime`，也可以先放在 `apps/desktop/src/main/workspace/crew`，等协议稳定后再抽到 package。第一阶段重点是少改现有执行链，先把 root/tool context 注入和 result boundary 做对。

---

## 10. 总结

推荐坚持的核心设计：

- 多工作区是多 instance actor，不是多份共享上下文。
- 通讯单位是 envelope，不是 transcript。
- Broker 管跨 instance future 和调度，`WorkspaceCollaborationCoordinator` 管资源事实源。
- 默认委托是在目标 workspace 下派隔离子 agent，不打断目标主线程——这同时是 wait-for 图稀疏、死锁罕见的结构性前提。
- 结果只在 turn 边界整合，不 push 进活跃 turn。
- 活性优先于脆性：等待即让槽、lease 定序、超时级联取消、无开放式等待（§4.4）。长链路真正的杀手是静默死锁/泄漏，不只是超时。
- Debug 面板必须按 crew / instance / run / envelope 作用域重设计；现有单 session debug 只能作为选中 lane 的详情视图。
- Phase 1 只做双项目只读委托，把 target root/toolspace 这条最危险的链路先跑实。

这条路线比原方案少一些“公司/OS”隐喻，但更贴近当前 VelarOS 的真实边界，也更适合作为下一步实现计划。
