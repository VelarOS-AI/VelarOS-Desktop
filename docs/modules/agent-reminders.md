# Agent Runtime Reminder Scheduler

## 模块范围

- 代码目录：`src/main/agent/reminders/`
- 上游：`AutoVerificationHelper`、`CodingSessionTracker`、`AgentSoloModeStreamLoop`、`AgentQueryLoop`
- 下游：`ToolCategoryToolNames` / `toolContext.listTools`、`ToolCodingSessionApi.getSnapshot`
- 相关测试：`src/test/main/agent/reminders/`、`src/test/main/agent/CodingSessionTracker.test.ts`、`src/test/main/agent/utils/AutoVerificationHelper.test.ts`

## 职责

- 把所有"运行时动态提示词/提醒"统一成一种**声明式 producer + 调度器**模型。
- 让能力/工具自己声明在哪个触发器下要发什么提醒，调度器决定发不发、发哪一条。
- 提示词文案中对具体工具的引用，统一从 ToolCategory 派生，不硬编码工具名。
- 提供过期、去重、优先级和单次性（per-edit-version / one-shot / persistent）。

## 不负责

- 不替代 `PromptRegistry`（system prompt 段的注册仍走 PromptRegistry；这里只管 turn 内/post-tool 的动态 reminder 消息）。
- 不直接读写 `CodingSessionTracker` 内部状态，只通过 `CodingSessionSnapshot` 读，通过专门的 record 接口写。
- 不决定模型 loop 的注入时机（loop 该不该消费在 `AgentSoloModeStreamLoop`/`AgentQueryLoop`/`AutoVerificationHelper`）。

## 关键概念

### Trigger

```ts
type ReminderTrigger =
  | 'finishing'             // 模型不再调用工具准备收尾时
  | 'post-tool'             // 每次工具结果之后
  | 'verification-failed'   // 验证失败事件
```

### Producer

```ts
interface ReminderProducer {
  /** 全局唯一 id；同 id 后注册的覆盖前一个 */
  id: string
  /** 关注的触发器；调度器只在匹配 trigger 时考虑该 producer */
  triggers: ReadonlyArray<ReminderTrigger>
  /** 越小越靠前；同一 trigger 下命中多个时按 priority 选最高优 */
  priority: number
  /** 单次性：决定调度器如何去重 */
  scope: 'one-shot' | 'per-edit-version' | 'always'
  /** 渲染依赖的工具类别（用来从 ToolCategory 派生工具名引用） */
  capabilities?: ReadonlyArray<ToolCategoryId>
  /** 是否激活；false 时不渲染。snapshot/ctx 来自 RuntimeReminderInput */
  when: (input: RuntimeReminderInput) => boolean
  /** 渲染中文提示文本；返回 null/空时视为不发送 */
  render: (input: RuntimeReminderInput) => string | null
}

interface RuntimeReminderInput {
  toolContext: ToolContext
  snapshot: CodingSessionSnapshot
  /** 当前编辑事务版本号；per-edit-version scope 用它去重 */
  editVersion: number
  /** 自动验证模式；部分 producer（如 `coding.verification-remind-mode`）在 `when` 中读取 */
  autoVerificationMode?: AutoVerificationMode
  /** 按 ToolCategory 解析当前可见工具名（优先 `toolContext.listTools`，回退静态表） */
  capabilityToolNames: (category: ToolCategoryId) => string[]
}
```

### Scheduler

```ts
class RuntimeReminderScheduler {
  register(producer: ReminderProducer): void
  /** 返回最高优先级匹配的提醒文本与 producerId，并按 scope 标记为已发；找不到时返回 null */
  consume(trigger: ReminderTrigger, input: RuntimeReminderInput): RuntimeReminderConsumeResult | null
  /** 不消费、只查询，用于自动验证 gate 等"需要 peek 但不去重"的场景 */
  peek(trigger: ReminderTrigger, input: RuntimeReminderInput): string | null
  /** 与 peek 相同的选择逻辑，但附带 producerId（不标记已发） */
  peekWithProducer(trigger: ReminderTrigger, input: RuntimeReminderInput): RuntimeReminderConsumeResult | null
  /** 显式重置某 producer 的已发标记（例如新一批编辑使前次提醒失效） */
  resetScope(producerId: string): void
}
```

`RuntimeReminderConsumeResult` 为 `{ producerId: string; text: string }`，便于调用方在消费后把 tracker 侧标记（如 `reminderIssuedForCurrentEdits` / `verificationReminderIssuedForCurrentEdits`）与具体 producer 对齐。

## ToolCodingSessionApi

`ToolCodingSessionApi`（由 `CodingSessionTracker` 实现）暴露：

- `getReminderScheduler()`：本会话的 `RuntimeReminderScheduler`（内置 coding producers 已在 tracker 构造时注册）。
- `buildReminderInput(options?)`：打包 `snapshot`、`editVersion`、`capabilityToolNames`；可选传入 `autoVerificationMode` 供 remind 类 producer 判定。
- `finalizeReminderConsumeResult(result)`：在 `consume` / `peekWithProducer` 命中后调用，用于同步 tracker 内部版本标记（例如 post-edit producer 消费后对齐 `reminderIssuedForCurrentEdits`）。

编排代码（如 `AutoVerificationHelper`、agent loop）应直接 `getReminderScheduler().consume(trigger, codingSession.buildReminderInput(...))`，再 `finalizeReminderConsumeResult`，**不再**经过已删除的一对一转发方法。

典型触发器选择：

- 收尾轮综合提醒（post-edit / remind / 活跃失败等在 producer 层竞争优先级）→ `consume('finishing', …)`。
- 仅失败验证提醒、且不希望与 `finishing` 上其它 producer 混排时 → `consume('verification-failed', …)`（仅订阅该触发器的 producer 会参与）。

`AutoVerificationHelper.buildVerificationReminder` / 失败跟进等改为复用 scheduler + 上述 finalize；若调度器不可用则回退到 `CodingReminderRenderers` 中的纯函数渲染。

## 后续 PR（验证「只改 producer」）

当前内置 producers 已覆盖 coding 会话的主路径；**「接入新提醒只需改 producer」** 还需后续把更多 helper（如 chat-session、memory 类动态提示）迁入同一调度模型，以证明扩展成本确实收敛在 producer 注册处。

### Per-edit-version 过期

`scope === 'per-edit-version'` 的 producer 由调度器结合 `input.editVersion` 去重；每当 `recordToolResult` 写入新的编辑事务，`editVersion` 自动 +1，老 reminder 立即失效，新一批改动可以再次触发同一 producer。

### 工具名派生

任何 reminder 文案需要引用具体工具时（如"建议运行 typecheck/lint"），通过 `capabilityToolNames(category)` 拿名字，而不是写死字符串。当 `ToolCollections.ts` 改了工具名或类别归属，提示词文本会自动跟着变。

## 内置 Producer

| id | trigger | scope | capabilities | 用途 |
|----|---------|-------|--------------|------|
| `coding.post-edit-finishing` | `finishing` | `per-edit-version` | `workspace-edit/inspect/execute` | 收尾轮提醒批量收口和验证策略 |
| `coding.failed-verification` | `finishing` + `post-tool` | `per-edit-version` | `workspace-inspect/execute` | 验证失败后的修复提醒 |
| `coding.verification-remind-mode` | `finishing` | `per-edit-version` | `workspace-execute` | remind 模式下的终态提醒 |

后续接入 producer 时，只需把它加进 `createBuiltInCodingReminderProducers()`（或新建 producer 模块并在 tracker 侧注册），编排层保持 `consume` + `finalizeReminderConsumeResult` 即可。

## 扩展点

- 新增提醒：在 `CodingReminderProducers.ts`（或新建 producer 文件）里声明 producer 并注册。
- 新增触发器：扩展 `ReminderTrigger` 类型，并在调用方（loop / executor）显式 `consume(...)`。
- 自定义工具名解析：传入自己的 `capabilityToolNames` 实现（例如限制只展示已启用的工具）。

## 文档同步触发点

修改提醒触发时机、声明式 producer 列表、注入入口（finishing/post-tool/verification-failed）时，同步本文档以及 [agent-runtime.md](./agent-runtime.md)。
