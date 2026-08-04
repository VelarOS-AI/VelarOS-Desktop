# Kernel 可观测性架构（执行 span 账本）

> 状态：现行设计文档。授权锚点 = [kernel-contract.md](./kernel-contract.md) §11「可观测性重构（2026-07-24
> 用户裁决）」+ §14「脊柱 = 会话账本 + 执行账本」。本文记录 agent 执行可观测性从散落通道收敛为
> **kernel observability 域的一个 span 模型 + 一条 append-only 执行账本（旁账本）** 的设计、六裁决结论、
> 与分阶段规划。**阶段 B（生产接线 + wire 契约 + 落仓）已完成**；未做的收敛/退役统一标注「阶段 C」。
>
> 边界分歧以 [kernel-contract.md](./kernel-contract.md) 为准；本文未覆盖的新判决须先并入宪章再落地。
>
> 包位置提醒：`@velaros-ai/agent`、`@velaros-ai/core` 住 **VelarOS-Platform 单仓**
> （`../VelarOS-Platform/packages/{agent,core}`）；下文 `packages/**` 路径指该仓内结构。
> observability 契约的真身是 **`@velaros-ai/agent/protocol/observability`**
> （`packages/agent/src/protocol/observability.ts`），**不在 `@velaros-ai/core` 的 kernel protocol 面**。

---

## 0. 一句话判决

agent 执行的可观测数据从 **散落的多条通道**（renderer 会话记录环形缓冲 / 主进程内存 / 独立 JSONL 文件树）
收敛为 **一个 `ExecutionSpan` 模型 + 一条执行账本（旁账本，与会话账本并列成脊柱）**。span 覆盖
`run/turn/model/tool/memory/policy` 六类、带 `token/cost/latency` 指标；三消费面（get_debug / agent-lab /
未来 UI 执行时间线）终局改读同一账本。**span 数据契约作为独立 schema 追加进 `@velaros-ai/agent/protocol`，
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
| C9 | agent-lab 全量归档 = `get_debug{full}` 的磁盘包装 | `@velaros-ai/agent-lab` 的 Velar Hooks Driver | `artifacts/agent-lab/<jobId>/<runId>/report.json` | 包内 report / statistics / certification | 消费者不改，随 C8 重定向自动受益（阶段 C） |
| C10 | `SessionLedgerReadAssembler` 遥测（drift 计数器） | `chat/ledger/SessionLedgerReadAssembler` | 内存计数器 | get_debug `ledgerRead` | **收敛** → policy/diagnostic span（阶段 C） |

**三大重叠面（同一事实被多算/多带）**：①C8/C9 是 C1 的磁盘冻结，同一 `turnContexts` 事实存三份；
②token/char 事实算 2~4 遍（`systemPromptChars`×2、tool-schema token×4、成本 provider 侧与客户端重算两份）；
③两套「ledger」名撞义（C4 run-plan ledger、C5 replay、会话账本、预算 ledger）storage/schema 全不共享。
收敛后 span 账本成为唯一「执行事实之家」，其余降级为派生视图。

---

## 2. span 模型

### 2.1 形状（契约单源 = `@velaros-ai/agent/protocol`）

判别联合 `ExecutionSpan`（判别字段 `category`，贴 `SessionEntrySchema` 的 `type` 惯例），六变体：

- **结构容器**：`run`（一次执行的根，`rootInputId`）/ `turn`（一次 provider 生成回合，`turn/roleId/model`）。
- **四观测面**（宪章 §11）：`model`（provider 请求，`provider/model/requestFingerprint/finishReason`）/
  `tool`（工具调用，`toolCallId/toolName/toolCategoryId/errorCode`）/ `memory`（召回采集，`operation/ref/found`）/
  `policy`（控制/审批决策，`source/action/reason` —— 直接收编 `ControlPlaneLedgerEntry` 形状）。
- **公共字段**：`spanId` + `parentSpanId`（树形指针，与会话树 `parentId` 同构）+ `runId` + `sessionId` + `name`
  + `startedAt/endedAt` + `status`(ok|error|aborted) + `metrics{latencyMs,tokensIn,tokensOut,costUsd}`
  （宪章 §11 四指标，缺席一律 `null`，宪章 §12.6）。
- **只落已完成 span**：进行中 span 驻 recorder 内存，收敛才组装 + `ExecutionSpanSchema.parse` + 落盘。读侧无半态。

契约定义在 `@velaros-ai/agent/protocol` 的 `observability.ts`（真身
`../VelarOS-Platform/packages/agent/src/protocol/observability.ts`；`z.strictObject` + `z.discriminatedUnion('category')`，
与同目录 `session.ts` 的 `SessionEntrySchema` **并列独立、纯追加**）；实现域 `packages/agent/src/kernel/observability/`
的装配件直引其门面，不本地再定义（单源契约）。协议快照锁原 `check:schemas` 防线④在**本仓已退役**
（2026-07-24 B2），改由 Platform 仓自持基线（`baselines/kernel/kernel-wire-schema-snapshot.json`）。
**已裁的欠账（2026-07-30 主控）**：Platform 的 `check:schemas` 只覆盖 `@velaros-ai/core` 的 kernel wire 面；
observability 契约随并仓迁入 `@velaros-ai/agent/protocol` 后**不在任何快照覆盖内**。
**裁决：该补，且属工程批不属文档批。** 落点=Platform `scripts/agent/` 下比照 kernel 那条建 agent 面
快照锁，把 `ExecutionSpanSchema` 一族纳入基线（`baselines/agent/`）。
**为什么必须补**：span 是**落盘格式**——读侧(调试面板/账本回放)按它解析历史文件，schema 悄悄变形
不会在编译期报错，只会让旧账本读不出来或读出错值，而这类损坏往往在需要排查线上问题时才发现。
kernel wire 面当初立快照锁就是这个理由，agent 面同理。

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

- **Ring0（执行微核）**：仅 **span 数据契约**（`ExecutionSpan` schema，在 `@velaros-ai/agent/protocol`）+ **产 span 的接缝**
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
`packages/agent/src/kernel/observability/` 立住 span 模型 + recorder + 旁账本写入器 + 树投影，证明
「工具调用 span 从执行侧发出 → 旁账本落盘 → 读回装配 span 树」链路可行（往返字节保真 / 崩溃尾行容忍 /
孤儿容忍 / 双收敛守卫）。

### 阶段 B（已完成）—— 生产接线 + wire 契约 + 落仓

1. **wire 契约**：协议 observability 门面（当时名 `kernel-protocol/src/observability.ts`，并仓后真身
   `packages/agent/src/protocol/observability.ts`）新增 `ExecutionSpanSchema` 及六变体（与 `SessionEntrySchema`
   并列独立、纯追加，不动 `session.ts`）；当时注册进 `schema-snapshot.ts`，重生 dist 快照 + 定向更新彼时的
   `baselines/kernel-protocol-schema-snapshot.json`（纯增 8 条，protocolVersion 不变，其他条目不动）——
   该基线文件路径**已随并仓作废**，现基线在 `../VelarOS-Platform/baselines/kernel/kernel-wire-schema-snapshot.json`。
   Agent 主干 observability 装配件改为直引协议门面（单源契约，删除本地 `execution-span.ts` 定义）。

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

   缺省 no-op：端口缺席时 SoloLoop/ToolExecutor 不产任何 span，现有行为逐字节不变（web 桥 `ToolContractExecutionFacade` /
   子 Agent `QueryLoop` 不装工厂 = 零观测零付费）。

3. **C2 修法（D5）**：span 模型下 usage 挂在 SoloLoop 每轮**确定的 turn 的 model span** 上（`beginModelSpan` 在
   turn-start 开、provider 回合收敛时 `end` 补 usage），单一收敛点、永不 null turn。旧 renderer `usageTelemetry`
   遥测通道（`QueryTurn` 的 `turn:null` 是子 Agent 无界面轮次轴的既有语义）**不动**——C2 的结构性修复是新观测层
   提供了双通道所缺的「确定 turn 的单一 usage 之家」，legacy 通道随会话权威搬迁在阶段 C 退役。

4. **宿主挂载**：`apps/desktop/src/main/execution/Runtime.ts`（`createExecutionRuntime`）装配
   `LedgerExecutionSpanScopeFactory`（`resolveLedgerPath` = `storagePathService.getExecutionSpanLedgerPath`，
   数据根下 `storage/chat/execution-spans/` 与会话账本 `ledger/` 平行分区），注入 `SoloStreamLoop`；dispose 时
   `close()` 排空句柄。`ChatLedgerMirror` 不动。

### 阶段 C·片 1（已完成）—— span 富化 + get_debug 观测面重定向

1. **model/tool span 富化**：主 Agent 的 model span 收敛点补齐 `tokensOut`/`costUsd`/`finishReason`/
   `requestFingerprint` 四字段，tool span 补 `toolCategoryId`。**均无协议 schema 追加**——阶段 B 已在
   `ModelSpanSchema`（finishReason/requestFingerprint + metrics.tokensOut/costUsd）与 `ToolSpanSchema`
   （toolCategoryId）里预置了字段位，本片只是把值填上（`check:schemas` protocol v1 不变，基线零动）。
   - **来源与回传通道**：四个 model 富化字段在 provider 回合收敛时从 `StreamConsumer` 的 stream
     diagnostics（outputTokens/costUsd/finishReasons）+ 请求指纹（`ProviderRequestFingerprint.id`）取出，
     经 `StreamConsumerTurnState` → `StreamTurnResult` 交回 SoloLoop，与既有 `inputTokens` **同源同通道**
     挂到确定 turn 的 model span（D5）。`ModelSpanOutcome` 增 `requestFingerprint`（指纹回合后才可知，
     open 置 null、收敛 patch 补上）。**实现取舍**：蓝图原写「从 `ProviderTurnSnapshot` 取」，实测
     snapshot 只带 outputTokens+fingerprint、不带 cost/finishReason，且其发射时序在工具轮由 executor 收口
     较绕；改走 `StreamTurnResult`（既有 inputTokens 的同一收敛载体，四字段全在 diagnostics 单源），更贴
     「code like one author」。语义等价（都是该 provider 回合的结果摘要）。
   - **tool span `toolCategoryId`**：`ToolExecutor.runOne` 开 span 时经 `executionPolicy.getToolCategoryId`
     查注册表（未知 null）。
2. **get_debug 重定向（片 1 形态：additive + 数据源标注 + legacy fallback）**：新增纯投影
   `projectExecutionSpanDebug`（observability 域，span 树 → 与 get_debug turns **形状字段对齐**的逐轮记录，
   附 span 独有执行指标；full 带 tools/memory/policy 明细）。`handleLoadSessionDebug` 读执行 span 旁账本
   （`getExecutionSpanLedgerPath` → `readSpanLedgerFile`），账本非空则挂 `executionSpans` 投影并标
   `source:'spans'`；账本缺失/空/损坏回落 legacy 通道标 `source:'legacy'`（best-effort try/catch，只读调试
   面绝不因观测账本异常崩）。**为何 additive 而非整段替换 `turns`**：span 账本刻意不复制 provider 转录
   （§2.2），而 agent-lab/hooks 现读 `turns[].messages[]` 逐工具调用（转录内容）——直接把 `turns` 改读
   span 会丢转录、违「消费者零改」。故片 1 保 legacy `turns` 作转录权威 + 数据源标注供真机双源核对；
   `turns` 整段迁到 span（转录移 D3 prompt 审计侧信道）是**片 2+**。
3. **验证仪器**：`scratchpad/verify-span-enrichment.mjs`（31/31）——真实 `LedgerExecutionSpanScopeFactory`
   经精确 verb 序列驱动 → 富化字段落盘读回字节保真 + `projectExecutionSpanDebug` 构造级驱动断言与 legacy
   形状字段对齐、富化指标承载、full 明细、limit 尾窗、legacy fallback 语义。

### 阶段 C·片 2（已完成）—— 子 Agent 独立 run span 接线

**用户 2026-07-24 签字裁决**：子 Agent「无界面轮次轴」的 span 语义 = 每个子 Agent 一个**独立顶层 run span**
（新 runId、`parentSpanId:null`、落父会话**同一** span 账本、靠 sessionId 与父关联，**不**嵌父 dispatch tool
span——那需 scope 穿过 dispatcher，耦合更重）。复用现 run/turn/model/tool 模型逐字节，与 §2.3「一会话多次 run
追加同文件」天然吻合。

1. **QueryLoop 构造注入 `ExecutionSpanScopeFactory`**（缺省 no-op 不变）：每次子 Agent 委派 = 一个 run span，
   下辖本子 Agent 每轮 turn/model span；`turn:null` 的旧用量遥测语义不动，**span 侧永远有确定 turn**（子 Agent
   自己的轮计数轴 turn=1,2,…）。各终止分支就近收敛 run/turn/model span（ok/error/aborted，对齐 SoloLoop 的
   逐分支收敛风格，非单 try/catch 包裹）。宿主 `Runtime.ts` 把与主 Agent 同一个 `executionSpanScopeFactory`
   注入 QueryLoop（子 Agent span 落父会话同一账本）。
2. **QueryTurn 非流式 usage 接线到 model span**：`QueryTurnResult` 补 outputTokens/costUsd/finishReason/
   requestFingerprint（与 `StreamTurnResult` 同款，从 stream diagnostics + 请求指纹取），QueryLoop 挂到子 Agent
   本确定 turn 的 model span。**嵌套控制工具（dispatch 链）span 接线同款语义**：QueryTurn 的 ToolExecutor 收
   `toolSpanOpener`（QueryLoop 每轮注入 turn scope），令子 Agent 本轮内所有工具（含控制工具）产 tool span 挂在
   子 Agent 自己的 turn 下；父侧 dispatch 工具的 tool span 仍留在父 run 树（片 1 已产），父/子靠 sessionId 关联。
3. **run span 可辨识标注（schema 纯追加可选）**：`RunSpanSchema` 追加 `agentName`（子 Agent 身份/角色，主 Agent
   根 run 用 null）+ `dispatchSource`（派发来源父角色，主 Agent 用 null）两个 `nullable` 字段。**纯追加、
   protocolVersion 不变（v1）**；当时的 `check:schemas` 快照 + `baselines/kernel-protocol-schema-snapshot.json`
   定向重生（仅 `RunSpan` + `ExecutionSpan` 两条 entry 变，纯增，browser 面零动）——该门与基线路径今已作废，见 §2.1。get_debug 投影的 `ExecutionSpanDebugRun`
   随之带 agentName/dispatchSource，逐轮投影补 `runId` 令摊平 turns 归属回 run（父/子可辨识）。
4. **验证仪器**：`scratchpad/verify-span-subagent.mjs`（28/28）——父会话一次 dispatch 两子 Agent → 同文件三棵
   run 树（父1子2）落盘读回，断言三 run 独立顶层/共享 sessionId/agentName·dispatchSource 可辨识、子树 model/tool
   span 挂各自子 Agent turn（parentSpanId + runId 归属）、子 model span 富化四字段、`projectExecutionSpanDebug`
   三 run 可辨识 + turns 靠 runId 归属、no-op 端口零 span 回归。

### 阶段 C·片 3（已完成）—— D3 prompt 审计侧信道 + D4 outcome 回学镜像

1. **D3 prompt 审计侧信道**：turn/model span **只留指标 + 请求指纹**保持轻/高频；系统提示词全文 /
   promptSegments / recalledMemories 这类**重内容**落**独立侧信道文件**（`prompt-audit.ts` 的
   `PromptAuditLedger`，数据根 `execution-spans/<sessionId>.prompts.jsonl`，与 span 账本物理平行、更重），
   span 用 `requestFingerprint` 横向关联回本审计记录。写路径 = TurnSpanScope 新增 `recordPromptAudit`
   （SoloLoop 在 model span 收敛点带 systemPrompt/promptSegments/recalledMemories 调用；QueryLoop 子 Agent
   带 systemPrompt、其余空数组），失败隔离同款（吞异常不伤主路），端口缺席（`resolvePromptAuditPath` 未装）
   时 no-op。**铁律落实**：审计侧信道**绝不进会话账本**，且 span 账本里无提示词全文（探针断言）。get_debug
   **full 档**按 fingerprint 关联带出 `turns[].promptAudit`（Service 读 sidecar → `projectExecutionSpanDebug`
   的 `promptAudit` 入参；sidecar 缺失/损坏 best-effort 缺席，fallback 语义）。记录是**本地运行时形状、不进
   wire**（不注册协议快照）。**脱敏裁决点（先保守）**：提示词全文可能含密钥态内容——当前
   **全文原样落盘**，因访问面只有**本机 debug**（get_debug/agent-lab 均本地文件不出机）；若将来审计文件要
   出机，按 memory `Sanitizer` 同源思路加密钥态裁剪层——列为片 4+ 裁决点。
2. **D4 outcome 回学镜像**：注意力 outcome 回学的**运行时 LRU 机制零动**（内存 `OutcomeRecorder` 仍是
   回学权威）；另旁路镜像成 **memory span 只写不读**求持久可审计。`ContextAttentionSessionRegistry`
   新增 `setOutcomeMirror`（晚绑，避 config/execution 装配重排）+ 在 `recordRecallOutcome` 后 best-effort
   调用（吞异常不伤回学热路径）；宿主把 `LedgerExecutionSpanScopeFactory.recordAttentionOutcomeMirror`
   接上——把 block outcome 写成会话级 memory span（`parentSpanId:null`、稳定伪 runId `attention-outcome`、
   `operation:'recall'`、`ref=blockId`、`found`、新字段 `retainedUtility`）落**同一会话执行账本**。get_debug
   投影新增 top-level `attentionOutcomes`（会话级 memory span，与 turn 子 memory span 区分）。
3. **schema 追加面**：`MemorySpanSchema` 追加 `retainedUtility`（`z.number().nullable()`，纯追加可选，仅
   outcome 镜像有值）。**protocolVersion 不变（v1）**；当时的快照 + baseline 定向重生（仅 `MemorySpan` +
   `ExecutionSpan` 两条 entry 变，纯增，browser 面零动）。prompt 审计记录**不进 wire**（本地侧信道形状）。
4. **验证仪器**：`scratchpad/verify-span-audit-mirror.mjs`（29/29）——D3 prompt 侧信道落盘读回字节保真 +
   fingerprint 关联 model span + full 投影按指纹挂 promptAudit + compact/fallback/no-op；D4 镜像 span 落盘
   （parentSpanId=null / ref / found / retainedUtility）+ `attentionOutcomes` 投影 + registry 端到端
   （writeSessionActions→recordRecallOutcome→镜像 sink 一次 + LRU 内存权威不动）。

### 阶段 C·片 4+（未做，剩余清单，退役面耦合 WS2）

- **`turns` 整段迁 span + 旧持久化家退役**：`turns` 从 legacy `session.turnContexts` 整段改读 span 投影
  （片 3 的 D3 侧信道已补重内容，此步把 `turns` 主源切到 span+prompt-audit，legacy 退役）；拆除
  `session.turnContexts` / `session.runtime.usageTelemetry` 环形缓冲、C4 载荷搭车、C10 临时计数器；renderer
  降级为 span 事件订阅客户端。红队实证的重复算（`systemPromptChars`×2、tool-schema token×4、成本两算）一并
  单源化。
- **legacy usageTelemetry 通道退役**：随 renderer 会话权威搬迁（WS2）拆除双通道，客户端成本重算降级为兜底。
- **D3 脱敏层**（裁决点）：审计文件若要出机，按 memory `Sanitizer` 同源加密钥态裁剪。
- **C5 replay 离线 CLI 改读账本投影**；**C7 StreamSnapshots 持久重放侧靠账本补位**。
- **保留/轮转策略**：对齐 C5 的 2MB/24 文件先例给执行账本 + prompt 审计侧信道接裁剪轮转。
- **UI 执行时间线**（Ring3）：`@velaros-ai/ui/conversation` 组装件读 span 树渲染时间线，走壳层沙箱边界。

---

## 5. 验证仪器

- **构造级探针**（`scratchpad/verify-span-production-wiring.mjs`，30/30）：真实生产对象
  `LedgerExecutionSpanScopeFactory` 经 SoloLoop + ToolExecutor 的精确 verb 序列驱动 → 旁账本落盘 → 读回装配树
  → 断言 tool/turn/model span 父子关联正确、model span 挂确定 turn 带 usage、失败 tool span 带 errorCode、
  同会话多 run 追加同文件按 runId 切分、no-op 端口零写盘。
- **阶段 A 切片**（`scratchpad/verify-span-slice.mjs`，21/21）：recorder/ledger/tree 往返 + 崩溃安全 + 孤儿容忍。
- **阶段 C 片 1 富化 + get_debug 适配**（`scratchpad/verify-span-enrichment.mjs`，31/31）：富化四字段 +
  toolCategoryId 落盘读回字节保真；`projectExecutionSpanDebug` 与 legacy turns 形状字段对齐、富化指标承载、
  full 明细、limit 尾窗、legacy fallback。
- **阶段 C 片 2 子 Agent run 接线**（`scratchpad/verify-span-subagent.mjs`，28/28）：父会话一次 dispatch 两
  子 Agent → 同文件三棵 run 树（父1子2）；三 run 独立顶层/共享 sessionId、agentName·dispatchSource 可辨识、
  子树 model/tool span 挂各自子 Agent turn、子 model span 富化四字段、投影三 run 归属、no-op 零 span。
- **阶段 C 片 3 D3+D4**（`scratchpad/verify-span-audit-mirror.mjs`，29/29）：D3 prompt 侧信道落盘读回字节
  保真 + fingerprint 关联 + full 投影挂 promptAudit + compact/fallback/no-op + 铁律（全文不进 span 账本）；
  D4 镜像 memory span（parentSpanId=null/ref/found/retainedUtility）+ attentionOutcomes 投影 + registry 端到端。
- **协议快照锁**：本仓 `check:schemas` 防线④已退役；快照锁归 Platform 仓自持
  （`bun run --cwd ../VelarOS-Platform check:schemas` 比对 `baselines/kernel/kernel-wire-schema-snapshot.json`）。
  该快照当前只覆盖 `@velaros-ai/core` 的 kernel wire 面，**span 契约不在其覆盖内**（见 §2.1 注意）。
- span 账本消费面的行为门（friction / agent-lab）在 get_debug `turns` 整段迁 span（片 4+，退役面耦合 WS2）
  完成后接入；片 1 的 additive `executionSpans` 段（片 3 起 full 档带 promptAudit）已随 get_debug 归档自动被
  agent-lab 捕获，可先做双源核对。
