# 上下文治理：现状审计与验证优化计划

> 2026-07-30 由 8 路代码侦查 + 定点核实产出。
> **后续裁决（同日）：不在 v1 机制堆上修补——重造为 v2 驻留账本，见
> [context-governance-v2-design.md](./context-governance-v2-design.md)（权威蓝图）。**
> 本文档保留价值：§2 v1 机制底账（v2 生死簿的依据与历史基线）、§5 度量设计（v2 沿用）；
> §6 路线图已被 v2 设计 §8 实施序取代。

## 1. 结论先行

- **机制链是真实且接线的**，不是空架子：压缩、注意力路由、句柄化/蒸馏折叠、转交、回合上下文
  五大族全部可从执行链路到达（详见 §2 底账）。
- **但有效性完全未验证**：所有阈值均为手拍（80/50/35/0.75/6/20/280K/24K…），没有任何一个
  经过实验校准；现有 agent-lab journey-context 电池是**冒烟测试**（不炸=过），不是**测量仪器**
  （好多少=数据）。
- **LLM 已参与压缩，且默认用主模型**：`contextSummarizer` 默认 `provider:'chat-config'` →
  语义摘要回落主聊天模型（`ContextViewCompactionService.resolveSemanticSummary`，锚点验证
  拒收则回落规则式 6 字段摘要）。这既是成本问题（最贵的模型干杂活）也是实验机会（摘要器
  分档是现成的自变量）。
- **outcome 回学断链**：注意力路由的 outcome observer 已接线，但 execution-spans 落盘目录
  为空——「路由决策 → 后果 → 学习」的闭环没有闭上。
- **离线实验资产已存在**：context-replays JSONL（每会话路由决策全记录）+ `bun context:replay`
  / `context:benchmark`——可以做**零 app 成本**的离线反事实实验，这是压低实验开销的关键。

## 2. 机制底账（审计时点）

| 机制族       | 核心实现                                                                   | 接线        | LLM 参与                                                               | 关键旋钮（手拍值）                                                    | 可用作测量的遥测                                                                                                                              |
| ------------ | -------------------------------------------------------------------------- | ----------- | ---------------------------------------------------------------------- | --------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| 触发水位     | `useChatContextCompaction.ts`（renderer 监视→IPC）                         | ✅          | —                                                                      | 触发=80%，高水位=50%                                                  | `contextCompaction.{status,timestamps,error}`                                                                                                 |
| 历史压缩     | `ContextViewCompactionService.ts` + kernel `history/compaction.ts`         | ✅          | **语义摘要默认走主模型**，锚点验证拒收回落规则摘要                     | 目标=50%，minKeep=2→1→0，passes≤6，摘要≤3200字                        | `estimatedBefore/After`、`removedMessages`、`semanticSummaryDiagnostic`（applied/rejected/not_smaller/failed/not_configured）、`debugTrace[]` |
| 微压缩       | kernel `history/microCompaction.ts`（会话切片内工具结果折叠）              | ✅          | —（distill 边界由主模型自声明）                                        | 每切片保 6 条、摘录 400 字                                            | `compactedCount`、`changedMessages`                                                                                                           |
| 聚合预算     | kernel `history/sanitize.js`                                               | ✅          | —                                                                      | 总预算 280K 字符、保护近 20 条、浏览器快照每工具留 1                  | `HistorySanitize` 日志（truncatedCount/bytesSaved）                                                                                           |
| 三层截断     | `toolResultSerialization.ts`（model/recall/display 三档）                  | ✅          | —                                                                      | model 32K/2K/400 · recall 400K/16K/5000 · display 60K（另见 §4 坑 8） | `__truncated`、分页 `jsonPath+nextOffset`                                                                                                     |
| 蒸馏折叠     | kernel `ContextDistillation.ts` + `context:distill` 工具                   | ✅          | **主模型自声明消化边界**                                               | 投影阈值 24K 字符                                                     | 检索索引诊断（召回命中/展开）                                                                                                                 |
| 检索句柄     | kernel `ContextRetrievalPlanner.ts` + `context:recall`                     | ✅          | —                                                                      | 按会话 JSONL 分片、mtime 失效重建                                     | 查询 trace（归一 query/top-score/match-reasons）                                                                                              |
| 注意力路由   | kernel `ContextAttentionRouter.ts`；壳侧 `ContextAttentionReplayWiring.ts` | ✅          | —（机械打分）                                                          | replay 保留 24 文件×2MB                                               | **replay JSONL 全量决策**（现存 570 条：skip 8700/inline 5383/retain 360/summarize 35/handle 21 动作分布）                                    |
| outcome 回学 | `Runtime.ts` outcome observer → execution-spans                            | ⚠️ **断链** | —                                                                      | —                                                                     | 应写 `execution-spans/<sessionId>.jsonl`，目录实测为空                                                                                        |
| 转交         | `handoffSuggestion.pure.ts` + `useChatHandoffSuggestion.ts`                | ✅          | **辅助模型写简报**（`summarizeSessionForHandoff`，失败回落确定性模板） | 压后压力≥35% + runway 萎缩(×0.75) + 代数≥2；seed TTL 5min             | `handoffSuggestion.{runwaySamples,lastCompactionAfterPercent,compactionGenerations}`                                                          |
| 回合上下文   | `turncontext/FanIn.ts` 六源（文档称八源，见坑 6）                          | ✅          | 记忆召回=嵌入检索+回合开始辅助模型严格筛选（异步注入）                 | delta 上限 12、锚点心跳 10 轮                                         | **零遥测**（见坑 6）                                                                                                                          |
| 证据账本     | kernel `ContextEvidenceLedger.ts`（置顶证据入压缩视图）                    | ✅          | —                                                                      | 内联≤14K/24 条/摘录 900 字                                            | reconcile 日志 + debugTrace                                                                                                                   |

LLM 参与总图：**压缩摘要=主模型（默认）→ 候选优化点；转交简报=辅助模型；蒸馏边界=主模型自声明；
记忆召回=嵌入（工具路径已去 LLM 化）+ 辅助模型回合筛选。** 路由与截断纯机械。

## 3. 现有测量能力 vs 缺口

已有（练习场重做后住在 `@velaros-ai/agent-lab` + 本仓 `src/devtools/agent-lab/`，见 [agent-lab.md](./agent-lab.md)）：

- `desktop-context-boundary` 连续旅程：截断诚实 / 召回分页 / 堆料压缩 / 压缩后单针 / 转交布防。
- 包内 detector 库的异常探测器（compaction-stuck/failed、context-estimate-sanity、tool-retry-loop…），由 `desktop-storage-integrity` 判据在末 leg 消费。
- 包内 statistics 归约（按 Journey 聚类的配对 bootstrap + attrition/失败分类），取代旧 scoreboard 的本机 diff。
- hook 面 `compact_session` / `arm_handoff` / `resolve_handoff` = 确定性触发器。
- get_debug --full 上下文投影 + 全量归档。

缺口（这就是「不知道有没有效」的根源）：

1. **无信息保持率度量**：C4 只有 1 根针；没有多深度多针的保持率曲线。
2. **压缩指标不进 scoreboard**：before/after/semantic 状态测了但不汇总，无趋势。
3. **无策略开关面**：语义摘要关不掉（想跑「纯规则 vs 规则+LLM」对照没有旋钮）；路由
   off/shadow/active 模式在 kernel 有概念但壳侧无选择入口。
4. **无失真度量**：语义摘要锚点拒收率有诊断字段但没人看；无编造探针。
5. **outcome 回学断链**（见 §2），路由「学习」实际从未发生。

## 4. 审计抓到的坑（修复即 P0 顺手工程）

1. 语义摘要默认烧主模型，无独立感知/配置面 → 应可分档（关/辅助模型/主模型）。
2. execution-spans 断链（outcome observer 接了但目录空）→ 修 sink。
3. 压缩无最小削减阈值 → 微量压缩可能下一轮立即复触发（振荡）。
4. 转交「best-effort 记忆携带」只有注释没有实现；snooze 状态不落盘（重启即忘）。
5. seed TTL=5min，超时静默失效无回落。
6. turn-context 零遥测；文档称八源实际接线六源（editor 两源在 v2 待办）。
7. 锚点验证的锚来自规则摘要 → 规则弱则验证弱（循环依赖）。
8. 三层截断限值两处口径不一（32K/2K/400 vs PayloadStore 侧 8K/700/12）→ 需单源核对。
9. `buildFallbackHistory` 疑似死代码（无调用点）。
10. runway 采样不校验 currentSourceCount>previous，负值边缘未测。

## 5. 度量设计（论文的实验章从这里长出来）

| 指标          | 定义                                                                                  | 采集                               |
| ------------- | ------------------------------------------------------------------------------------- | ---------------------------------- |
| M1 任务成功率 | journey ground-truth 通过率                                                           | 现有电池                           |
| M2 信息保持率 | 埋 K≥10 根针（不同深度+干扰项），第 N 代压缩后探测精确命中率 → 保持率曲线             | 新电池（扩展 C4）                  |
| M3 token 成本 | 每完成单元消耗 tokens（含摘要器调用开销单列）                                         | scoreboard + 摘要器计量            |
| M4 失真率     | 锚点拒收率 + 编造探针（压缩后让模型引述事实，对 ground truth 判分；统计红线机制复用） | semanticSummaryDiagnostic + 新探针 |
| M5 延迟       | 压缩墙钟 + 每轮治理开销                                                               | timestamps 已有                    |
| M6 压缩效力   | before→after 削减率、复触发频率（每 N 轮压缩代数）                                    | 已测未汇总                         |

## 6. 路线图

- **P0 测量基建（纯工程，不烧额度）**：策略开关面（语义摘要 关/辅助/主模型；路由模式；
  truncation-only 退化策略）+ 压缩指标入 scoreboard + 修 outcome 断链 + 多针保持率电池
  `journey-governance` + 失真探针。顺手修 §4 坑。
- **P1 基线对照（烧额度，需排期）**：策略矩阵 S0 纯截断 / S1 纯规则压缩 / S2 规则+LLM(主模型，
  今日默认) / S3 规则+LLM(辅助模型) / S4 全链(含路由)。每配置 × 扩展电池 × N≥3 重复，报均值±方差。
  被试模型固定一个中档档位（贡献在机制层，与模型解耦）。预算量级：5 策略×3 次×~30min ≈ 7.5h
  真机 + 相应 token。
- **P2 校准与自适应（核心研究点）**：a) 载荷阈值扫参（离线 replay 粗筛 → 真机细验证）；
  b) 闭合 outcome 回学，离线 benchmark 评路由反事实（哪些 skip 掉的块后来被召回=错杀）；
  c) **自适应 LLM 触发策略**：只在规则压缩达不到目标/锚点密度高时才花 LLM 调用（「什么时刻
  值得一次 LLM 调用」——机械/LLM 蒸馏/自声明折叠三档工具的调度问题，这是论文的新颖性主张）。
- **P3 外部对标**：harness 内重实现 MemGPT 式分页/朴素滑窗作公平基线；可行则加一个公共长程
  基准（LongMemEval/τ-bench 一线）走 headless 路径。
- **P4 写作**：至此每章有数据。P0-P3 依次对应实验平台章、基线章、方法+校准章、对比章。

## 7. 风险

- 实验运行烧真实模型额度：矩阵定死再开跑，禁边跑边改；离线 replay 能做的不上真机。
- LLM 非确定性：一切结论至少 N=3，报方差；单次跑分不进结论。
- 并行实例（codex）可能动同链路：实验窗口期锁定相关文件簇，跑前 `git log` 核对无漂移。
- 运行纪律：固定 friction 门已退役；实验矩阵仍须当场获批，产品验证优先审计真实任务且不重复同题。
