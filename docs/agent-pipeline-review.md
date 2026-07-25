# Agent 执行链路 Review

> 日期：2026-06-12
> 范围：`packages/agent-runtime/src/agent/**`（从用户消息进入到模型输出的完整执行骨架），约 23,100 行。
> 方法：先理清主链路与子代理链路的分层，再找重复逻辑 / 上帝类 / 分层穿透。结论标注确定性。

---

## 0. 链路骨架（核实后的实际结构）

```
apps/desktop/src/main/execution/Runtime.ts
  ├─ 主聊天： SoloStreamLoop ──── 每轮 ─→ StreamTurn ─→ ProviderRequestCompiler ─→ 模型(流式)
  │                              └─ prepareSoloRunPlanForTurn (SoloRunPlanPreparer)
  └─ 子代理： SubAgentDispatcher ─→ QueryLoop ─→ QueryTurn ─→ ProviderRequestCompiler ─→ 模型
                                  └─ AgentRunPlanner(三阶段) ─┐
                                                              ├─ 共享 agentRunPlanComposer
  prepareSoloRunPlanForTurn ───────────────────────────────┘
```

**分层总体是健康的**：两条链路（主聊天 stream / 子代理 query）共享底层 `agentRunPlanComposer`、`ProviderRequestCompiler`、`ContextSemanticSummarizer`、history helpers。我一度怀疑"主链路与子代理各有一套 run-plan 实现"，核实后**证伪** —— 两者都调用同一个 `agentRunPlanComposer.build()`，只是 wrapper 不同（主链路有流式特殊处理）。这是正确的复用。

问题不在分层骨架，在两个具体的"厚 wrapper"和一个上帝类。

---

## 1.【确定·中高】Turn 层复制粘贴：StreamTurn 与 QueryTurn

`StreamTurn`（468 行）与 `QueryTurn`（617 行）是两条链路各自的"turn 执行器"，但它们有一批**逐字/近似重复**的私有方法：

| 方法 | StreamTurn | QueryTurn | 差异 |
|---|---|---|---|
| `estimateSerializedChars` | 407 | 516 | **逐字相同**（含 catch 日志文案） |
| `resolveProviderToolNames` | 344 | 477 | 近似（仅 optional/required 入参签名不同） |
| `resolveToolSchemaChars` | 365 | 486 | 近似 |
| `assertProviderRequestAllowed` | 418 | 527 | 近似 |
| `emitContextUsageEstimate` | 446 | 555 | 近似 |
| `buildToolPayloadRefs` | 392 | 462 | 近似 |
| 字段 `requestCompiler` / `connectionRetryHelper` / `log` | ✓ | ✓ | 各自 new |

这些都是"把一个 turn 组装成 provider 请求"的辅助逻辑，与流式/非流式无关。当前每改一处（比如调整 tool schema 字符估算、上下文用量上报口径）都要改两个文件，且已经出现漂移风险（`resolveProviderToolNames` 一个返回 `string[]|undefined` 一个返回 `string[]`，行为已经不完全一致）。

**建议**：抽 `ProviderTurnRequestHelper`（或并入已共享的 `ProviderRequestCompiler`）承载这 6 个方法；StreamTurn/QueryTurn 只保留各自真正不同的部分（流式消费 vs 一次性结果）。预计两个文件各减 100~150 行，且消除漂移源。

## 2.【确定·高】CodingSessionTracker 是上帝类

`CodingSessionTracker.ts` 1,461 行、单类 **105 个方法**、约 30 个可变状态字段，混了至少 7 个互不相关的关注点：

| 关注点 | 代表字段 |
|---|---|
| 工作区版本/巡检/验证跟踪 | `editVersion` `lastInspectionVersion` `latestVerificationStatus` `consecutiveVerificationFailures` |
| 工具类别启用 + 租约 | `enabledToolCategories` `activeToolCategories` `toolNameLeaseTurns` `currentToolLeaseTurn` |
| 遥测计数 | `toolReplaceCallCount` `dedupeHitCount` `invisibleToolCallCount` `confirmCardCount` |
| turn planning 快照/遥测 | `recentTurnPlanningTelemetry` `lastTurnPlanningTelemetry` |
| prompt features | `enabledPromptFeatures` `promptFeaturePolicy` |
| run/surface profile + thinking depth | `activeRunProfile` `activeToolSurfaceProfile` `thinkingDepth` |
| 工具去重 + 编辑结果 | `toolCallDeduper` `editResultHelper` |

它实质是"会话的中央可变状态总线"，名字叫 Tracker 但承担了远超跟踪的职责。后果：① 任何子系统改状态都要穿过它，是测试与并发推理的难点；② 105 个方法的类没有人能完整持有心智模型；③ 它正是工具层/参数瘦身每次都要回来改的那个文件（遥测计数 4 个字段就是这轮新加的）。

**建议**：按关注点拆分委托对象（`WorkspaceVerificationTracker` / `ToolLeaseState` / `SessionTelemetryCounters` / `TurnPlanningJournal` / `SessionProfileState`），Tracker 退化为持有这些子状态的薄门面。这是纯结构重构，可被现有 2253 测试守护，低风险高收益。

## 3.【观察·待确认】历史/压缩文件群偏大但职责看似清晰

`sanitize.ts`(1036) / `compaction.ts`(720) / `microCompaction.ts`(285) / `LoopHistory.ts`(846) / `ContextSemanticSummarizer.ts`(269) 五个文件都涉及"历史处理"。从导出函数名看职责是分层的（sanitize=清洗 replay-unsafe / compaction=大压缩摘要 / microCompaction=工具结果预算+超大文本安全阀 / LoopHistory=循环内历史管理 / Summarizer=语义摘要），**不构成重复**。但单文件 1036/846 行偏大，建议后续单独评估 `sanitize.ts` 是否可按 message 类型拆分。未深查，列为观察项。

## 4.【良好·不动】

- 主链路/子代理共享 `agentRunPlanComposer` + `ProviderRequestCompiler` + summarizer + history helpers —— 复用正确；
- control-plane 三阶段 planner（Agent/Capability/Runtime）拆分后职责清晰，子代理消费、主链路经 composer 复用，无平行实现；
- `ContextEvidenceLedger` 压缩+可回取分离（设计债审计已表扬）。

## 5. 优先级

| # | 项 | 动作 | 量级 | 风险 |
|---|---|---|---|---|
| 1 | CodingSessionTracker 上帝类 | 按 7 关注点拆委托对象，Tracker 退为门面 | 中 | 低（纯结构，测试守护）|
| 2 | StreamTurn/QueryTurn 重复 | 抽 `ProviderTurnRequestHelper`，消除 6 方法漂移 | 小 | 低 |
| 3 | sanitize.ts 体量 | 评估按 message 类型拆分 | 小 | 低 | 观察先行 |

注：本轮未发现功能性 bug；typecheck 干净、2253 测试通过。问题集中在可维护性（上帝类 + 复制粘贴），不影响当前正确性，但两者都是"每次改动都要回来碰"的高频摩擦点，越早拆收益越大。
