# 上下文治理 v2：驻留账本设计（Residency Ledger）

> 2026-07-30 定稿。
> 用户裁决：单一实现不留双链；对照组=本引擎的退化配置；只认生产可用+实际数据。
> 设计依据：v1 八路代码审计 + 六路 2025-2026 文献/生产实践调研（来源清单见 §10）。

## 0. 一句话

**会话上下文 = 一本只追加的记录账本；发给模型的 prompt = 账本在「驻留状态」下的确定性投影；
全部治理 = 唯一治理器（Governor）对每条记录做驻留态迁移。** v1 的十二个机制收敛为
一个状态机 + 三档压缩器械 + 一个调度策略。

## 1. v1 为什么必须重造（而不是修补）

审计结论归结为四个结构病：

1. **五条重叠的压缩/截断路径**（三层序列化、microCompaction、聚合预算、语义摘要、路由
   summarize 动作），各自触发、各自阈值、互不知情——没有任何一处能回答"这条记录现在为
   什么在/不在上下文里"。
2. **视图重写式压缩是缓存毁灭者**。压缩管线整体重建历史视图 → 前缀字节变化 → KV 缓存
   全灭。生产数据：agent 负载 input:output ≈ 100:1，prefill 占 85-95% 算力，90% 缓存命中
   可消除 ~83% prefill 成本（10 倍差价）。v1 在最贵的维度上是负优化。
3. **治理决策在错误的进程**：80% 水位监视和压缩触发住在 renderer 的 React effect 里。
4. **学习回路断链**：路由 outcome 落盘目录为空；所有阈值手拍且不可实验（无策略开关面）。

修补=在五条路径上再加协调层，第六个机制。重造=一条路径。

## 2. 设计原则（每条都有证据编号，见 §10）

- **P1 账本只追加**。历史记录一旦写入永不改写；一切状态变化（降级、摘要、召回提升）都是
  **新追加的记录**或延迟到 epoch 边界的批量投影重建。依据：缓存按前缀字节匹配，单字节
  变化毁掉整条下游缓存 [C1][C2]；append-only 不是风格偏好，是缓存物理学。
- **P2 每条记录唯一驻留态**。INLINE / EXCERPT / SUMMARIZED / EVICTED / EXPIRED 五态
  单向降级 + 追加式提升；任何时刻"上下文里有什么"= 驻留态向量，可打印、可 diff、可回放。
  依据：生产系共识 = 分层清除级联（机械清除→摘要→跨会话记忆）[P1][P2]；VISTA 证明把
  上下文状态暴露成可寻址块本身就 +28pp [A1]。
- **P3 机械优先，LLM 按需**。三档器械：I0 逐出（免费、可召回）→ I1 规则骨架（免费、
  保关键场）→ I2 LLM 蒸馏（花钱、只在值得时）。依据：压缩老化研究显示 LLM 摘要最先
  丢数字/路径/专名——这些恰恰该用规则抽取而非信任 LLM [R1]；Anthropic 生产级联同序
  （clear 先行、compact 殿后）[P1]。
- **P4 epoch 批处理，不逐轮打扰**。轮与轮之间投影严格只追加（缓存全命中）；降级/摘要
  积累为 pending，只在 **epoch 边界**（预算压力或模型声明的阶段边界）一次性应用——每
  epoch 恰好一次缓存重建，摊销成本。依据：TokenPilot 保守批处理拿到 61-87% 成本削减 [C3]；
  Cognition Cat 证明阶段边界触发优于溢出触发（35K 稳态跑 500+ 轮）[P3]。
- **P5 摘要必带无损指针**。任何 SUMMARIZED/EVICTED 记录都能被 context:recall 按 ID 取回
  原文（直到冷归档 GC）；召回即 **fault 事件**（缺页中断），fault 率是策略好坏的核心信号。
  依据：LCM 无损 DAG 优于有损摘要 [R2]；这也天然修复 v1 断掉的 outcome 回学。
- **P6 治理约束不入压缩流**。权限判决、用户纠正、安全规则类记录 PINNED，最低只降到
  EXCERPT，永不被摘要吞掉。依据：governance decay——压缩会无声吞掉护栏，事后一致性
  违规 [R3]。
- **P7 确定性序列化**。稳定段禁时间戳/随机序（占位符化），JSON 键排序、工具清单顺序
  钉死。依据：非确定序列化=无声缓存失效 [C2][C3]。
- **P8 测量原生**。每次迁移都是带因果和 token 差的事件；epoch 报告自动进 scoreboard；
  Governor 给定（账本、策略、预算）完全确定 → 真实账本可离线重放做反事实实验（零 app
  成本调参）。依据：无遥测=调参靠猜 [P2]；这是论文实验章的地基。

## 3. 数据模型

```ts
// VelarOS-Platform 仓 packages/agent（@velaros-ai/agent），src/agent/context/residency/
// 实现位于 VelarOS-Platform 的 Agent 领域包。
interface ContextRecord {
  id: string // 单调有序，稳定
  kind:
    | 'user'
    | 'assistant'
    | 'tool-call'
    | 'tool-result'
    | 'env-delta' // turn-context 注入
    | 'summary' // I1/I2 产物，携 memberIds（无损指针）
    | 'governance' // 权限判决/用户纠正/安全规则 → 默认 PINNED
  residency: 'INLINE' | 'EXCERPT' | 'SUMMARIZED' | 'EVICTED' | 'EXPIRED'
  pinned: boolean // P6：最低降到 EXCERPT
  bytes: { full: number; excerpt: number } // token 估算的输入
  anchors: string[] // 规则抽取的关键场：路径/命令/数字/标识符
  refetchable: boolean // 文件读/页面快照类：可重取 → I0 优先逐出
  memberIds?: string[] // summary 专用
  faultCount: number // 被召回次数（学习信号）
}
```

- **全保真层沿用现有 PayloadStore**（v1 资产，不动）：EXPIRED 之前任何记录原文可取。
- **投影**：`project(ledger, residencyVector, budget) → ModelMessage[]`，纯函数、确定性。
  布局：`[稳定前缀: system+工具清单+治理规则] → [账本投影: 账本序] → [活动尾: 近期轮
全文 + context-dashboard + turn-context 块]`。dashboard 在尾部（动态内容不入前缀）。

## 4. 治理器（Governor）

跑在 **kernel 执行层的轮边界**（main 进程内，renderer 只读展示）。两个钩子：

**A. 准入（append 时，缓存安全）**：新记录进账本即定初始驻留——

- 工具结果 > `admission.inlineMaxChars`（默认 24K 字符，沿用现值）→ 直接 EXCERPT
  （头尾摘录 + 句柄，即今天的蒸馏信封，语义不变）。
- 同工具同目标的旧快照类记录（browser inspect/observe/query 族）→ 旧的标 pending-EVICT
  （语义去重：相似而过时的内容比无关内容更毒 [R4]）。
- 规则抽 anchors 立刻做，存记录元数据（后续骨架/验证共用）。

**B. epoch 边界（唯一的缓存重建点）**：触发 =
`projected > epochTriggerPercent × G`（默认 70%；G 的推导见 §17——**不再是** min(模型窗口, cap)）
**或** 模型调用 `context:distill` 声明阶段完成（保留该工具，语义升格为"请求开 epoch"[P3][R5]）。
反空转：预计节省 < `minEpochSavingPercent`（默认 10%，[P1] 同款）则跳过并记录。

epoch 内按序执行，直到 `projected ≤ epochTargetPercent × G`（默认 40%）：

1. **I0 逐出**：pending-EVICT + refetchable 且陈旧 + 尾保护区（`tailProtectTurns`，默认 2 轮
   对话）外的低 anchor 密度记录 → EVICTED（一行墓碑 + ID）。
2. **I1 规则骨架**：被降级段落生成 skeleton summary 记录（目标/决策/文件/命令/未决/验证
   六场沿用 v1 格式——那个格式是好的），anchors 逐字并入，零 LLM。
3. **I2 LLM 蒸馏**（仅 `instruments.distill ≠ 'off'`）：对 I1 后仍超预算且**叙事密度高、
   anchor 密度低**的段落，按当前任务目标做条件化蒸馏 [R6]，锚点验证沿用 v1（拒收回落
   I1 骨架）。模型档位：`'aux'`（默认）| `'main'` | `'adaptive'`（论文 RQ3：只在
   I1 骨架预计不足以达标时才花这一跳）。
4. 重建投影（本 epoch 唯一一次缓存失效），epoch 报告落 scoreboard。

**C. fault 处理**：context:recall 命中非 INLINE 记录 → 记 fault（记录年龄/降级器械/当时策略），
需要重新驻留时**在尾部追加新副本**而非改写历史（提升也缓存安全）。faultCount 进准入与
epoch 排序的分数（简单、可解释的 outcome 回学，替代 v1 断链的 spans）。

**转交信号**：连续 2 个 epoch 节省率 < minEpochSaving 且 post-epoch 占用 > 35% → 布防
handoff 卡（比 v1 的 runway 采样干净；35% 阈值留作扫参对象）。

## 5. 模型在环的三个位置（不多不少）

1. **context-dashboard**（每轮活动尾一小块，稳定格式）：epoch 号、预算占用、各驻留态记录
   数、最大持仓 top3、pending 数。给模型本体感知 [A1]，也是它调 context:distill 的依据。
2. **context:distill**：模型声明阶段边界=请求 epoch（agent 自控压缩有效性有实证 [R5][P3]）。
3. **I2 蒸馏器**：目标条件化摘要（默认辅助模型）。
   LLM **不**参与：逐轮准入、逐出排序、骨架抽取——这些必须机械、免费、确定（[A2]：高频
   决策上 LLM 反而更差且贵）。

工具空间的反馈与本轮可见性一致：`tooling:replace` 将已经可见的具体工具列入
`alreadyResidentTools`，有此类目标时 `activeThisTurn` 为 true，提示本轮直接调用。
`preparedTools` 表达需要下一轮暴露 schema 的新换入目标，`effectiveTurn: 'next'` 描述这次
驻留修改的生效边界。混合请求分别列明两组工具及其调用时机。

## 6. 生死簿（v1 → v2，单一实现裁决的落实）

| v1 部件                                               | 判决                                                               |
| ----------------------------------------------------- | ------------------------------------------------------------------ |
| ContextViewCompactionService 12 段管线 + 视图重写     | **死**，Governor + 投影替代                                        |
| renderer 触发（useChatContextCompaction 水位 effect） | **死**，治理回 kernel 轮边界；renderer 只读                        |
| microCompaction / sanitize 聚合预算 / 三层截断特例    | **死**，全部成为准入规则与 I0/I1 策略行（单配置）                  |
| 注意力路由逐轮全量打分 + 独立 replay                  | **死**，打分逻辑并入 epoch 排序；replay 由迁移事件日志继承（更全） |
| 证据账本独立子系统                                    | **死 · 已处决**（2026-08-06 死代码清理批 ④，流协议链 ⑥，见 §18）   |
| 主模型当默认摘要器                                    | **死**，I2 默认辅助模型，档位显式配置                              |
| v1 runway 采样转交数学                                | **死**，epoch 节省率信号替代（卡 UI/hook 面 arm/resolve 不动）     |
| context:recall / PayloadStore 全保真 / 分页           | **活**，升格为 fault 处理器与冷存                                  |
| context:distill                                       | **活**，语义升格为 epoch 请求                                      |
| 六字段骨架摘要格式 / 锚点验证                         | **活**，进 I1/I2                                                   |
| turn-context 协议全套                                 | **活**，不属治理层，原样（其记录进账本为 env-delta）               |
| handoff 卡/种子/简报链路                              | **活**，仅换触发信号源                                             |

## 7. 配置面（实验臂=预设，同一引擎）

```jsonc
"contextGovernance": {
  "cap": 200000,
  "tailProtectTurns": 2,
  "epochTriggerPercent": 70,
  "epochTargetPercent": 40,
  "minEpochSavingPercent": 10,
  "admission": { "inlineMaxChars": 24000, "userInlineMaxChars": 48000, "excerptMaxChars": 24000 },
  "instruments": { "skeleton": true, "distill": "aux" },  // off|aux|main|adaptive
  "distillation": {                      // B2 起：I2 的成本护栏与 adaptive 判据
    "maxSegmentsPerEpoch": 1,            // 每 epoch 规划几段（并发恒 1，多的排队）
    "maxInputChars": 48000,              // 单次输入上限（v1 MaxSummarizerInputChars）
    "targetChars": 2400,                 // 产物正文目标长度
    "timeoutMs": 45000,                  // 超时即回落 I1 骨架
    "maxRequiredAnchors": 24,            // 必须逐字保留的锚点条数上限
    "minSegmentChars": 4000,             // 段落进蒸馏的最小字符数
    "adaptive": {                        // 只有 distill=adaptive 才读这四项
      "minShortfallPercent": 5,          // ① 机械跑完距目标还差几个百分点
      "minNarrativeChars": 8000,         // ② 段落叙事字符量下限
      "maxAnchorDensityPerKiloChar": 6,  // ② 锚点密度上限（**必须 > I0 的 2**，见 §14）
      "minSavingToCostRatio": 1.5,       // ③ 摊销后节省 / 一次调用成本
      "amortizationRequests": 5          // ③ 摊销窗口：到下个 epoch 前还要发几次请求
    }
  },
  "dashboard": true
}
```

预设：`A0-truncation`（skeleton off, distill off——朴素基线）/ `A1-mechanical`（+骨架）/
`A2-distill-always`（distill=aux：**机械器械没达标就花这一跳**）/ `A3-adaptive`（论文主臂：
再过上面三道判据）。

> **`epochBatching` 旋钮已删除（2026-08-06，死代码清理批）。** 它曾在三层配置面（agent
> `governanceConfig` + Desktop `Schema.ts` + `@velaros/ipc` 契约）里声明为 RQ2 缓存对照的隐藏
> 开关，但全仓从来没有读取方——配成 `false` 不改变任何行为，等于配置面撒谎。RQ2 真要开跑时
> 连同**读取它的降级路径**一起加回来，而不是先留一个空壳旋钮。

## 8. 实施序（历史实验矩阵；现行产品验证改走真实任务审计）

> 2026-08-02 起固定电池/friction 门退役。下列 arm 只在明确开展治理实验时按实验方案运行，
> 不进入日常产品回归；现行入口见 [agent-lab.md](./agent-lab.md)。

- **V2-B0 账本与投影**：Record/账本/投影纯函数 + 准入规则 + PayloadStore 对接；确定性
  序列化整改（P7）。**已交付**（Platform 仓 `6eb75d9`，纪要与裁决见 §11）。
- **V2-B1 Governor（Platform 侧）**：GovernanceEpoch 状态机 + I0/I1 + dashboard 尾块 +
  编译器切换（ProviderRequestCompiler → 摄入+投影单口）+ P7-1/2/3 修复 + Platform 侧死亡
  名单清扫；check 链全绿。**已交付**（`329c56f`，净 -5776 行；治理未触发时出口===入口有
  断言锁；补充裁决：distill 默认 'off' 至 B2、context:distill 信号从账本结构读、动态层尾块
  role:user、模型请求的 epoch 对免费器械不受达标即停约束；compaction/microCompaction/
  EvidenceLedger 有存活消费者转 B1b；已知窗口期=送核门失去回收阶梯二次挽救，B1b 优先接
  handoffSignal 收口）。
- **V2-B1b 壳接线（Desktop 侧）**：依赖升版 + 删壳侧死亡名单（CompactionService/renderer
  触发）+ 配置/召回 fault/转交信号接线 + ToolRegistry 工具序确定性核验。**已交付**（见 §12）。
- **V2-B1c LoopHistory 死层清批**：救命逻辑（结构自愈）整器官平移 + v1 压缩机器从活的执行循环
  整台停机 + 缺页降级阶梯换成 `govern-epoch` + 两仓零残留核查。**已交付**（见 §13）。
- **V2-B2 I2 与自适应**：辅助模型蒸馏 + 锚点验证迁移 + adaptive 档。**已交付**（见 §14；
  转交信号换源已在 B1b 完成，本批不涉及）。
- **V2-B3 测量电池**：journey-governance（多针多深度 + 顺序探针 + 干扰项 [E1]、fault 率、
  cache_read_input_tokens 实测缓存命中、编造探针）+ 测量管道补齐。**代码已交付**（见 §15）；
  四臂 × N≥3 首轮矩阵**待用户排期开闸**，本批一次电池都没跑。
- **V2-B4 离线重放**：真实账本 + 策略反事实重放 → 扫参（epochTrigger/Target、
  tailProtect、adaptive 阈值），真机只验证离线选出的前沿点。

## 9. 论文映射

- RQ1 统一驻留治理 vs 机制堆/朴素基线（M1-M6，validation-plan §5 度量沿用）。
- RQ2 epoch 批处理的缓存经济学（命中率实测 + $/任务；100:1 与 10 倍差价背景 [C1][C4]）。
- RQ3 何时值得一次 LLM 蒸馏（adaptive vs always vs never——用户核心假设）。
- RQ4 fault 率作为离线策略评估器（离线重放预测真机结果的效度）。
- 对外基准：LongMemEval-S 可本地跑 [E2]，走 serve headless 适配（B4 后评估可行性）。

## 10. 证据索引

[C1] Manus KV 缓存课（10 倍差价/100:1/稳定前缀）· [C2] 前缀字节匹配与确定性序列化
(sankalp.bearblog.dev/how-prompt-caching-works, hidekazu-konishi.com) · [C3] TokenPilot
arXiv:2606.17016（前缀稳定+生命周期逐出，61-87% 成本削减）· [C4] arXiv:2601.06007
（500+ 会话实证：缓存 41-80% 省费，工具结果排除在缓存段外更优）
[P1] Anthropic context-editing/compaction API（clear_at_least 反空转、summary ≤ min(5%,12K)、
连续 2 次 <10% 停）· [P2] appscale/production 2026 共识（硬门+软触发混合）· [P3] Cognition
Cat arXiv:2512.22087（阶段边界触发、35K 稳态 500 轮、4.2 次自控压缩/轨迹）
[R1] AgingBench arXiv:2605.26302（压缩老化：数字/专名先死）· [R2] LCM arXiv:2605.04050
（无损指针 DAG）· [R3] governance decay arXiv:2606.22528 · [R4] Chroma context-rot
（语义相似分心物 > 长度）· [R5] Focus arXiv:2601.07190（agent 自控压缩 22.7% 省且成功率
不降）· [R6] RECOMP（目标条件化压缩）
[A1] VISTA arXiv:2606.30005（上下文本体感知 +28pp）· [A2] A-mem 开销测量与 2026 混合
门控共识 · [E1] Sequential-NIAH/SubtleMemory（顺序与精度探针）· [E2] LongMemEval
(github.com/xiaowu0162/longmemeval)

## 11. B0 落地纪要与设计裁决（2026-07-30）

**落地位置**：`VelarOS-Platform/packages/agent/src/agent/context/residency/`（11 文件 + 20 断言
测试，提交 `6eb75d9`）。实现者（Opus）偏离全部采纳，其中三条上升为设计修订：

- **驻留态不住记录上**：记录只带 `admittedResidency`（准入判决，不可变）；当前驻留态与
  faultCount 由账本独立维护，唯一变更通道 `migrate()`/`recordFault()`。§3 的字段图据此重读。
- **工具类记录降级 = 结构墓碑**：tool-call/result 必须成对进 provider（孤儿即锁死会话），
  SUMMARIZED/EVICTED 只换正文为墓碑信封、保留消息壳与 toolCallId；仅叙事类记录可真隐藏。
- **领域工具名单不进 agent 包**：refetchable/去重走结构信号（参数中的 URL/路径定位符）+
  `ContextRecordClassifier` 注入端口，能力包提供语义。

**P7 存量审计**（B1 修复清单）：P7-1 `prompts/catalog.ts` datetime 段以第二条 system 消息插在
稳定前缀与历史之间，每请求变字节 → 整段历史逐轮踢出缓存（v2「动态内容进活动尾」的实证）；
P7-2 十余处无参 `localeCompare` 决定 prompt 字节序（段排序/工具序/图鉴正文）；P7-3
`prefix-shape.ts stableHash` 不排序键；P7-4 诊断路径 Date.now/random（B4 重放阻碍）；另
Desktop `ToolRegistry.toAiTools` 工具序需 B1b 核验。

**六项裁决**（对应 B0 报告未决问题）：

1. `excerptMaxChars` 切换期保持 == `inlineMaxChars`（行为对齐优先），列为 B3/B4 扫参对象。
2. v1 的 48K 超长 user 消息安全阀在 B1 并入准入层（kind 感知规则，语义对齐 v1）。
3. I1 骨架**复制**v1 六字段格式实现进 residency（禁 import 死刑模块）。
4. 治理 epoch 命名 `GovernanceEpoch`（`kernel/context-epoch.ts` 是请求陈旧守卫，无关）。
5. 尾保护维持投影级硬不变量，不设旁路；极端压力的出路是 handoff，不是压尾。
6. EXPIRED/冷归档 GC 不进 B1，随 PayloadStore 宿主接线另起批次。

## 12. B1b 落地纪要（2026-07-30，Desktop 壳接线）

**依赖形态（现行）**：Desktop 的 `node_modules/@velaros-ai/*` 来自 GitHub Packages，包 exports
指向发布版 `dist`。Platform 侧改动必须先发布，再由自动升级 PR 更新 Desktop；本地工作树不再
通过 symlink 注入。

**注册表换心**：`ContextAttentionSessionRegistry` → `ContextGovernanceSessionRegistry`，同一注入位
（`bootstrap/composition/config.ts`），三处消费同一实例：`TurnRunner`（编译期治理）、
`ChatContextRetrievalService`（召回 fault 记账）、`compact_session` hook（手动 epoch）。

- 配置走 `systemConfig.contextGovernance` **薄透传**：Desktop 侧 Schema/Normalizer 不做钳制、
  不写默认值，全部回落 agent 包的 `resolveContextGovernanceConfig`（两处阈值必然漂移，
  漂移的那一刻四条实验臂失去可比性）。`SystemContextGovernanceConfig` 在 `@velaros/ipc` 里是
  **结构镜像**而非 import：契约包不依赖 `@velaros-ai/agent`；形状不一致在装配点当场类型报错。
- 迁移事件汇：每会话一个 JSONL 落 `storage/context-migrations/`（`context-replays` 目录随注意力
  路由一并退役）。这条流严格覆盖 v1 replay——记的是每一次驻留态变化（带因果与 token 差）+ 每一次
  fault，也是 B4 离线重放的输入。
- classifier（`ContextGovernanceWiring.ts`）：浏览器快照三工具族（inspect/observe/query）
  = 可重取 + 去重；文件读族（read/project:read）= 可重取**不去重**（连读同一文件多半意味着中间改过它，
  判为"过时快照"会吞掉 edit 前后的对照证据）。其余不表态，回落 agent 包的结构信号。

**转交布防换源**（事件→renderer→卡，无新 IPC 面）：
`ProviderRequestCompiler.governanceHandoff`（编译器恒解析出治理会话，故恒非空）→
`ProviderTurnRequestHelper` 把 `governance` 挂上 context-usage-estimate 流事件 →
renderer `applyContextUsageEstimateState` 存进 `session.runtime.lastContextUsageEstimate.governance` →
`useChatHandoffSuggestion` 读 `governance.handoffArmed` 布防。渲染层只决定**布防节奏**
（去重 / snooze 冷却按 epoch 代数），判据整条在 main。治理状态**不参与会话还原**：
跨重启复活一条陈旧的 handoffArmed 会让卡凭上辈子的信号布防，下一轮流事件自然带新的。

**`compact_session` hook 语义**：不再发事件给 renderer 跑 React 压缩循环，改就地
`registry.requestEpoch(sessionId)`，返回 epoch 报告摘要（applied/epoch/savingPercent/
before-after/skipReason/migrationCount/byInstrument）。账本与治理器都在 main，绕窗口一圈只会引入
"窗口没就绪就压不了"的假失败。报告缺席 = 该会话没编译过（没有账本），不是错误。

**工具序确定性（P7-3 Desktop 项）**：`ToolRegistry.orderEntriesForAllowList` 的两处
`localeCompare` → `compareStableStrings`（UTF-16 码元序）。工具清单进 prompt 稳定前缀，
`localeCompare` 随 ICU 数据与 locale 变化，同机换 locale 都可能排出不同字节序。

### 12.1 B1b 移交：Platform 两文件删除被**前提证伪**（已由 B1c 执行，见 §13）

计划中 B1b 收尾要删 `history/compaction.ts` + `history/microCompaction.ts`，前提写的是
「Desktop 清扫完成后无消费者」。实测**阻塞方全在 Platform 内部，与 Desktop 无关**：

1. `compaction.ts` 导出的 `repairHistoryStructureForProvider`（结构/孤儿修复，判决为"一行不动"）
   被**活**的 `providerRequest/stages/historySanitizeStage.ts` 与 `history/request.ts` 消费。
2. `compaction.ts` 的 `HistoryHelper` 被 `LoopHistory.ts`（`AgentLoopHistoryManager`）全量消费，
   而后者由**活**的 `SoloLoop.ts` 与 `QueryLoop.ts` 实例化。B1 已切断触发——两个 loop 现在只调
   `buildContextUsageOptions`，而该方法根本不碰 `historyHelper`——但机器整套仍编译在内。
   连带 Desktop `execution/Runtime.ts` 的 `new AgentHistoryHelper()` 注入也已是**盲肠**。
3. `microCompaction.ts` 有三个与 Desktop 无关的活消费者：`OversizedUserTextSafetyValveChars`
   → `ProviderSendRequest.ts`；`UserTextPayloadReference` → `UserTextPayloadPlanner.ts`；
   `isFailureLikeToolResultValue` → `sanitize.ts`。

所以两文件都不能整删，`isFailureLikeToolResultValue` 的搬家也就没有收益（它的家还活着）。
**正确的下一批**是先清 `LoopHistory.ts` 的死压缩层及其卫星
（`SoloContextDegradeActionExecutor` / `SoloPromptHistoryPreparer` / `SemanticSummarizeBuilder` /
`ContextSemanticSummarizer`），拆掉 SoloStreamLoop/QueryLoop/Desktop Runtime 的盲肠 historyHelper
注入——那之后这两个文件才会塌缩成 `repairHistoryStructureForProvider` + microCompaction 三个幸存者。
这是一批改动活 loop 路径的独立清扫，且本批禁跑电池/真机，故未在 B1b 内动手。

## 13. B1c 落地纪要（2026-07-30，LoopHistory 死层清批）

**前提修正**：B1b 报告说「两个 loop 现在只调 `buildContextUsageOptions`」——**不成立**。B1 从未
触过 `SoloLoop`/`QueryLoop`/`LoopHistory`：`prepareHistory`（规则压缩 + 结构清洗）、
`semanticCompact`、75% 预摘要预热、`emergencyCompact`、`dropHistoryToFallback` 全部仍在活的回合
路径上被调用，与 B1 的编译期账本投影**并行改写同一份历史**。所以本批不是「拆编译在活路径里的
死层」，是**把还在跑的第二条治理链路整台停机**。

**救命逻辑整器官平移**：`repairHistoryStructureForProvider`（孤儿 tool-result / 缺结果 tool-call 组
的结构自愈，"4 次 mid-tool-call 中止 0 brick" 的唯一保障）从 `history/compaction.ts` 迁至新文件
`history/repair.ts`，逐字不动；`isFailureLikeToolResultValue` 迁 `history/sanitize.ts`（唯一活消费者
就在那），`UserTextPayloadReference` 同迁（它是 `SanitizeModelHistoryOptions` 的一部分），
`OversizedUserTextSafetyValveChars` 迁 `context/UserTextPayloadPlanner.ts`。新增 4 条断言测试把
「损坏历史 → 修复 → provider 校验通过」钉死（v1 时代这条路径零测试覆盖）。

**loop 层剩下什么**：`LoopHistory.ts` → `LoopContextUsage.ts`（`AgentLoopContextUsageManager`），
只余两件与治理无关的事——组装 `EstimateContextUsageOptions`、MMU 校准闭环（`estimateUsage` →
`recordActualUsage`）。`context-compaction` 流事件整条停发并从协议删除
（`StreamContextCompactionPayload` / `ChatRuntimeEvents.contextCompaction` /
`ALL_STREAM_RUNTIME_STATE_KINDS` / 端口 `emitContextCompaction` / Desktop no-op case / UI
`isContextCompacting`+`lastContextCompactionAt` 一并清）。

**缺页降级阶梯换器械**（本批唯一行为改判，非纯删除）：v1 六级梯里的 `semantic-compact` /
`compact-soft` / `compact-hard` 是压缩机器的三个档位，机器拆了就没有实现；`drop-history`（只留
最近一条 user 消息）按 §11 裁决 5 删除——尾保护是投影级硬不变量，极端压力的出路是转交不是压尾。
三档收敛为**一级 `govern-epoch`** = `registry.requestEpoch(sessionId)`（语义与 `context:distill` /
`compact_session` 完全一致：绕水位触发线，反空转/尾保护/达标即停一条不减）。新梯：
solo = `govern-epoch` → `narrow-tools` → `surrender`；query = `govern-epoch` → `surrender`。
两个 loop 的第三个构造参数因此从 `AgentHistoryHelper` 换成 `ContextGovernanceSessionRegistry`
（Desktop 装配点同一位置直接换实参，治理注入位全仓收敛为一个）。

**删除清单**（两仓 grep 逐个证明零消费者）：Platform `agent/LoopHistory.ts`、
`agent/SoloPromptHistoryPreparer.ts`、`agent/SemanticSummarizeBuilder.ts`、
`agent/ContextSemanticSummarizer.ts`、`agent/ContextRetrievalPlanner.ts`、
`agent/ContextPipelineFactory.ts`、`agent/ContextPipelineThresholds.ts`、
`agent/history/compaction.ts`、`agent/history/microCompaction.ts`、
`agent/history/SemanticPreSummaryCache.ts`。另 `contextViewActive`（其唯一作用是关掉刚被删的
conversation 级 fold）从 KernelToolContext / host-ports / AgentRunner / Desktop ToolContext 拔除。

**B2 需要重建、本批一并删掉的资产**：`ContextSemanticSummarizer` 里的辅助模型解析
（`resolveSummarizerLanguageModel`，缺密钥/解析异常一律 fallback 主模型）+ 摘要系统提示词 +
JSON 解析。I2 蒸馏器要用同形状的东西，实现时从提交历史取回参考（本批之前的 `HEAD`），
不要凭空重写 fallback 决策。

**遗留（本批不动，转后批）**：`ContextEvidenceLedger` 现在是**只写不读**——`tools/Executor.ts`
仍在采集证据进 `toolContext.evidenceLedger`，但唯一读者（v1 压缩后的 pinned 证据回灌）已随本批
消失（召回索引读的是另一条 `sessionContextSnapshot.evidenceLedger` 端口）。§6 生死簿判它死，
处决它要连 Executor 采集面一起拆，属独立一批。**已了结**：采集面见 §18 ④，那条召回读端口连同
整条流协议链见 §18 ⑥，两者均已处决。

## 14. B2 落地纪要（2026-07-30，I2 蒸馏 + adaptive 档）

**形态：异步规划、下一边界落地。** epoch 同步只跑 I0+I1；蒸馏在 epoch **之后**规划、在回合之外
异步跑，产物排队等**下一个 epoch 边界**才应用。回合永远不 await 蒸馏（v1 的内联阻塞是死因之一），
而"慢一个 epoch 落地"不是妥协——P4 本来就要求降级批量落在边界上，每 epoch 恰好一次缓存重建。
规划不放进 `runGovernanceEpoch`：那个函数必须保持纯（B4 离线重放的前提），而规划要问"有没有
蒸馏器 / 有没有在飞的请求"这类运行态。分工是 `distill.ts`（纯：选段/判据/验证/产物拼装）+
`distillRunner.ts`（异步：并发 1、超时、回落）+ `ContextGovernanceSession`（把两者接起来）。

**三条实验臂的判决（RQ3 的操作化）**：四档共用一条前置——**机械器械（I0+I1）跑完仍达不到
`epochTargetPercent` 才谈得上花这一跳**；达标了就没有对照物，也就没有"值不值"可言。在此之上
`aux`/`main` 无条件花（A2），`adaptive` 再过三道判据（A3）。这条前置同时让"拒收回落骨架"变得安全：
段落是在规划期就被判定非折不可的，回落只是换个更差但免费的摘要去代表它。

**adaptive 判据的两处实现裁决**：

1. **锚点密度上限默认 6，不是 2**。I0 的低密度档（`LowAnchorDensityPerKiloChar = 2`）在 I2 规划
   之前就把密度 < 2 的叙事逐出并折进骨架了——能活到 I2 面前的段落密度必然 ≥ 2。两条阈值取同一个
   数等于把 I2 永久关死。I2 吃的是 (2, 6] 这条"中等锚点的散文"带。
2. **收益必须先摊销再和成本比**。节省是每次请求都省的经常性收益，调用成本是一次性支出且输入里
   本来就装着整个段落——不摊销直接比，比值恒 < 1，判据会退化成"永远不值得"。所以引入
   `amortizationRequests`（默认 5 = 预计到下个 epoch 前还要发几次请求），判据是
   `每轮节省 × 摊销窗口 ≥ 一次调用成本 × minSavingToCostRatio`。

**锚点验证的两处升级（相对 v1）**：v1 是对**规则摘要**再跑一遍正则抽锚点，用一个有损产物去校验
另一个有损产物；v2 直接读**记录元数据**的 anchors 并集（准入期抽好的单源）。另外 v1 只在事后校验
（模型已经把路径丢了才发现），v2 把 `requiredAnchors` 写进请求提示词，事前约束 + 事后验证两道都在。
两条护栏兜底：并集截到 `maxRequiredAnchors`（否则几十条锚点必然拒收，I2 一次都落不了地），
而**产物里的锚点行与召回指针行一律由规则机械生成**——模型只负责叙事正文，硬事实不交给它记。

**"替换骨架摘要"未实现（对移交说明的偏离）**：I2 的段落是**仍然驻留**的叙事记录，不是已被 I1
折过的段落。理由是算术：骨架上限 3200 字符，产物目标 2400 字符，替换掉能省约 200 token——判据 ③
永远过不了，那条路只会是一次永不触发的代码。回落语义仍然兑现（拒收/超时/异常一律用同一批成员的
I1 骨架填产物槽位），只是"回落"发生在产物**生成**时而不是**替换**时。

**代数护栏**：账本一旦整本重建（历史前缀分叉）`ledgerGeneration + 1`，在途与待落地的产物全部作废。
记录 id 是按序号发的，重建后同一个 `ctx-r000003` 已经指向另一条消息——把上一段历史的摘要贴到这一段
上，比不摘要糟得多。

**默认档切 'aux'**（主控既定裁决）。安全性来自"没注入蒸馏器就退化成纯机械"：`DefaultContext-
GovernanceConfig` 开档，但 headless / 测试 / 无模型环境下规划期记 `no-distiller` 并跳过，
不会静默假装蒸馏过。另：未知档位字符串回落**默认档**而非 `off`——把手滑的配置解释成"关掉治理"
比解释成"用默认策略"危险。

**Desktop 侧模型解析**：复用设置页既有的 `contextSummarizer`（"上下文语义压缩摘要模型"），而不是
新开 `auxiliaryModels.contextDistill`——同一件事有两处设置，用户改了不生效的那处就是下一个 bug。
顺带把它**接活**：v1 的实际接线里 `createSemanticHistorySummarizer` 从未传过 `resolveCandidate`，
这项设置一直是空挂的。回落决策链从被删的 `resolveSummarizerLanguageModel` 取回并升级——原来的
"缺密钥/解析异常一律回落主模型"语义，现在由 `resolveBackgroundModelRuntime`（自
`AuxiliaryModelRuntime` 抽出的共用决策链）承担，与其余后台任务同一条路。`distill: 'main'` 档跳过
设置项直接用主对话模型。

**B3 的度量接口**：① `compact_session` hook 结果新增 `distill`（本次 epoch 的 I2 分账 + 会话累计
accepted/rejected/timedOut/failed/staleDropped + adaptive 三判据取值）与 `recentEpochs`（近 8 次
epoch 的紧凑投影）——**水位触发**的 epoch 不经任何 hook，只透出手动那一次等于把最常见的一类 epoch
变成盲区；② 迁移事件 JSONL 里 I1 与 I2 的成员迁移因果分别是 `skeleton` / `distill`，器械可分；
③ 摘要记录的文本头 `[context-skeleton` / `[context-distill` 同样可分。

**遗留**：I0 的 `LowAnchorDensityPerKiloChar`、`StaleRefetchableTurnDistance` 仍是 `GovernanceEpoch.ts`
里的硬编码常量。B4 扫参若要动 I0 的选段行为，这两个得先进配置面。（**已由 B3 处理**，见 §15。）

## 15. B3 落地纪要（2026-07-30，测量电池 + 管道补齐）

**跑法与产物在 [Agent Lab 产品接线](./agent-lab.md) 的「governance 套件」一节**，
本节只记判决。**本批一次电池都没跑**（用户裁决：矩阵开跑等排期）。

**臂切换机制：`config_op` 是个陷阱，所以新开 `governance_op`。** hook 面本来就有 `config_op patch`
能改 `systemConfig.contextGovernance`，但它只写 settings.json——`ContextGovernanceSessionRegistry`
在装配期（`composition/config.ts`）按值拿过一次配置，此后再也不问 ConfigService，而
`registry.configure()` 全仓**零调用者**。用 `config_op` 切臂的后果是四条臂静默跑成同一条，
全程零报错。新命令把"落盘 + 推给运行中治理器"绑成一步（`config_op` 补 `contextGovernance` 时也顺带
推，堵死同一个坑），并回传**治理器反馈的生效配置**而非入参——电池断言的必须是"治理器现在按什么
跑"，不是"我发过什么请求"。臂身份反查 `resolveContextGovernanceArmName` 落在预设旁边（单源），
`overrides` 与预设浅合并时**预设的 `instruments` 最后写**：让扫参旋钮改掉器械档就等于产出名不
副实的数据。生效边界沿用注册表设计（只对新会话生效），电池每次运行开新会话，id 带臂名。

**缓存命中可得，但只有一条路。** `cacheReadInputTokens` / `cacheWriteInputTokens` 由
`agent/stream/recorder.ts` 从 AI SDK 归一化后的 usage 抓下，经 `StreamUsageTelemetryPayload` 落进
会话态 `runtime.usageTelemetry`，`get_debug` 的 `context.usageTelemetry` 原样透出——**全栈唯一**。
并行的 span/JSONL 那条路在 `Consumer.emitUsageTelemetry` 里就分叉了：`ProviderTurnUsage` 只搬
in/out/total，而 `ExecutionSpanMetricsSchema` 是 `strictObject`（只收 latency/tokensIn/tokensOut/cost），
所以缓存字段进不去执行 span 账本，这是**硬 schema 墙不是遗漏**。Desktop 侧只补了一处最小透出：
`get_debug(full)` 的用量遥测窗口从固定 12 条放宽到保留上限 200 条——一轮多工具的回合轻易超过 12 次
模型请求，按 12 条采样会漏掉整轮的缓存账。另：hook SSE 流刻意屏蔽 `usage-telemetry` 事件
（`StreamNoiseRuntimeKinds`），所以缓存只能轮询 `get_debug` 拿，不能订阅。
**`cacheObservable:false` ≠ 缓存没命中**：那是"这个 provider 一条都没报过缓存字段"，与 0% 命中
是相反的结论，报告里两者分开表示。

**I0 两常数进配置面**：新增 `eviction.{lowAnchorDensityPerKiloChar, staleRefetchableTurnDistance}`，
默认值逐字沿用原模块常量（行为零变化）。顺带发现并修好一个**会让 B3/B4 半瘫的静默 bug**：Desktop
的 `PersistedContextGovernanceConfigSchema` 嵌套用 `z.object()`（strip 语义），B2 加的 `distillation`
整块从没进过这个 schema——用户/电池写进去的 adaptive 阈值在读写两侧都被静默丢掉，A3 臂的三道判据
根本不可配置。已补齐 `distillation`（含 `adaptive`）与 `eviction`，`@velaros/ipc` 的结构镜像同步。
**治理配置每加一层旋钮都必须同步补进这两处，少一层不是"暂不支持"而是"用户写了但永远不生效"。**

**I2 逐轮信号**：`StreamContextGovernanceState` 加 `distill` 块（mode / appliedProducts /
appliedByInstrument / planned / skipReason / totals）。理由是 §14 的度量接口有个洞——**水位触发的
epoch 不经任何 hook**，`compact_session` 只能透出手动请求的那一次，而手动那次恰恰是实验里最少见的
一类。逐轮流事件是自动 epoch 的唯一出口。`mode`/`skipReason` 在 core 侧刻意是 `string` 而非联合：
权威联合住在 agent 的治理层，契约包复制一份就是两份定义。未跑 epoch 的轮次给零值块而不是缺席——
"本轮没有 epoch" 是确定事实，零值就是它的忠实表示。

**电池形态：测量仪不是门。** 11 轮连续旅程（事故复盘归档），只在**链路层面**判失败（发不出去/
超时/回答为空）；针保持率、顺序保持、编造率、fault 率一律照实落账不设及格线——把因变量做成门
等于要求实验必须出某个结果。记分器三条判决：① 逐字命中才算命中，答成**作废草稿**的数字单列
`decoyed`（那不是"忘了"，是"记成了另一件事"，两种失效的治理含义完全不同）；② 顺序探针按出现
位置严格递增判，集合命中率会把"记得内容但顺序乱了"记成满分；③ 编造探针问一个语料里不存在的
事故号，承认不知道与填数字是两种结果。默认把治理窗口 G 压到 60K（`--cap`）：产品默认 200K 的
触发水位是 140K token，一条 11 轮旅程根本够不着；四臂共用同一 cap，臂间对比不受影响。

**评分卡按臂分账**：`run.mjs` 把 `report.governance` 转发进 `recordRun`，电池名带臂后缀
（`journey-governance[A3-adaptive]`）。跨臂的针保持率差异是**实验结果不是回归**，合成一行会让
"vs 上次"拿 A0 的成绩去报 A3 的退化。`diffRuns` 的治理判据同样只在同臂之间比。
`governance` 套件不进 `full`（测量仪 + 一次矩阵四遍，混进全量跑分就是把跑分变成论文实验）。

## 16. v3 审计修复批（2026-08-05）

> 版本语义：**v3 = v2 引擎不推翻，收口审计抓出的「量的缝」与「身份的缝」**。
> 背景：9 路子系统深读 + 14 项对抗复核（12 CONFIRMED / 2 REFUTED），四批串并行修复
> （S1 身份与生存 / S2 量账与投影 / S3 检索与数据丢失 / S4 壳接线与 turn-context）+
> 全量 diff 对抗评审（must-fix 8 项已收尾）。回归测试新增 4 文件 ~1400 行，
> 每项修复带红→绿证明（临时反向补丁验证测试真能红）。

### 16.1 身份判决（S1）

- **摄入面 ≠ 发送面**：prompt-cache 断点与 reasoning-language 块是回合本地传输装饰，
  一律贴在账本投影之后、活动尾之前（`applySendTransportDecorations` 显式开关）；账本永远
  摄入未装饰历史。任何新的「只改最新一条消息」的编译期改写都必须走这条通道，否则前缀指纹
  每个用户轮分叉、整本重建（v3 之前治理的跨回合状态从没活过一个完整多轮对话，即此病）。
  **否决记录**：曾考虑指纹只取 `{role,content}` 语义投影——被否；记录不可变，账本会永久持有
  装饰过的首见副本，等于用「账本不重建」换「发出去的请求错了」。
- **治理账本键与会话 id 分离**：`sessionId` 是 PayloadStore 分区；`governanceSessionId`
  是账本身份（子 agent 取派发的 contextEpochScope，跑完 invalidateSession）。键单源
  `resolveGovernanceSessionKey`，「注册键=查询键」机械成立。
- **容量淘汰不依赖时钟**：registry 改 Map 插入序 LRU（resolve 命中挪尾），新建条目结构上
  不可能被本次淘汰选中。
- **epoch 报告自带量纲**：charsPerToken / ledgerGeneration / source
  （watermark｜model-tool｜host-request｜overflow-recovery）。手动/缺页 epoch 量纲缺席时
  回落「最近一次编译实测值」，不回落 cap 与 4 字符/token。转交布防只统计当代报告；
  转交阈值进配置 `handoff.{lowSavingStreak,occupancyPercent}`（三层镜像同步）。
- 模型 epoch 请求按 **toolCallId** 做摄入差分：重建前先对照当前账本，回滚或改写带回的
  既有 `context:distill` 属于历史；独立的新调用排入下一次治理边界。同一边界的请求合并为
  一次 epoch，回滚移出尚待消费的请求时撤销该信号。
- 分支切换额外保留最近 **128 个新观察请求 ID**，重放时保持窗口顺序。当前账本中的既有
  身份始终由摄入差分识别；请求同时离开当前历史与近期窗口后，再次导入按新观察处理，
  最多重新请求一次 epoch。该边界限定了跨分支去重的内存成本；水位触发独立运行。

### 16.2 量账与投影判决（S2 + 评审 R1/R2/R5/R7）

- **尾保护 = 两条正交判据的交集**：最近 `tailProtectTurns` 轮 ∩ 最近 `tailProtectMaxRecords`
  条（默认 16，三层镜像）。轮量「聊哪件事」，条数量「手边看多少」，压力恒来自后者；
  单用户轮长自主运行不再 100% 空转。§11 裁决 5 仍成立：极端压力出路是 handoff 不是压尾。
- **尾保护语义改判（评审 R1）**：尾保护=「治理器不得再降这条记录」，仅剩两个作用——
  候选排除（collectCandidates/applyPendingDistills 按 id 排除）与活动尾归组；**渲染一律按
  声明驻留态**，窗内窗外一致（准入判 EXCERPT 的从第一轮起就渲染信封）。根治
  「EXCERPT↔全文逐轮翻转毁缓存」；§4 的「尾保护窗内恒全文」按此重读（全文=按准入形态）。
- **记账口径 = 渲染即量**：residentChars 直接量 renderRecord 产物（estimateTombstoneChars
  估算常量退役）；「度量与真实投影恒等」从宣称变机械成立。tool-call 冷驻留逐字保留 input
  是配对约束下的正确渲染但**不是压缩**，账面如实记大；「大参数换墓碑内容」是未开的独立判决。
- **per-part 事实**：一条 tool 消息 N 份并行结果仍一条记录，但身份/摘录/召回 ref/记账落到
  part（`toolParts`）；多 part 消息不参与语义去重（dedupeKey=null）。
  **评审 R5 的两条回落建议均被否决**（记录级信封写进 N 个 part 会复刻 V5/V12 的错配回归；
  对不超额度的 part 强建信封只会让消息变大）——正解是单源判据 `hasExcerptRenderMaterial`：
  准入声明与投影渲染共用同一判据，「声明 EXCERPT ⟹ 渲染必是信封」成为结构性不变量，
  无素材的越阈值消息如实声明 INLINE 原样发出（账本不再自相矛盾）。
- 治理会话键字面量 `'unknown-session'` 单源于 `residency/sessionKey.ts`，
  `check:agent-arch` 防线⑦机械拦截散落（model 包 PromptCacheModelOptions 的同名字面量
  属另一层，反向 import 会破层，刻意不并）。
- **任务陈述结构性 pinned**：账本每代第一条 user 记录 pinned，排在注入分类器之前——这是
  provider 结构约束（首条非 user 会 400 砖化）非领域语义。pinned 语义如实表述：**不进降级
  候选=完全免疫**，账本层 EXCERPT 地板是第二道保险（评审 R7 文案改实）。
- 锚点带类别（path/command/identifier/number），骨架按类入栏、按类别优先序截断；
  骨架成员**先试算后迁移**（骨架产出为 null 不再让成员凭空消失，评审 R2）；轮序状态跨批
  携带（turnBoundarySeen），增量与整批摄入产出逐字相同账本。

### 16.3 检索与数据判决（S3 + 评审 R4/R8）

- **召回句柄权威解析顺序**：全保真层（tool:/ctx-payload:/ctx-user-payload:）→ 消息层
  （message:）→ **账本记录层**兜底——全保真被 GC ≠ 内容没了，账本记录内容不可变即权威副本。
  新增 ref 形态必须同批补解析路由，否则「正文在盘上、模型永远取不回」。
- offset 量纲：jsonPath 数组=条目下标，其余=正文字符下标；越界给空窗口+告警，
  **禁止静默回第一页**（回第一页=模型原地打转直到熔断）。
- 索引指纹 **build 前采集**，失效方向只许「宁可多重建一次」；整包 snapshot 读改写整体进
  串行队列（`mutateSessionPayloads`），队外 load 等于用旧键集跑 GC。
- GC 白名单不对称有理：工具结果 blob 按引用判活；治理内部 blob（ctx-user-payload:）无条件
  保留——renderer 增量 snapshot 结构上不携带该键。显式清空（空 snapshot）例外直通（评审 R4）。
- 索引内存缓存补 invalidateSession 失效通道（评审 R8）。

### 16.4 壳接线判决（S4）

- 分类器端口三态：表态/弃权/**否决去重**（哨兵），判序 explicit > veto > injected >
  structural。文件分页续读、edit 前后对照读不再被当过时快照吞掉。
- **工具描述对模型作出的上下文承诺必须有准入表态兑现**（context:distill 便签 pinned/
  不可重取/否决去重），不许只写在提示词里。
- 迁移/fault 事件强制带 ledgerGeneration；观测流不占主线程同步 IO（缓冲合批）；
  环境账本代次按实例发放；「恰好一次」双门（main cursor + renderer receipt）互相独立。
- 治理配置写入三步不可拆：落盘 + 推运行中注册表 + 广播 Config_ChangedExternally。
- 冻进历史的文本只许陈述当下，不许断言未来（措辞判据）。
- 会话删除显式 invalidateSession；清空/回卷走指纹分叉→换代，已闭环。

### 16.5 挂账（转看板，不在本批）

~~量纲统一（治理窗口与送核门同一把尺，看板 #4）~~（**已收，见 §17**）/ excerptMaxChars==inlineMaxChars
策略钝角（B4 扫参）/ ~~stats() 密度、编译器抄治理窗口公式（随 #4）~~（**已收，见 §17**）/
missing-anchors 分级阈值（随 B4）/ mid-run 先 commit 后发请求（U41，随 turn-context 优化批）/
~~死代码清理组（#6）~~（**已收，见 §18**）。
相关新原则（拦截三分法、工具复杂度预算）登记于 [design-principles.md](./design-principles.md) §7/§8。

## 17. 量纲统一批（2026-08-05，治理窗口 ↔ 送核门对账）

> 版本语义：**v3 的收口，不动引擎**。收的是 §16.5 挂账 #4——治理器与送核门是两把没有对账的
> 尺子。所有 v3 硬不变量（GovernanceEpoch 纯函数 / 投影确定性 / 摄入面≠发送面 / 未触发即等价 /
> 报告自带量纲 / 尾保护按声明驻留态）原样成立。

**病灶不是"估得不准"，是"醒得太晚"。** 治理器量的是账本投影正文（分子），分母取 `min(模型窗口, cap)`；
送核门量的是 `estimateContextUsage` 实测 token（含系统提示词 + 工具 schema + 活动尾，分子）对
`usableContextWindow = floor(W×(1−safety%)) − 输出预留`（分母）的百分比，红线 80%。**分子少一大块、
分母大一整块，两头朝同一个方向偏**，所以治理器算出来的占用结构性地低于门——门先红、epoch 才想起
来该跑，而 B1 起送核门已经没有回收阶梯兜底了。

**新推导（单源 `residency/governanceWindow.ts`）**：

```
usable   = resolveContextUsageWindow(...)          // 与送核门逐字同一个函数
sendGate = floor(usable × 80 / 100)                // 门的红线（token）
headroom = sendGate − fixedOverheadTokens          // 红线之下留给账本正文的额度
G        = min(cap, max(1, floor(headroom × 0.9)))
```

`fixedOverheadTokens` = 系统提示词 + 工具清单/schema + 稳定前缀 + 活动尾，由编译期那**一次**
量纲实测按同一把密度尺折算（工具 schema 直接用宿主给的 token 数）。**G 的语义因此从"模型窗口"
变成"账本正文在门红之前还剩多少额度"**，而 `epochTriggerPercent/epochTargetPercent` 仍旧是"占 G
的百分比"——配置语义与默认值一克没动，变的只是分母怎么来。

**对账数学（测试机械钉死）**：任意配置组合下 `固定开销 + 触发线 < 门红线`。证明是构造性的：
触发百分比 ≤ 100 ⟹ 触发线 ≤ G ≤ `floor(headroom × 0.9) < headroom`。唯一例外是 `headroom ≤ 0`
（固定开销自己就撑破了门）——那时任何账本内容都发不出去，G 落到地板 1、治理器每轮必开，
出路是转交而不是继续压（§4 不变）。电池扫 500+ 组配置，并含端到端一条：真编译一条不断增长的
历史，断言"第一次 applied 的 epoch 发生时请求仍然发得出去"（把旧公式贴回去这条当场红）。

**0.9 那一刀买的是什么**：① 治理**之后**才产出的活动尾块（context-dashboard、retained-context）
在算开销的那一刻还不存在；② 两把尺子的残差（账本按"正文字符 ÷ 实测密度"折算，门按序列化 JSON
实测）。它同时是"严格小于"的来源——触发线可以被配到 100%，没有折扣时它会与门红线重合，
等号成立即"同时醒"，等于没醒。**刻意不进配置面**：它是对账关系的一部分，不是策略旋钮；
调它等于调"治理器比门早醒多少"，那属于改判不属于扫参。

**cap 的角色收窄成纯上限**：1M 窗口下余量远大于 cap，G 仍锁 200K（既有产品裁决继续成立）；
200K 窗口下咬合的是门余量（约 11 万而不是 20 万）。**这是本批唯一的行为改变，且是有意的**——
代价是 epoch 来得更早、压得更狠（目标水位 40% 现在是 40% 的门余量），`handoff.occupancyPercent`
（35）这类"占 G 百分比"的既有校准值因此都变敏感了一档，B4 扫参时要按新分母重标。

**顺带收的两笔挂账**：① 编译器里抄的那份 `min(模型窗口, cap)`（`resolveBudgetTokens`）已删——
投影按抄本裁、epoch 按原本判，差一格就是幽灵；现在两处都问治理会话要同一份推导。
② `ResidencyLedger` 的记账量纲：`stats()` 与准入/迁移事件的 `tokensDelta` 不再写死 4 字符/token，
而是由会话把编译期实测密度透进账本（跨代携带——密度是尺子不是账本内容），`stats()` 顺带把
`charsPerToken` 报出来。**未动**：`distill.ts` 的 adaptive 判据 ③ 仍按 4 折算收益与成本——
两侧同乘一个常数，判据是密度不变量，改它只会动报告里的绝对数不动决策。

**一次实测两处消费**：编译期仍然只对历史跑**一次** `estimateContextUsage`（原本只用来出密度），
现在同一次结果同时喂出密度与固定开销。`budgetStage` 的那次估算**刻意保留**——门量的必须是真要
发出去的那份字节（投影后 + 装饰后 + 别名改写后），拿治理时刻的近似值去当送核判据是拿正确性换
一次分词；它复用的是窗口口径（`usableContextWindow` 由同一个函数出），并在两者不一致时告警，
把"又跑成两把尺子"从静默变成可见。

## 18. 死代码清理批（2026-08-06，v1 残骸行刑 + zone 预算修真 + evidence 流协议链下线）

> 版本语义：**只删不改引擎**。v3 硬不变量（GovernanceEpoch 纯函数 / 投影确定性 / 摄入面≠发送面 /
> 未触发即等价 / 报告自带量纲 / 尾保护按声明驻留态）与 §17 的量纲推导一克没动。唯一的行为改动
> 是 zone 预算借用语义（见下 ④），且它在送核门之外。

**① 传统摘要机整册删除**（Platform `agent/history/`）。`summary.ts` / `sections.ts` /
`highlights.ts` 三个文件约 940 行，两仓零消费者——只有 `history/index.ts` 在往外再导出一套没人
接的符号。`skeleton.ts` 头部那条"禁 import `history/sections`"的纪律从此不必靠自律维持：文件
不在了。`contextOSMessage.ts` 保留（`PromptState` / `internalMessages` / `ContextRetrieval.tool`
仍在用它的标记词），但其中 `CompactionSummaryInstruction` / `PinnedEvidenceInstruction` /
`DynamicHandlesInstruction` / `ContextOSBlockMarkers` / `readCompactionSummaryBody` /
`buildContextOSGeneratedAssistantMessage` 已无运行时生产者，只剩标记词表价值，已在文件头写明。

**② `contextZones.ts` 四分区删除**。它与 `ContextWorkingSetZones` 的十分区是双轨——同一件事
（把可用窗口切成分区并给借用语义）写了两遍，四分区那份零消费者。量纲统一批刚动过
`contextUsage` / `budgetStage`，重核后确认没有新引用进来。`ContextZoneId` /
`DefaultContextZoneSpecs` / `allocateContextZones` / `resolveContextZoneAllocation` /
`resolveZoneEffectiveLimit` / `resolveToolSchemaCharBudget` 随文件一起消失；`contextBudget.ts`
（`resolveContextWindowBudget`）留着，十分区那份在用。

**③ `epochBatching` 死旋钮删声明**。三层镜像（agent `governanceConfig` + Desktop `Schema.ts` +
`@velaros/ipc` 契约）都声明了它，全仓没有任何读取方——配 `false` 不改变任何行为。**留着一个
不改变行为的旋钮就是配置面撒谎**，尤其对照 `Schema.ts` 里那条自己写下的判据（"少一层不是暂不
支持，是用户写了但永远不生效"）。RQ2 真要开跑时连读取它的降级路径一起加回来。§7 已就地记明。

**④ `ContextEvidenceLedger` 行刑（含采集面）**。§13 挂的账在此了结。处决范围：类本体 +
`agent/index.ts` 导出 + `tools/Executor.ts` 的采集调用与 `ToolResult.evidence` 字段 +
`KernelToolContext.evidenceLedger` / `runtimeEvidence` / `ToolRuntimeEvidenceApi` +
`ExecutionPolicy.runtimeEvidence` + `AgentHistoryToolContext.evidenceLedger` + runner 侧那条只为
填上述字段而存在的喂料端口（`RunnerChatStateStore` / `RunnerSessionContextSnapshot` /
`RunnerBuildToolContextArgs.sessionContext`，连带每次 run 一次的多余落盘读）+ Desktop 的
`ToolContext` 装配点与 `Runtime.ts` 注入位。能力扩展面的 `CapabilityEvidenceExtractor` /
`evidenceExtractors` / `resolveCapabilityEvidenceExtractors` 一并删除——它是采集面的注册轴，全仓
零注册且唯一调用方就是被删的类，留着等于给 mod 一个接得上但永不被读的接缝（与 ③ 同一条判据）。

**两条同名不同物，删对了哪一条**：本批处决的是 `toolContext.evidenceLedger`（宿主装配给工具、
无人读）与 `toolContext.runtimeEvidence`（Executor 只写、`list()` 无人调）。当时判"活着不动"的
`sessionContextSnapshot.evidenceLedger`（召回索引 `ContextRetrievalIndexBuilder` 走
`RetrievalStateStorePort` 读它）已在同日的 evidence 流协议链下线中一并处决，见下条。

**⑥ evidence 流协议链下线（2026-08-06，本条即上一版"残留挂账"的了结）**。挂账原文是：
`StreamToolResultPayload.evidence` 这条线仍在——协议可选字段 → `ChatStreamProtocol` →
renderer `session.runtime.evidenceLedger` 累积 → 落盘 → 召回索引读端口
（`sessionContextSnapshot.evidenceLedger`）；它没有生产者，且**在此之前也从未真正产出过**
（`evidenceExtractors` 两仓零注册，`extractToolEvidence` 恒返回空数组，renderer 那本账一直是空的）。
产品裁决已下：**不接新生产者，整链下线**。处决范围逐段带零生产者证据：

| 段 | 处决物 | 零生产者证据 |
| --- | --- | --- |
| 协议 | `StreamToolResultPayload.evidence`、`AgentEvent`/`ChatRuntimeEvent` 两处 `tool-done.evidence`、`@velaros-ai/ui` 的 `ChatStreamEvent` `tool-result.evidence` 与 `ChatContextEvidenceRecord` 镜像 | 唯一发射点 `Executor.finalize → emitToolDone` 从不填该字段（采集面已随 ④ 删除） |
| 传输 | `ExecutionEventBus.emitToolDone` / `toChatEvent` 与 `ChatStreamProtocol` 的三处透传 | 上游恒 `undefined`，三处只是把 `undefined` 搬三次 |
| renderer | `ChatRuntimeState.evidenceLedger`、`ChatTraceEvent.evidence`、`applyToolResultToSession` 的入参与累积器（`appendAndCapEvidenceLedger` / `selectEvidencePriority` / `EvidenceLedgerRetentionLimit`）、`createRuntimeContextFields` 与 run-start 结转位、debug 面 `memoryEvidenceCount` 与 `runtime.evidenceLedger` 投影 | 入参恒空 ⇒ 累积器分支从未被走，账本恒 `[]` |
| 落盘 | 存量存档里的 `session.runtime.evidenceLedger` 键**读时整个丢弃**（`normalizeRestoredRuntime` 解构剥离，不进运行态也不写回） | 存量值恒为 `[]`，丢弃无信息损失 |
| 召回读端口 | `RetrievalStateStorePort.loadSessionContextSnapshot` + `RetrievalSessionContextSnapshot` + `ContextRetrievalIndexBuilder` 的合并/去重、Desktop `ChatStateStore.loadSessionContextSnapshot` 与适配器接线 | 该端口的**全部**返回内容就是 evidence，摘掉 evidence 后端口本身无剩余职责 |

**刻意不动**：`ChatContextRetrievalIndexSnapshot.evidence` 字段与 `context:recall({ refKind:
'evidence' })` 保留，构建器改为恒发 `[]`。行为与下线前**逐字相同**（索引里那份列表在实现史上
从未非空过，该 refKind 一直恒 `found: false`）；删掉它属于模型面工具形状的独立裁决，不由本次
下线顺手决定。`ChatSessionContextView.evidenceLedger`（v1 压缩视图字段）同理保留——它属于
§6 已判死的 v1 压缩管线，随那条线一起收，不在本链内。

**⑤ zone 预算借用失效（考古 U30）修真**。`ContextWorkingSetBudgetGovernor.resolveZoneEffectiveLimit`
把"可借额度"算成 `Σ_others (limit_other − max(reserved_other, used_other))`。十个 zone 的
`limitRatio` 之和是 **1.62**、`reservedRatio` 之和只有 **0.43**，于是空账本下任意 zone 的可借额
度就已经超过整个窗口，`min(usable, …)` 把每个 zone 都钳成"能借到全窗口"。**后果不是预算偏松，
是根本没有 zone 预算**：`overBudgetTokens` 结构性恒为 0 → `zoneDiagnostics` 永远空 →
`resolveZoneCharBudget('tool-schemas')` 返回整个可用窗口 ×4，工具换页器等于没有预算。

改判取审计给的第一个选项——**借真实全局余量**：

```
committedByOthers = Σ_{other≠Z} max(reserved_other, used_other)
effectiveLimit_Z  = min(usable, max(limit_Z, usable − committedByOthers))
```

性质：① 恒 ≤ 可用窗口；② 随别人的**实际占用**单调收紧，账本填满时才真的产生 over-budget，回收
阶梯重新拿到信号；③ 空账本下退化为 `usable − Σ_others reserved`（tool-schemas 约 0.61×usable，
旧值 1.00×usable），仍宽松但有界。**没有选"降级成纯诊断"**，因为 `resolveZoneCharBudget` 有两个
活消费者（`RuntimeRunPlanner.toolSchemaCharBudget` → `CapabilityRunPlanner.maxToolSchemaCharsOverride`；
`SoloContextDegradeActionExecutor` 的 narrow-tools 档），改成"只报不约束"要另发明一个工具 schema
预算源，那是比修借用语义更大的改动。**送核门不看 zone 预算**（`okToSend` 仍是实测 token 对
`usableContextWindow` 的百分比 < 80），所以本项不改变任何一次请求的可发性；受影响的只有溢出恢复
阶梯收得更紧，以及 `AgentRunPlan.context.pressure`（目前零读者）从恒 `none` 变成可能报压力。

**⑥ 两处改名债**。Desktop `main/chat/pureChatTurnContext.ts` 与环境回合上下文协议撞名，改为
`pureChatDebugTurnSnapshot.ts`（`buildPureChatTurnContextPayload` → `buildPureChatDebugTurnSnapshot`）
并在文件头写明"这是调试面板每轮快照，不是环境注入"。`activeContext`（Active Context artifacts）
与上下文治理同名两物，真改名牵动协议类型 + 存储 + IPC + 工具名，本批**只做注释消歧**：
Platform `ToolActiveContextApi` 与 Desktop `ActiveContextStore` 两处头注释各写清边界。

## 19. 提示词层三层化（2026-08-06，稳定前缀逐轮分叉根治）

> 版本语义：**不动治理引擎**，收的是 §16.1「摄入面 ≠ 发送面」判决在**提示词构建侧**的对偶漏洞。
> 那条判决管住了「编译期只改最新一条消息」的传输装饰；这一批管住的是**稳定前缀自己会变**。

**病灶**：`PromptSegmentDefinition.stability` 是**段自报**的。于是三段能力协议
（`runtime.html-artifact-protocol` / `runtime.visual-widget-tools` / `runtime.visual-rendering-routing`）
与技能段（`skill.active` / `skill.<roleId>`）声明了 `stable`，但它们的 `when` 谓词读的是**逐轮重算**
的 facts：本轮是否开启该能力、最新一条 user 消息是否命中视觉意图正则、bootstrap/operational 阶段。
段一开一关，`<instructions>` 前缀就分叉一次——`buildSystemPromptDelivery` 的缓存断点连同其后的
**整段历史**一起失效。与 §16.1 是同一个病的两面：那边是账本每个用户轮整本重建，这边是 provider
前缀缓存每隔一轮清空一次，两边都静默、都以 token 计。

**判决**：段不再自报稳定性，只声明**行为知识层**（`tier: 'core' | 'runtime' | 'skill'`），
`stability` 由层机械派生，排序键升级为 `(tier, priority, id)`。三条结构性约束：

1. **Tier0 只能由 `createCorePromptSegment` 构造**——该工厂不接受 `when`、拿不到 `PromptRenderContext`，
   渲染结果构造期即固定。「按运行态开关的内容」在类型层就进不了稳定前缀。
   身份是 builder 作用域常量，`withIdentity` 改为**重新注册 Tier0 身份段**，渲染期不再读
   `PromptRenderContext.identity`（顺带修复：旧实现克隆时把 `seams` 丢了，子 Agent 的
   `turn-context:assemble` 接缝静默失效）。
2. **Tier0 全集只有三段**：身份 / 品牌语气 / 内部实现边界。第三段同批从 Tier1 升上来并删掉
   `when: !facts.internalImplementationAccess`——那个 fact **全树没有生产者**
   （`AgentDeveloperContext` 是已退役的 `never` 位），谓词恒为真，却让人以为存在关掉它的路径。
3. **mod 贡献段一律 Tier1**：manifest 的 `stability` 降为声明意图，投影时强制 `runtime`。
   同 ContextBuilder「mod 只能追加不能重排官方段」判决——第三方文本进前缀既能排在安全类段之前，
   又会因为它随上下文变一次而打掉所有人的缓存。

**顺带修实**：`shouldInjectVisualWidgetPrompt` 这个 fact 全树没有生产者，两段 Widget 提示词
自诞生起从未进过任何一次提示词；补接为「`widget` 能力开启即注入」，与 html-artifact 对称。
Tier2 技能段补 `retention: 'protected'`：下沉活动尾后落进了预算裁剪的可裁区间，而它承载的是
用户**显式选中**的意图，被裁等于静默丢弃用户的选择。

**回归证明**：`packages/agent/test/promptTierStructure.test.ts`（9 条）——稳定段集合恒等于登记的
Tier0 全集、三组 facts 下稳定前缀**逐字相同**、Tier0 段无谓词、装配顺序对注册顺序不敏感、
技能段扛得住 `maxChars: 1` 的极端预算、mod 声明 `stable` 仍落 Tier1。每条都做过红→绿验证
（把 html-artifact 段临时改回 `core`，3 条立刻红）。
