# 工具结果压缩手册

> 本文只记录工具结果从运行态进入模型上下文和持久化文件时的压缩规则。  
> 聊天整体持久化链路见 [chat-session-persistence.md](./chat-session-persistence.md)。

## 目标

工具结果天然容易失控，尤其是：

- `read_file`、`read_files`
- `search_in_files`、`global_search`
- `run_command`
- 返回大 JSON 的系统/工作区工具

当前实现用两层手段控制体积：

1. 上游工具输入必须显式给范围或条数上限，避免一次产出无限大结果
2. 下游把工具结果压成两种尺寸：
   - 给模型回放用的 `serializedResult`
   - 给 UI 恢复展示用的 `displayResult`

## 入口

> 包位置提醒：`@velaros-ai/core`、`@velaros-ai/agent` 住 **VelarOS-Platform 单仓**
> （`../VelarOS-Platform/packages/{core,agent}`）；下文 `packages/**` 路径指该仓内结构。

压缩逻辑集中在：

- `packages/core/src/utils/toolResultSerialization.ts`

当前暴露两个入口：

- `serializeToolResultForModel(result)`
- `compactToolResultForDisplay(result)`

它们共用同一套算法，只是阈值不同。

## 阈值

### 模型回放阈值

- `maxSerializedLength = 8_000`（见 `ModelToolResultMaxSerializedLength`）
- `maxStringLength = 700`
- `maxDepth = 4`
- `maxArrayItems = 12`

> **注意**：`read_file` / `read_files` 在序列化前会通过 `fixReadFileMetadata` 做专项预处理——
> 若 `content` 超出模型内容预算（约 6500 字符），会按完整行截断并同步修正
> `truncated=true` / `hasMore=true` / `returnedChars` / `nextStartLine`，
> 保证模型侧元数据与实际返回内容一致。

用途：

- 写入 `SerializedMessage.toolCalls[].serializedResult`
- 后续请求把历史 `tool-result` 重放给模型

### 展示恢复阈值

- `maxSerializedLength = 12_000`
- `maxStringLength = 1_200`
- `maxDepth = 5`
- `maxArrayItems = 20`

用途：

- 写入 session workspace payload 的 `displayResult`
- 重启后恢复工具卡片、trace/debug 展示

## 算法步骤

### 1. 结构裁剪

先递归复制一份安全结果：

- 超过 `maxDepth` 的节点替换为 `"[Depth limit reached]"`
- 数组只保留前 `maxArrayItems`
- 如果数组被截断，尾部追加：

```json
{
  "__truncatedItems": 37
}
```

这一步由 `cloneToolResult()` 完成。

### 2. 字符串裁剪

复制后的对象会再走一轮字符串裁剪：

- 任意字符串超过 `maxStringLength` 时，截断并补 `…`

这一步由 `trimToolResultStrings()` 完成。

### 3. 序列化长度检查

把结果 `JSON.stringify()` 之后检查总长度：

- 如果没有超过 `maxSerializedLength`，直接返回

### 4. 逐步收紧字符串长度

如果总长度仍然超限：

- 继续用同一份结构化副本
- 把 `maxStringLength` 按一半一半往下缩
- 下限是 `96`
- 每缩一次重新 `stringify`

只要结果回到阈值内，就停止。

### 5. 最终兜底

如果即使字符串已经压到最小值，整体仍然超过阈值，就不再保留完整结构，直接改成：

```json
{
  "__truncated": true,
  "preview": "<截断后的序列化字符串>"
}
```

这样可以保证：

- 一定能进上下文
- 一定能进持久化文件
- 调试时还能看见一个稳定 preview

### 6. stringify 异常兜底

如果原始值存在循环引用，或 `JSON.stringify()` 失败：

- 退化成字符串
- 再按 `maxSerializedLength` 截断

## 当前调用点

### 运行中写入

工具完成时，渲染层会立刻把模型回放串写到 block 上：

- `apps/desktop/src/renderer/src/hooks/chat/state/stream/chatStreamToolState.ts`

写入字段：

- `block.result`
- `block.serializedResult`

这里的 `result` 还是运行态原值，方便当前会话即时展示；后续持久化时会被剥离。

### 发送消息时

历史消息序列化走：

- `apps/desktop/src/renderer/src/hooks/chat/state/session/chatSessionMessageState.ts`

规则：

- 工具消息必须带 `serializedResult`
- 不再接受原始 `result` fallback

### 主进程重放时

主进程把 `SerializedMessage` 转成模型消息时走：

- `packages/agent/src/chat/messages.ts`

规则：

- 只认 `serializedResult`
- 缺失直接抛 `VALIDATION`

## 为什么不持久化原始结果

原因有三点：

1. 模型回放真正需要的是压缩串，不是原始对象
2. UI 展示本身也会再截断，保留整份原始值收益很低
3. 原始结果最容易把 session workspace 文件撑大

所以当前策略是：

- 运行态允许短暂持有 `result`
- 持久化时只保留 `serializedResult + displayResult`

## 与工具输入上限的关系

压缩不是第一道防线。

当前高输出工具已经要求显式传入范围参数，例如：

- `read_file` 必须给 `endLine` 或 `maxChars`
- `search_in_files` 必须给 `limit` 和 `maxResultsPerFile`
- `global_search` 必须给 `limit` 和 `maxDepth`

也就是说：

- 工具 schema 负责“别查太大”
- 压缩算法负责“即使结果偏大，也别把上下文和存储撑爆”

## 整段历史的聚合预算

单条 `serializedResult` 即使按上面的算法压回 `8000` 字符，多条堆在窗口里仍可能让 tool-result 总量突破上下文预算。这条防线由 `sanitizeModelHistory` 中的 `enforceAggregateToolResultBudget` 负责：

- 默认聚合上限：`280_000` 字符（`budgetCharsCap`）。
- 保护“最近 N 条”不参与截断：`protectedRecentCount = 20`（确保最新一轮 tool-result 完整可见）。
- 超预算时按从旧到新逐条把 tool-result 内容替换为占位串，但**保留 tool-call 与 tool-result 的配对结构**（不破坏 provider validation）。

### 截断观测

发生聚合截断时，`packages/agent/src/agent/history/sanitize.ts` 会通过 `logRuntime.tag('HistorySanitize')` warn 一次，附：

```text
truncatedCount        本轮被折叠的 tool-result 条数
bytesSaved            折叠回收的总字节数
budgetCharsCap        当前预算上限
protectedRecentCount  受保护不截断的最近条数
```

`sanitizeModelHistory` 的返回类型从单纯的 `ModelHistorySanitizationResult` 升级为 `ModelHistorySanitizationOutcome`，把 `toolResultsTruncated` / `toolResultBytesSaved` 两个字段透出来给上层（目前用于日志诊断；未来可挂到 telemetry）。

### 触发位置

- `LoopHistory.prepareHistory` 用 `sanitizeHistory({ skipPerMessageBudget: true })` 跳过 per-message budget，让聚合预算在 `sanitizeHistoryForProvider` 单一调用点统一收口，避免双次截断。
- 真正的预算检查发生在 `request.ts → sanitizeHistoryForProvider → sanitizeModelHistory`。

### 与 context-compaction 的层级

```text
单条 tool result 体积 → toolResultSerialization (8k 上限)
整段 tool-result 总量 → enforceAggregateToolResultBudget (280k 聚合上限)
整个 history 上下文占用 → compactHistory (按预算折叠 turns 为 summary)
```

三层互不替代。任何一层失效都会让下一层背更大压力。

## 兼容策略

当前这套实现不再兼容旧的原始 `tool result` 持久化格式。

约束：

- `SerializedMessage.toolCalls` 只认 `serializedResult`
- session workspace payload 只认 `version: 2`
- 旧版本 payload 会被直接忽略，不做迁移

这能保证运行时只有一条数据路径，不会再回退到“原始大结果”那条链路。
