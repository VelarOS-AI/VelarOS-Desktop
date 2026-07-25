# 上下文压缩手册

> 本文只记录 agent 在每轮模型调用前，如何估算上下文占用、何时触发压缩、以及如何把旧历史折叠成结构化摘要。  
> 工具结果单条压缩见 [tool-result-compaction.md](./tool-result-compaction.md)，聊天持久化链路见 [chat-session-persistence.md](./chat-session-persistence.md)。

## 目标

> Context OS 的 session-level 派生视图与 pipeline 设计见 [context-management-architecture.md](./context-management-architecture.md)。本文仍记录底层 `AgentHistoryHelper` 的清洗和摘要压缩机制；压缩只是 Context OS 的一个 action。

当前这套上下文压缩逻辑解决的是三个问题：

1. 工具输出和长对话会让上下文快速膨胀
2. 简单按“保留最近几条消息”容易丢掉关键决策
3. 多次压缩后，如果摘要不能结构化继承，历史会越来越失真

所以现在的目标不是“粗暴删历史”，而是：

- 在每轮请求前先估一个足够保守的上下文占用
- 超预算时优先保留尽可能多的最近 turn
- 把更早历史折叠成一条可继续继承的结构化摘要

## 入口

> 包位置提醒：本文下方 `packages/agent-runtime/**`、`packages/core/**` 已随拆仓迁出至 kernel 仓
> `../VelarOS-Kernel/packages/<pkg>`，本仓 `packages/` 下已不含其源码。

压缩流程的主入口有两处：

- `packages/agent-runtime/src/agent/QueryLoop.ts`
- `packages/agent-runtime/src/agent/SoloLoop.ts`

两条链路都会在真正发起模型调用前执行同一套 `prepareHistory()` 流程：

1. `sanitizeHistory()`
2. `ensureNonEmptyHistory()`
3. `compactHistory()`
4. 压缩后再次 `ensureNonEmptyHistory()`

核心实现集中在：

- `packages/agent-runtime/src/agent/history/compaction.ts`
- `packages/agent-runtime/src/agent/ContextPipelineFactory.ts`
- `packages/core/src/utils/contextUsage.ts`

**手动压缩功能已移除（2026-07-18 用户裁决：压缩由内部看门自治，不暴露用户触发入口）。**
session-level view 压缩的 IPC 入口仍是 `Chat_CompactContext`，但只有两个内部触发方：

- 用量看门：超过自动压缩水位（80%）时，空闲会话立即压缩，运行中会话布防 `auto-armed` 等运行结束
- 测试驱动：hooks `compact_session`（headless 验证压缩/转交链路专用，不是产品功能）
- 压缩进行中 tooltip 仍可查看状态、预算和费用信息
- 完整 Context OS 视图、source graph、pipeline、证据账本、动态检索句柄、检索索引状态、视图版本差异和 `debugTrace` 在 debug 面板中查看
- 生成的 `ChatSessionContextView` 会记录 pipeline profile、stage 状态和 budget lanes
- 生成的 `ChatSessionContextView` 会记录 `debugTrace`，解释估算、摘要、证据固定、handle 暴露和持久化决策
- 压缩视图会携带 `evidenceLedger`，并把关键当前 run 证据以内联 `[置顶执行证据]` 注入模型上下文
- 压缩视图会携带 `retrievalHandles`，并以内联 `[动态检索句柄]` 提供按需取回入口
- 历史、证据、终端日志检索会优先使用 per-session `ContextRetrievalIndex` shard；当 state/payload mtime 变化时自动重建
- `ActiveContextStore` 会生成治理建议，提示已完成计划、旧 duplicate、过期上下文的处理方式，但不会自动归档或删除

## 整体流程

```mermaid
flowchart TD
  A["原始 history"] --> B["sanitizeHistory<br/>清理不完整 tool-call 组"]
  B --> C["estimateContextUsage<br/>估算上下文占用"]
  C --> D{"percent >= 80%?"}
  D -- "否" --> E["直接保留原 history"]
  D -- "是" --> F["按预算迭代 compact"]
  F --> G["保留尽可能多的 recent turns"]
  G --> H["更早 turns 生成结构化 summary"]
  H --> I["重新估算占用"]
  I --> J{"<= 目标水位?"}
  J -- "是" --> K["返回 compacted history"]
  J -- "否" --> L{"还能继续压缩且仍有收益?"}
  L -- "是" --> F
  L -- "否" --> K
```

## 1. 历史清洗

第一步不是压缩，而是先清洗历史。

规则：

- assistant 如果发起了 `tool-call`
- 但后面没有收齐对应的 `tool-result`
- 这整组不完整消息会被移除

目的：

- 不把半截执行态带进下一轮
- 避免模型看到“调用了工具但没有结果”的脏历史

这里的“整组”不是只删一条 assistant，而是会回滚到最近一个稳定的 user turn 边界。

## 2. 上下文占用估算

估算逻辑在 `packages/core/src/utils/contextUsage.ts`。

### 阈值

- 高水位：`50%`（指示器进入 warning 色调）
- 自动压缩：`80%`
- 压缩目标：`min(高水位, 开始压缩阈值 - 5)`，当前是 `50%`

也就是说：

- `50% ~ 80%` 之间只是提示（无用户触发入口，手动压缩功能已移除）
- `>= 80%` 自动进入压缩流程
- 一旦开始压缩，会尽量把占用压回 `50%` 左右

### 估算输入

估算对象是：

- `systemPrompt`
- 当前 `history`

在真正估算前，会先做一轮轻量 sanitize：

- 图片 `image` 的 base64 替换成 `[base64 ... bytes]`
- 文件 `data` 的 base64 替换成 `[base64 ... bytes]`
- `imageAttachments[].data` 同样替换成体积摘要
- `ArrayBuffer` / typed array 会被替换成 `[binary ... bytes]`

这样做的目的不是压缩真实上下文，而是让“估算”不要被原始二进制长度误导。

### 估算算法

当前不再使用单纯的 `JSON.stringify(...).length / 4`。

而是改成结构感知的启发式估算：

- 字符串：
  - ASCII 字母数字按大约 `4` 字符 `≈ 1 token`
  - ASCII 标点单独计成本
  - 换行、Tab 有额外成本
  - CJK 字符按更保守的单字成本估
  - emoji 单独抬高成本
  - JSON / 结构化文本会套一个更保守的下限
- 数组和对象：
  - 计入边界和属性名开销
  - 递归累加子节点
- message / part：
  - `role + content` 的消息有基础成本
  - `text`、`file`、`tool-call`、`tool-result` 等 part 有各自基础成本

最终会结合 `resolveModelContextWindow(model)`，得到：

- `estimatedTokens`
- `contextWindow`
- `percent`

如果递归估算异常，才退回到老的 `JSON 长度 / 4` 兜底。

## 3. turn 的定义

压缩不是按“单条 message”做，而是按 turn 做。

当前 turn 的切分规则是：

- 遇到新的 `user` message，就开启一个新的 turn
- 一个 turn 内可以包含：
  - user message
  - assistant message
  - tool-call
  - tool-result

这意味着“保留最近 N 个 turn”比“保留最近 N 条 message”稳定得多，因为不会把一次工具调用链拆碎。

## 4. 压缩触发后的主算法

核心逻辑在 `AgentHistoryHelper.compactHistory()`。

### 迭代次数

- 最多 `6` 轮 compaction pass

### 算法原则

1. 优先保留尽可能多的最近 turn
2. 更早 turn 折叠成一条 summary message
3. 每轮都重新估算上下文占用
4. 只要还没回到目标水位，并且继续压缩还有收益，就继续下一轮

### 与旧逻辑的区别

当前已经不再写死“只保留最近 4 轮”。

新逻辑会：

- 从“尽量多保留 recent turns”开始尝试
- 逐步减少保留的 recent turn 数
- 找到第一个能压回目标水位的候选
- 如果没有任何候选能回到目标水位，就选“收益最大”的那个

这里的“收益最大”按下面顺序比较：

1. `estimatedAfter.estimatedTokens` 更小
2. 如果 token 一样，history 条数更少
3. 如果还一样，保留的 recent turn 更少

### 何时停止

满足以下任一条件就停止：

- 已经压到目标水位以内
- 达到最大 pass 数
- 再压也没有更小
- 没有合法候选了

## 5. 结构化摘要

更早历史不会被简单截断，而是合成一条 assistant summary message。

摘要固定带前缀：

- `[自动压缩的早期上下文]`

并带说明：

- 这段摘要是被压缩后的早期上下文
- 对已被移除的 turn 来说，它是“权威上下文”

### 当前摘要字段

摘要按下面 6 类结构化聚合：

- `Goal`
- `Decisions`
- `Files / Modules`
- `Open Issues`
- `Verification`
- `Progress`

### 每类的容量限制

- `Goal` 最多 `2` 项
- `Decisions` 最多 `3` 项
- `Files / Modules` 最多 `4` 项
- `Open Issues` 最多 `3` 项
- `Verification` 最多 `3` 项
- `Progress` 最多 `2` 项

全摘要还有两个总限制：

- 最多 `12` 行
- 最多 `3200` 字符

### 信息怎么提取

每个被折叠的 turn 会先抽取局部 section，再合并进全局 summary：

- `Goal`
  - 只在还没有 goal 时，从最早 user/assistant 预览里抓一次
- `Decisions`
  - 从 assistant 文本里按关键词抓“已决定事项”
- `Files / Modules`
  - 从文本里抓文件路径和模块名
- `Open Issues`
  - 从文本里抓未解决、阻塞、限制项
- `Verification`
  - 从 assistant / tool 预览里抓测试、typecheck、build、运行结果
- `Progress`
  - 把请求、工具名、最终结果组合成一条阶段进展

### 为什么多次压缩不容易失真

当前不是把旧 summary 当纯文本再截一次，而是：

1. 先把已有 summary 解析回结构化 section
2. 再把本轮新压掉的 older turns 提取成 section
3. 最后按字段合并、去重、限长

所以多轮压缩时：

- 已决定事项不会只剩首尾两条
- 改过的文件和模块不会轻易丢光
- 验证状态可以持续累积
- 未解决问题不会被最新一轮 summary 覆盖掉

## 6. recent turns 的保留规则

当前 recent turns 的保留不是固定数，而是预算驱动。

规则：

- 至少保留 `2` 个 recent turn（`minRecentTurnsToKeep = 2`）
- 如果当前还没有 summary，第一次压缩时必须至少折叠掉 `1` 个 older turn
- 如果已经存在 summary，可以只重建 summary，不一定再压掉新的 recent turn

这让算法具备两个特性：

1. 历史不重时，会尽量多留最近真实对话
2. 已经压过一次后，后续可以优先“重写 summary”而不是继续粗暴丢最近 turn

> **历史变更**：之前 `minRecentTurnsToKeep = 1`，激进压缩会把"最新 tool-result + 围绕它的下一步决策"挤压成只剩单 turn，下一轮模型看到的上下文连不上 tool 输出。
> 现在保留 2 个 recent turn 让"工具结果 → 模型基于结果做决策"这一对最少完整保留一组，显著降低 long-running coding session 中失忆型重做的概率。
> 改这个常量需要同步 `src/test/main/agent/utils/AgentHistoryHelper.test.ts` 中的 `keptRecentTurns` 期望值与 summary 内容断言。

### `keepRecentTurns = 0` 的活指令保护

单 conversation 超压时，`minRecentConversationsToKeep` 会被逐级放宽到 `0`（规则路径与语义路径同）。此时 `olderTurns` 包含**当前 conversation**（含最新用户指令），而 `collectVerbatimUserAnchorMessages` 只挑首个短用户目标或显式约束（且要求 `≤1200` 字、`string` content）——超长或多 part 的活指令会只剩摘要预览。

修复：`keepRecentTurns = 0` 路径**无条件逐字保留最后一条 user 消息**（全文不截、原始 content 形状），追加在摘要之后（语义路径放在 `recentMessages` 尾部）。最新用户指令是下一步执行的唯一准绳，不能因超压被折进有损摘要。实现见 `HistorySummary.collectMandatoryLastUserAnchorMessage` 与 `compaction.ts` 的 `collectMandatoryLastUserAnchors`（与已逐字保留的锚去重，避免重复注入）。

## 7. 空历史兜底

压缩或清洗后，如果 history 意外变空，不会直接把空数组送给模型。

兜底顺序是：

1. 最后一条 `user` message
2. 最近一条 `assistant` 文本预览，包装成“继续处理刚才任务”的 user 提示
3. 固定兜底文案：`继续处理当前任务。`

这样至少能保证下一轮还有可工作的上下文锚点。

## 8. EvidenceLedger 红线

session-level 压缩不是只产出摘要。压缩入口会接收 renderer runtime 中的 `evidenceLedger`，筛出仍处于 `pinned` / `active` 或高重要级别的证据，并做三件事：

1. 写入 `ChatSessionContextView.evidenceLedger`，供后续 pipeline 和调试视图追踪
2. 在压缩后的模型消息里追加 `[置顶执行证据]`
3. 对 stale 文件读取只保留“需要重读”的标记，不保留旧 excerpt

当前证据来源包括：

- `velaros_workspace_read` 的文件内容、revision、hash、截断状态
- workspace 写改工具的 changed path 与 new revision
- `run_command` 和 `run_verification_plan` 的关键输出、状态和日志路径

这条链路的原则是：当前 run 已经查到且会影响下一步修改/验证的事实，不能因为压缩直接退化成路径引用。只有历史性、低重要级别或已消费证据才允许被摘要或后续动态检索替代。

## 9. ActiveContextStore 治理

Active context 是长期计划、需求和决策的保留层，不随聊天历史压缩一起清理。为了避免它反过来成为新的上下文污染源，存储层会生成治理报告：

- `suggest-complete`：计划内容看起来已经全部完成，建议确认后标记 completed
- `suggest-archive`：已完成并超过宽限期、或被新条目替代的旧 duplicate，建议确认后归档
- `review`：过期要求、跨工作区上下文或预算溢出的计划，建议人工/工具复核

治理报告只进入 runtime prompt 和调试信息，不会直接改变 artifact 状态。真正完成、归档或保留必须由用户意图或工具显式操作确认。

调试面板已经提供治理建议操作：

- 接受：执行建议的 completed / archived 状态变更
- 拒绝：长期压制同一 artifact/action 的建议
- 忽略：短期压制同一 artifact/action 的建议

这些决策写入 artifact metadata，后续报告会据此过滤建议；压缩流程本身仍不会静默删除长期上下文。

## 10. 动态检索句柄

`ContextRetrievalPlanner` 会从被压缩覆盖的历史消息里生成两类句柄：

- `message:<index>`：按消息位置取回历史消息文本、serialized payload 和工具调用摘要
- `tool:<toolCallId>`：按工具调用 id 取回 session workspace payload 中保存的工具结果

压缩后的模型上下文只内联一个短索引，模型需要时统一通过 `recall_context` 做聚焦检索：`query/kind` 用于搜索会话历史与终端日志，`ref/refKind/reason` 用于精确取回 evidence、tool payload、payload ref 或 context handle。检索服务会记录当前执行作用域内的取回次数，重复取同一个 handle、evidence、payload 或等价 query 时返回 warning，并在检索索引 diagnostics 里保留最近 query trace，避免“查不到/拿不全 → 一直重复查”的循环，同时不污染后续 turn。

如果工具 payload 中包含 VelarOS 内部命令 `logPath`，取回时会自动读取有界日志片段并内联返回，避免长输出被压缩后只剩路径。如果包含 `.velaros/artifacts` 路径，会返回 artifact manifest 和安全的短文本预览。这个自动展开只覆盖内部命令日志和内部产物；一般 workspace 文件仍然走显式文件工具。

这不是工作区真相来源。涉及文件现状、修改依据、stale read 或验证结果时，仍要按最小范围调用当前工作区工具重新确认。

## 11. 日志与观测

调用侧会记录两类日志。

### 高水位日志

当占用 `>= 50%` 但还没到 `80%` 时，会记：

- `estimatedTokens`
- `contextWindow`
- `percent`
- `historyMessages`

### 压缩日志

真的发生 compact 时，会额外记：

- `removedMessages`
- `passes`
- `keptRecentTurns`
- `estimatedTokensBefore`
- `estimatedTokensAfter`
- `percentBefore`
- `percentAfter`
- `targetPercent`

这样可以直接观察：

- 是不是压缩触发太晚
- 压了几轮才收敛
- 最终还保留了多少 recent turns

## 12. 与工具结果压缩的关系

这套上下文压缩不是第一道防线。

当前链路是两层保护：

1. 单条 `tool result` 先走 [tool-result-compaction.md](./tool-result-compaction.md) 的体积控制
2. 整段历史再走本文这套“上下文预算 + 历史摘要”逻辑

前者解决“单条消息太大”，后者解决“整段历史累计太大”。

## 13. 当前已知边界

这套实现已经比旧的固定轮数截断稳定很多，但仍有几个明确边界：

- token 估算仍然是启发式，不是某个具体模型的真实 tokenizer 计数
- 如果最后只剩“summary + 一个特别大的最新 turn”，可能仍会略高于目标水位
- 结构化摘要靠关键词和预览提取，不是语义级总结，因此极隐式的决策仍可能漏掉
- 当前摘要更偏向“保留事实锚点”，不是面向自然阅读的完整 narrative

因此这套策略更适合作为：

- 运行时预算控制
- 长对话的稳定上下文折叠
- 多轮工具执行中的事实保真摘要

而不是替代真正的离线总结系统。

## 统计红线：压缩后的编造式聚合（2026-07 真机取证与根治）

30 分钟马拉松（170 工作单元、单会话、1 次压缩）暴露的失效模式：压缩后模型写收尾报告时,
**逐条个体事实全对**（事故编号/服务/根因/人数/修复时长十几处引用与生成公式完全一致）,
但**从未显式累计过的聚合量被"合理填空"**——按服务计数编成内部自洽的 5/5/5+5,真实是 7/7/6。
细节折叠后,模型对缺失的统计量倾向补一个像样的数字而不是重算。

根治（两层,均已落地）:

1. `CompactionSummaryInstruction`（packages/agent-runtime/src/agent/history/contextOSMessage.ts）
   追加统计红线——警示随压缩摘要旅行,正好出现在记忆变有损的现场;
2. `runtime.recompute-statistics` 提示词段（prompts/segments/task.ts,由 PromptState 的
   `hasCompactedContext` 门控,检测历史中的 CompactionSummaryMarker）——只在已压缩会话注入,
   不给普通会话加提示词税。

真机验证:压缩至 21% 后重问同一统计问题,模型 13 次工具调用从 incidents.jsonl 逐行重算,
答出精确 7/7/6,并**主动发现并修正了自己此前报告里的编造**。

铁律:给长任务加任何"收尾汇总"类能力时,统计断言必须可追溯到落盘产物;新的合成消息说明文
（instruction）一律引用 contextOSMessage.ts 的单源常量,不要复制字面量。

## 水位按模型真实窗口计(2026-07-18 用户裁决,200K 治理钳制已废除)

**演进史(两次反转,勿再回退)**:
1. 2026-07-11 Phase4 发现 1M 窗口下 80% 水位≈78 万 tokens 实际难以到达,百分比治理休眠,
   于是引入治理窗口 `min(模型窗口, 200K)`,整套水位按治理口径计("水位产品化")。
2. 2026-07-18 用户实锤其代价:composer 悬浮框把 1M claude 显示成 "39k/160k",且会话实际
   永远用不到 200K 以上(长文档被提前折叠/回收阶梯裁剪)——**1M 容量对会话不可用**。
   用户裁决:**水位回归按模型真实窗口百分比计**,`ContextUsageGovernedWindowTokens` 已删除,
   `contextWindow === modelContextWindow`。

理由与代价(裁决时已明示):每请求体积另有注意力路由器/microCompaction/回收阶梯三层独立
约束,水位晚触发不等于失控;业界(Claude Code/Cursor)也按真实窗口计。代价=原生 Anthropic
超 200K 的请求单价翻倍(用户走自有网关不受影响);按压后百分比校准的转交自动触发(阈值 35)
在 1M 下重新休眠(其自然触发概率本就≈0,手动入口不受影响)。

展示层配套:`ContextUsageEstimate.modelContextWindow`(真实窗口)与 `contextWindow` 现恒等;
**旧落盘估算**二者不等(200K 时代),`buildChatContextUsageDisplayMetrics` 检测到不等时按
"Token 行真实窗口 + 压缩水位附加行"渲染,避免历史数据显示成 160K。
铁律:**任何面向用户的"容量/占用"展示必须用模型真实窗口**;若未来重新引入任何形式的
窗口钳制,水位口径与展示口径必须保持分离(展示层的治理拆分逻辑仍在,直接可用)。
