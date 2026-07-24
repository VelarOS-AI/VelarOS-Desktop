# Kernel 可观测性架构（执行 span 账本）

> 状态：现行设计文档。授权锚点 = [kernel-contract.md](./kernel-contract.md) §11「可观测性重构（2026-07-24
> 用户裁决）」+ §14「脊柱 = 会话账本 + 执行账本」。本文记录 agent 执行可观测性从散落通道收敛为
> **kernel observability 域的一个 span 模型 + 一条 append-only 执行账本（旁账本）** 的设计、六裁决结论、
> 与分阶段规划。**阶段 B（生产接线 + wire 契约 + 落仓）已完成**；未做的收敛/退役统一标注「阶段 C」。
>
> 边界分歧以 [kernel-contract.md](./kernel-contract.md) 为准；本文未覆盖的新判决须先并入宪章再落地。

---

## 0. 一句话判决

agent 执行的可观测数据从 **散落的多条通道**（renderer 会话记录环形缓冲 / 主进程内存 / 独立 JSONL 文件树）
收敛为 **一个 `ExecutionSpan` 模型 + 一条执行账本（旁账本，与会话账本并列成脊柱）**。span 覆盖
`run/turn/model/tool/memory/policy` 六类、带 `token/cost/latency` 指标；三消费面（get_debug / agent-lab /
未来 UI 执行时间线）终局改读同一账本。**span 数据契约作为独立 schema 追加进 `@velaros/kernel-protocol`，
与 `SessionEntrySchema` 并列，绝不改会话 entry 类型学。**

---

## 1. 现状普查（谁写 / 谁读 / 落哪 / 重叠面）

收敛前的可观测数据散落在 10 条通道。**关键结构病症**：可观测数据的持久化家在 renderer 侧的旧会话记录
（`session.turnContexts` / `session.runtime.usageTelemetry` 环形缓冲，类型 `unknown[]`），不在账本脊柱上；
同一执行事实被算/带 2~4 遍。

| # | 通道 | 产出方 | 落哪 / 生命周期 | 消费方 | 裁决 |
|---|------|--------|---------------|--------|------|
| C1 | turn-context 调试载荷 `StreamTurnContextPayload`（角色/系统提示词/片段/可见工具/遥测/`controlPlaneLedger`；**无 token/cost**） | `SoloLoop` + `SoloLoopTelemetryBuilder` + `run-context/TurnPayload` | `turn-context` 事件 → renderer `session.turnContexts` **环形≤24**（durable 旧权威） | debug 面板、`chatContextUsage.utils` | **收敛** → turn/model/policy span + prompt 审计（阶段 C 侧信道） |
| C2 | usage 遥测 `StreamUsageTelemetryPayload`（in/out/cached/reasoning token、costUsd、finishReasons、source、confidence） | **两处**：`QueryTurn`（`turn:null`）+ `stream/Consumer`（真 `turn`） | `runtime` 事件 → `session.runtime.usageTelemetry` **环形≤200** | `tokenUsagePage.model`、`messageCostEstimate`（客户端重算）、`pet/petRealtimeUsage` | **收敛** → model span 的 metrics（D5：消 `turn:null` 双产出） |
| C3 | 压缩/用量估算 `context-compaction` / `context-usage-estimate` | `RuntimeEvents` / `ProviderTurnRequestHelper` | `runtime` 事件 → `session.runtime.*`（last-wins） | debug 面板、上下文窗指示器 | 压缩产物已进会话账本 `CompactionEntry`；估算 → turn span metric（阶段 C） |
| C4 | control-plane run-plan ledger `ControlPlaneLedgerEntry{source,action,reason}` | `AgentRunPlanner` / `AgentRunPlanLedger` | **纯内存/每回合**；搭 C1 载荷出核 | get_debug full 投影、debug 下载包 | **收敛** → policy span（source/action/reason 一一映射） |
| C5 | 注意力 replay `ContextAttentionReplayRecord{routeId,mode,budget,fingerprint,decisions[]}` | `ProviderRequestCompiler` | 磁盘 JSONL `<root>/context-replays/<sess>.jsonl`，2MB/24 文件上限 | 离线 CLI `context:replay` / `context:benchmark` | model span 子 span/attributes；离线 CLI 改读账本投影（阶段 C） |
| C6 | 注意力 outcome 回学 `ContextAttentionBlockOutcome` | `ContextRetrievalService` → `ContextAttentionSessionRegistry`（LRU 128） | **纯内存**，下一回合读回；重启即丢 | 路由 stage 自身（运行时反馈闭环） | **保留为运行时机制**；旁路镜像 memory span 只写不读（D4，阶段 C） |
| C7 | StreamSnapshots（增量 delta + 有序 `ChatStreamEvent`，带 sequence） | `StreamBridge` 旁路写 `chatStreamSnapshotStore` | **纯内存主进程**，终态后 2min TTL | `useChatStreamSnapshotRecovery`（重连/刷新重放） | **保留为实时 UI 恢复**；持久重放侧靠账本补位（阶段 C） |
| C8 | get_debug 拉取投影（compact/full turn + 治理 context + ledgerRead） | `chat/Service.handleLoadSessionDebug`（读 `session.turnContexts` 磁盘权威） | 无自有状态，现拉现投 | hook 客户端、debug 下载、agent-lab | **重定向** → 读 span 账本装配（阶段 C） |
| C9 | agent-lab 全量归档 = `get_debug{full}` 的磁盘包装 | `batteries/*.mjs` | `tools/agent-lab/runs/<id>/*.json` | `run.mjs` / `scoreboard.mjs` / `inspect.mjs` | 消费者不改，随 C8 重定向自动受益（阶段 C） |
| C10 | `SessionLedgerReadAssembler` 遥测（drift 计数器） | `chat/ledger/SessionLedgerReadAssembler` | 内存计数器 | get_debug `ledgerRead` | **收敛** → policy/diagnostic span（阶段 C） |

**三大重叠面（同一事实被多算/多带）**：①C8/C9 是 C1 的磁盘冻结，同一 `turnContexts` 事实存三份；
②token/char 事实算 2~4 遍（`systemPromptChars`×2、tool-schema token×4、成本 provider 侧与客户端重算两份）；
③两套「ledger」名撞义（C4 run-plan ledger、C5 replay、会话账本、预算 ledger）storage/schema 全不共享。
收敛后 span 账本成为唯一「执行事实之家」，其余降级为派生视图。

---

## 2. span 模型

### 2.1 形状（契约单源 = `@velaros/kernel-protocol`）

判别联合 `ExecutionSpan`（判别字段 `category`，贴 `SessionEntrySchema` 的 `type` 惯例），六变体：

- **结构容器**：`run`（一次执行的根，`rootInputId`）/ `turn`（一次 provider 生成回合，`turn/roleId/model`）。
- **四观测面**（宪章 §11）：`model`（provider 请求，`provider/model/requestFingerprint/finishReason`）/
  `tool`（工具调用，`toolCallId/toolName/toolCategoryId/errorCode`）/ `memory`（召回采集，`operation/ref/found`）/
  `policy`（控制/审批决策，`source/action/reason` —— 直接收编 `ControlPlaneLedgerEntry` 形状）。
- **公共字段**：`spanId` + `parentSpanId`（树形指针，与会话树 `parentId` 同构）+ `runId` + `sessionId` + `name`
  + `startedAt/endedAt` + `status`(ok|error|aborted) + `metrics{latencyMs,tokensIn,tokensOut,costUsd}`
  （宪章 §11 四指标，缺席一律 `null`，宪章 §12.6）。
- **只落已完成 span**：进行中 span 驻 recorder 内存，收敛才组装 + `ExecutionSpanSchema.parse` + 落盘。读侧无半态。

契约定义在 `packages/kernel-protocol/src/observability.ts`（`z.strictObject` + `z.discriminatedUnion('category')`，
与 `session.ts` 的 `SessionEntrySchema` **并列独立、纯追加**）；实现域 `packages/agent-runtime/src/kernel/observability/`
的装配件直引其门面，不本地再定义（单源契约）。协议快照锁 `check:schemas` 防线④，基线
`tools/agent-lab/baselines/kernel-protocol-schema-snapshot.json`。

### 2.2 execution span 树 vs 会话 entry 树

**两棵树，同构不同域**：
- 会话树（`SessionEntry`，`parentId`）= **上下文权威**：转录 + 治理产物，参与 provider 请求拼装，长寿命资产。
- 执行 span 树（`ExecutionSpan`，`parentSpanId`）= **可观测视图**：run→turn→{model,tool,memory,policy}，
  **不参与推理**，可裁剪、可高频、非上下文权威。
- **交叉引用不合并**：span 用 `requestFingerprint` + `sessionId` + `turn` 横向关联回会话 entry / provider 请求，
  但 span 账本不复制转录内容（避免 C8/C9 式三份重复）。压缩这类既是治理产物又是执行事件的，权威在会话账本
  `CompactionEntry`，span 侧只放引用型 span 指过去。

### 2.3 执行账本（旁账本）

宪章 §14「脊柱 = 会话账本 + 执行账本」= 两条 append-only 账本。执行账本复用会话账本的持久化纪律（规范 JSONL
键序稳定 / 尾行容忍修复 / 串行写队列 / 每条 fsync），但**独立文件、更轻**：

| | 会话账本 SessionLedger | 执行账本 ExecutionSpanLedger |
|--|----------------------|---------------------------|
| 权威性 | 上下文权威（丢了会话就废） | 观测视图（丢了不影响执行/上下文） |
| 写频率 | 每消息/治理产物 | 每 model/tool/memory/policy（高频） |
| 保留策略 | 不裁剪（长寿命资产） | 可裁剪/可轮转（对齐 C5 的 2MB/24 先例，阶段 C 接） |
| fork/branch | 有（会话分叉） | 无（观测无分叉语义） |
| 落盘布局 | `storage/chat/ledger/<sessionId>.jsonl` | `storage/chat/execution-spans/<sessionId>.jsonl`（**平行分区**） |

高频 span 挤进会话账本会（a）撑大 `buildContextEntries` 遍历与崩溃安全转录，（b）与转录抢同一条串行写队列，
（c）观测的裁剪/轮转污染「会话 entry 不修改」的不变量。分账本 = 独立保留策略 + 不危及转录完整性。

### 2.4 Ring 归属

- **Ring0（执行微核）**：仅 **span 数据契约**（`ExecutionSpan` schema，在 kernel-protocol）+ **产 span 的接缝**
  （执行三件套 / loop 的 open/end span 调用点）。接缝在核否则观测面可被旁路致盲区；但 schema 是数据形状不是实现。
- **Ring1（官方治理/装配）**：`ExecutionSpanRecorder`、`ExecutionSpanLedger`（落盘实现）、span scope 端口默认实现
  `LedgerExecutionSpanScopeFactory`、span 树投影、保留/轮转策略、get_debug 装配。web 桥零观测消费（pi 判据出核），
  故落盘/装配可切除。
- **Ring3（壳）**：渲染 span 时间线 UI（阶段 C；自带渲染需壳层沙箱边界）。

---

## 3. 六裁决结论（2026-07 用户拍板，全按蓝图推荐 + D3 加约束）

| 裁决 | 结论 |
|------|------|
| **D1 旁账本 vs 同账本** | **旁账本（独立执行账本）**——§14 明文两账本；观测高频/可裁剪/非上下文权威，混进会话账本会撑大 `buildContextEntries`、抢串行写队列、污染「会话 entry 不修改」不变量。 |
| **D2 账本粒度** | **每会话一文件** `execution-spans/<sessionId>.jsonl`，对齐 C5 replay 与 get_debug 的按会话读；run 边界靠 `runId` 字段切分，不靠文件切分（一会话多次 run 追加同文件，读时按 runId 分组）。 |
| **D3 prompt 审计落哪** | turn span **只放指标 + 指纹**；系统提示词全文 / promptSegments / recalledMemories 若要落盘**只许进旁账本侧信道**（独立 prompt-audit 文件），span 用 fingerprint 关联，**绝不进会话账本**。保持 span 账本轻/高频可轮转。 |
| **D4 outcome 回学镜像** | **保留运行时机制不动**（内存 registry 读回，避免观测账本进热路径），另旁路镜像成 memory span **只写不读**求持久可审计。 |
| **D5 C2 双产出 + turn:null** | **随收敛修**——span 模型下 usage **必挂在确定的 turn span** 上（无 null turn），双产出方合一到 model span 收敛点。 |
| **D6 触碰执行三件套时机** | 注入一个**可选 `spanRecorder?` 端口**到执行三件套 + runner，缺省 **no-op**（web 桥零观测不付费）；span 发射纯旁路，任何 span 失败不得影响执行主路。 |

---

## 4. 阶段规划与完成面

### 阶段 A（已完成）—— 薄垂直切片存在证明
`packages/agent-runtime/src/kernel/observability/` 立住 span 模型 + recorder + 旁账本写入器 + 树投影，证明
「工具调用 span 从执行侧发出 → 旁账本落盘 → 读回装配 span 树」链路可行（往返字节保真 / 崩溃尾行容忍 /
孤儿容忍 / 双收敛守卫）。

### 阶段 B（已完成）—— 生产接线 + wire 契约 + 落仓

1. **wire 契约**：`kernel-protocol/src/observability.ts` 新增 `ExecutionSpanSchema` 及六变体（与 `SessionEntrySchema`
   并列独立、纯追加，不动 `session.ts`）；注册进 `schema-snapshot.ts`；重生 dist 快照 + 定向更新
   `baselines/kernel-protocol-schema-snapshot.json`（纯增 8 条，protocolVersion 不变，其他条目不动）。
   agent-runtime observability 装配件改为直引 kernel-protocol 门面（单源契约，删除本地 `execution-span.ts` 定义）。

2. **生产接线（D6 端口纪律）**：新增生产侧 scope 端口 `execution-span-scope.ts`（`ExecutionSpanScopeFactory` →
   `RunSpanScope` → `TurnSpanScope`(含 `ToolSpanOpener`) → `ModelSpanHandle`/`ToolSpanHandle`）+ 账本落盘默认实现
   `LedgerExecutionSpanScopeFactory`（失败隔离唯一边界：每个生产侧动词内 try/catch 吞异常，调用方直呼不设防）。
   接线点（文件 × span 类别）：

   | 文件 | 产出 span | 接缝 |
   |------|-----------|------|
   | `agent/SoloLoop.ts`（runner） | `run` | `execute()` 起点 `beginRun`，各 return 分支就近 `end`（幂等首闭为准） |
   | `agent/SoloLoop.ts` | `turn` | 每轮 turn-start `beginTurn`，provider 回合收敛/异常 `end` |
   | `agent/SoloLoop.ts` | `model` | turn-start `beginModelSpan`，回合收敛挂 usage（D5：`tokensIn` 来自 `turnResult`，挂**确定 turn**，无 null turn） |
   | `tools/Executor.ts`（执行三件套） | `tool` | `runOne` 开工经注入的 `toolSpanOpener` 开 span，唯一终结点 `finalizeResult` 收敛（status/errorCode 从结果派生，收敛后置空 handle 防双闭） |

   缺省 no-op：端口缺席时 SoloLoop/ToolExecutor 不产任何 span，现有行为逐字节不变（web 桥 `KernelExecutionFacade` /
   子 Agent `QueryLoop` 不装工厂 = 零观测零付费）。

3. **C2 修法（D5）**：span 模型下 usage 挂在 SoloLoop 每轮**确定的 turn 的 model span** 上（`beginModelSpan` 在
   turn-start 开、provider 回合收敛时 `end` 补 usage），单一收敛点、永不 null turn。旧 renderer `usageTelemetry`
   遥测通道（`QueryTurn` 的 `turn:null` 是子 Agent 无界面轮次轴的既有语义）**不动**——C2 的结构性修复是新观测层
   提供了双通道所缺的「确定 turn 的单一 usage 之家」，legacy 通道随会话权威搬迁在阶段 C 退役。

4. **宿主挂载**：`apps/desktop/src/main/execution/Runtime.ts`（`createExecutionRuntime`）装配
   `LedgerExecutionSpanScopeFactory`（`resolveLedgerPath` = `storagePathService.getExecutionSpanLedgerPath`，
   数据根下 `storage/chat/execution-spans/` 与会话账本 `ledger/` 平行分区），注入 `SoloStreamLoop`；dispose 时
   `close()` 排空句柄。`ChatLedgerMirror` 不动。

### 阶段 C（未做，剩余清单）

- **get_debug 重定向**：`handleLoadSessionDebug` 从读 `session.turnContexts` 改读 span 账本 → `buildExecutionSpanTree`
  → 投影 compact/full；agent-lab 消费者零改随之受益。
- **旧持久化家退役**：拆除 `session.turnContexts` / `session.runtime.usageTelemetry` 环形缓冲、C4 载荷搭车、
  C10 临时计数器；renderer 降级为 span 事件订阅客户端。红队实证的重复算（`systemPromptChars`×2、tool-schema
  token×4、成本两算）一并单源化。
- **legacy usageTelemetry 通道退役**：随 renderer 会话权威搬迁（WS2）拆除双通道，客户端成本重算降级为兜底。
- **富化 model/tool span**：outputTokens/costUsd/finishReason/requestFingerprint 从 `ProviderTurnSnapshot` 源接
  （现 SoloLoop 仅拿到 `inputTokens`）；tool span `toolCategoryId` 从注册表补；子 Agent（QueryLoop）与嵌套控制工具
  的 span 接线。
- **D3 prompt 审计侧信道**：系统提示词全文 / promptSegments 落独立 prompt-audit 文件，span 用 fingerprint 关联。
- **D4 outcome 回学镜像**：旁路镜像 memory span（只写不读）。
- **C5 replay 离线 CLI 改读账本投影**；**C7 StreamSnapshots 持久重放侧靠账本补位**。
- **保留/轮转策略**：对齐 C5 的 2MB/24 文件先例给执行账本接裁剪轮转。
- **UI 执行时间线**（Ring3）：conversation-ui/@velaros/ui 组装件读 span 树渲染时间线，走壳层沙箱边界。

---

## 5. 验证仪器

- **构造级探针**（`scratchpad/verify-span-production-wiring.mjs`，30/30）：真实生产对象
  `LedgerExecutionSpanScopeFactory` 经 SoloLoop + ToolExecutor 的精确 verb 序列驱动 → 旁账本落盘 → 读回装配树
  → 断言 tool/turn/model span 父子关联正确、model span 挂确定 turn 带 usage、失败 tool span 带 errorCode、
  同会话多 run 追加同文件按 runId 切分、no-op 端口零写盘。
- **阶段 A 切片**（`scratchpad/verify-span-slice.mjs`，21/21）：recorder/ledger/tree 往返 + 崩溃安全 + 孤儿容忍。
- **协议快照锁**：`check:schemas` 防线④ 对 `baselines/kernel-protocol-schema-snapshot.json` 保形。
- span 账本消费面的行为门（friction / agent-lab）在 get_debug 重定向（阶段 C）完成后接入。
