# 工具结果截断根治：预算体系、数据保全与续读契约

2026-07-16 真机取证（Downloads 整理会话:一个 `ls` 级任务被裁剪管线逼成 9 轮空转,
模型三连 recall 也取不回第 51–137 条目录项）后的系统性修复。改动上下文/工具结果
管线前必读;设计对标 Claude Code 的做法:**大预算单发、当轮原样直达、裁剪显式且自带
可用的续读通道、压缩只动历史不动当轮、截断永远不算失败**。

## 曾经的缺陷链（全部 file:line 实证）

1. **写入即销毁**：`packages/core/src/utils/toolResultSerialization.ts`（`@velaros-ai/core` 住 **VelarOS-Platform 单仓**
   `../VelarOS-Platform/packages/core`）的
   `ModelToolResultLimits`（曾 50 条/8000 字符,写死、不看压力）在历史写入时裁剪,
   而渲染层持久化的 `serializedResult` 就是这份裁剪产物——**≤12K 的结果,第 51 条起
   在所有存储中不存在**,`context:recall` 只能回放毒化副本。`nextOffset` 标记无任何
   工具接受,是死接口。
2. **当轮免裁装错层**：豁免在编译层（`ProviderRequestCompiler.dedupeToolResultMessages`,
   「当轮可用、次轮回收」）,而 12K 阈值句柄化在更上游的工具执行时刻
   （`kernel/tool-output-store.ts`）,当轮新鲜结果照样变存根,再被 8000 对半砍成 ~4K。
3. **系统自我攻击**：`PromptState.collectRecentToolFailures` 把 `truncated:true`、
   连同上下文系统自产的 `excerptTruncated:true` 折叠信封都记成"工具失败",无时间窗,
   凑满 2 条即永久注入「交互恢复提醒」,把裁剪层造成的补查指控成模型空转。
4. **原文 blob 被 GC**：渲染层增量保存的 `mergeContentAddressedToolResults` 按 hash
   过滤,内核大结果原文（hash=原文而信封只带引用）必被丢弃,信封上的召回指引变死链。

## 现行预算体系（单源:toolResultSerialization.ts）

| 档位 | 用途 | maxSerializedLength | maxArrayItems | maxStringLength |
| --- | --- | --- | --- | --- |
| `ModelToolResultLimits` | 模型视图（历史写入/回放重裁） | 32,000 | 400 | 2,000 |
| `RecallToolResultLimits` | **持久化/召回数据源**（serializeToolResultForRecall） | 400,000 | 5,000 | 16,000 |
| `DisplayToolResultLimits` | UI displayResult | 60,000 | 20 | 1,200 |
| kernel `DefaultProjectionChars` | 当轮句柄化阈值（tool-output-store.ts） | 24,000 | — | — |

架构不变式：**存储全保真（Recall 档）,视图按预算裁（Model 档）**。
- 渲染层四个持久化点（chatStreamToolState / chatStreamWorkerThreadState /
  chatSessionMessageState / chatSessionWorkspacePayloads）一律走
  `serializeToolResultForRecall`;模型预算收敛发生在 `turn.ts` 历史写入与
  `sanitize.ts` 回放重裁（>32K 才重裁）。
- kernel 阈值必须**略低于**模型档预算:超大结果走「头尾摘要+可召回句柄」信封,
  而不是盲目字符对半砍。

## 续读契约（现在是真的）

- 数组超 400 条时模型视图带 `{__truncatedItems,jsonPath,nextOffset}` 标记;
  `context:recall` 新增 `offset` 参数:`ref + jsonPath + offset=nextOffset` 按 maxChars
  预算装填条目并返回新的 `nextOffset` 直到读完。分页读不吃 repeated 告警
  （offset 已纳入检索去重键）。
- `PayloadReader.paginateJsonPathSelection` 保证单条目超预算也有推进（字符截断兜底）。

## 铁律

- **任何"为省上下文"的裁剪禁止发生在持久化写路径上**——那是数据销毁,不是省预算。
  预算收敛只允许发生在模型视图（历史写入/回放/路由折叠）。
- **截断 ≠ 失败**：失败分类器只认 error-text/`^Error:`/`command not found`/
  `"success":false`,且只扫尾部 24 条消息窗口。新加截断类标记时不得进失败分类。
- **裁剪必须带可用的续读通道**：新增截断标记前先确认对应工具真的接受续读参数。
- **静默否决模型显式意图 = bug**（模型要 limit:200 就不许中游砍到 50）——本次事故
  就是 ForgivingSchema 铁律⑦ 在序列化层的违例。
- 折叠信封引用的 `ctx-payload:*` 原文 blob 受引用扫描保护
  （`PayloadStore.collectReferencedContextPayloadKeys`）,改 GC 逻辑前先确认引用链。

## 验证

- `bun run check` 全绿（schema 零参数退化检查含 context:recall 新 offset 参数）。
- 真机基准：让模型整理 ~137 项的 Downloads 目录,应 1–2 轮拿到完整列表并给出方案
  （修复前 9 轮）;`bun run agent-lab run --suite friction` 回归门必过。
