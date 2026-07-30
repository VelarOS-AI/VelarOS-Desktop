# 工具系统

## 模块范围

> 包位置提醒：`@velaros-ai/agent`、`@velaros-ai/core`、Browser / Computer / Memory（含 Knowledge 分区），
> 以及 `packages/capabilities/` 下的 Workspace、System、Office、CLI，全住 **VelarOS-Platform 单仓**
> （`../VelarOS-Platform/packages/**`）；下文 `packages/**` 路径指该仓内结构，本仓 `packages/` 下不含其源码。

- Main 注册与装配壳：`apps/desktop/src/main/tools/**`（collections 为装配壳 + 宿主专属工具）
- Generic 工具实体（builtin/workspace/context/network/richOutput，32 个已入包）：`packages/agent/src/tool-library/**`
- 通用工具策略：`packages/agent/src/tools/**`
- Browser 工具：`packages/browser/src/tools/**`
- Workspace 工具实体：`@velaros-ai/workspace/agent`（`packages/capabilities/workspace/src/agent-runtime/**`；产品壳在 `apps/desktop/src/main/tools/collections/workspace/**`）
- System 工具：`packages/capabilities/system-tools/src/**`
- Memory 工具：`packages/memory/src/tools/memory/**`
- Knowledge 工具：`packages/memory/src/knowledge/tools/knowledge/**`
- Office 工具：`packages/capabilities/office-tools/src/**`

## 职责

- 定义 LLM 可见工具 schema、描述、权限、可用性和并发安全。
- 按分类注册内建工具。
- 将 `VelaTool` 转换成 AI SDK tool。
- 根据角色、配置、session、权限过滤可见工具。

## 入口文件

- `apps/desktop/src/main/tools/ToolBootstrap.ts`
- `apps/desktop/src/main/tools/ToolRegistry.ts`
- `apps/desktop/src/main/tools/ToolCollections.ts`
- `apps/desktop/src/main/tools/ToolTypes.ts`
- `apps/desktop/src/main/tools/ToolContextTypes.ts`
- `apps/desktop/src/main/agent/DesktopAgentRuntimePolicy.ts`（Desktop 工具分类定义与 `toolOs` 状态）
- `apps/desktop/src/shared/capabilities/DesktopToolSpacePolicy.ts`（空间可见性与虚拟分类展开）
- `apps/desktop/src/shared/capabilities/DesktopPromptFeatures.ts`（prompt feature 目录与 feature ↔ category 映射）
- `packages/agent/src/tool-library/builtin/Categories.ts`
- `packages/agent/src/tools/registry.ts`
- `packages/agent/src/tools/ExecutionPolicy.ts`
- `packages/agent/src/tools/Executor.ts`

## 工具来源

| 分类                                    | 来源                                                              |
| --------------------------------------- | ----------------------------------------------------------------- |
| general / widget / rich output          | `apps/desktop/src/main/tools/collections/**`                      |
| browser                                 | `packages/browser/src/tools/Collection.ts`                        |
| workspace inspect/edit/execute/refactor | `apps/desktop/src/main/tools/collections/workspace/Collection.ts` |
| system-control                          | `packages/capabilities/system-tools/src/Collection.ts`            |
| memory / recall                         | `packages/memory/src/tools/memory/**`                             |
| knowledge                               | `packages/memory/src/knowledge/tools/knowledge/**`                |
| office                                  | `packages/capabilities/office-tools/src/index.ts`                 |

## 统一配置源头

工具系统的“配置表”不再分散在 main、runtime、renderer 各处：

Q5 mod 化之后，`@velaros-ai/core` 只保留不透明原语（`packages/core/src/types/tool.ts` 的 `ToolCategoryDefinition` / `ToolExposurePolicy`、`packages/core/src/constants/promptFeatures.ts` 的 id 归一化），**具体目录归产品与能力包所有**：

- 分类定义与 `toolOs` 默认状态：`apps/desktop/src/main/agent/DesktopAgentRuntimePolicy.ts`；包内注入分类见 `packages/agent/src/tool-library/builtin/Categories.ts`。
- 空间可见性、虚拟分类展开、分类覆盖：`apps/desktop/src/shared/capabilities/DesktopToolSpacePolicy.ts`、`DesktopToolCategoryOverrides.ts`；常驻集在 `DesktopResidentTools.ts`。
- Prompt Feature 目录、Office 子 feature、feature ↔ category 映射：`apps/desktop/src/shared/capabilities/DesktopPromptFeatures.ts`。
- 单工具暴露策略：工具 descriptor 自带的 `exposure` 字段，由所属 collection/package 声明。
- Workspace 工具名：`packages/capabilities/workspace/src/workspace-tool-names.ts`。

新增工具时，工具实现仍放在对应 collection/package；但凡涉及“模型是否看见、如何排序裁剪、受哪个 prompt feature gate 控制”，先维护上述目录，不要在 renderer 或 runtime 里另起第二套名单。

## Capability Registry

工具系统的后端能力目录由 `packages/agent/src/tools/capability-registry.ts` 维护。它是注册表之上的只读策略视图，负责把工具、类别、插件能力、可见性、驻留状态和不可用原因整理成统一 capability/page 数据。

`apps/desktop/src/main/tools/ToolRegistry.ts` 仍负责 provider 生命周期、override/restore 和 runtime tool lookup；模型可见性、类别概览和 Tool Space page 数据优先通过 Capability Registry 派生。

## 注册流程

```text
ToolService.warmup()
  -> ToolBootstrap.registerDefaults()
  -> BuiltinProvider.listTools()
  -> ToolCollectionsByCategory
  -> ToolRegistry.registerProvider()
```

## 工具调度与上下文预算

### 两阶段并发派发

`ToolExecutor.drainQueue` 把单轮内的工具调用分两阶段派发：

1. 先把所有 `isConcurrencySafe === true` 的工具一批并发执行（典型如 `ws_read` / `ws_search` 这类幂等读取）。
2. 再串行派发非 concurrency-safe 的工具（典型如 `ws_edit` / `ws_run_command` 等带写副作用的）。

意图：让"读"重叠以缩短墙钟时间，但"写改"严格串行，避免相互抢占 workspace revision 或目录状态。注册新工具时要据实标记 `isConcurrencySafe`——错标 safe 会引入并发副作用风险；错标 unsafe 会无谓拖慢只读批量。

### Tool-call / tool-result 配对不变量

`ToolExecutor.collectAll` 在 `hasPending && promises.isEmpty` 的奇异点上**抢 throw**：`new AppError('TOOL_INVARIANT', ...)`。绝不静默 break——一旦留下没有 tool-result 的 tool-call，下一轮历史就会被 provider 端 validation 拒绝。新增 dispatch 路径时必须保证"已入队的 tool-call 一定派发出执行 promise"。

### Tool schema 体积精确测量

`ToolRegistry.estimateToolSerializedCharsByName(toolContext, allowedTools)` 用当前运行模式内置的工具参数复杂度和 `z.toJSONSchema(tool.schema)` 计算每个工具序列化体积，结果按 `${tool.name}:${surfaceProfile}` 缓存（注册新版本会自动失效）。主 Agent 的 `SoloRunPlanPreparer` 和子 Agent 的 `QueryLoop` 会在每轮开头按工具名测一次，并把完整 map 复用于 `LoopHistory` 的上下文 reserve、`StreamTurn`/`QueryTurn` 的 provider request compiler、Anthropic 工具前缀 cache breakpoint 判断和相关 telemetry；如果 map 缺少当前 allowed tool，调用点会回退到 registry/AI tools JSON 估算，避免用不完整数据低估上下文。

实现注意：

- 缓存的失效点目前只有 `register`；如果未来加 `unregister` 或 hot reload 路径，记得同步清理。
- 当 `z.toJSONSchema` 抛出（罕见，自定义 zod 扩展时）会 warn-log 并回退启发式。
- `estimateToolSerializedCharsByName` 从 visible entries 直接循环填充 record，不再 `map + Object.fromEntries`；这是每轮 planning 的 schema 预算输入，不能额外构造中间 tuple 数组。
- AI SDK `inputSchema` wrapper 也按 `${tool.name}:${surfaceProfile}` 缓存；同一工具 surface 跨 turn 复用 getter/validate 闭包，工具注册、覆盖或 provider 卸载时随 schema 缓存一起清理。

### Prompt 工具目录复用

主 Agent 的 `prepareSoloRunPlanForTurn` 已经在 `preparing-tools` 阶段读取 runtime 工具目录、catalog 目录和 schema chars。`RunContext` 构建 `building-prompt` 时必须优先复用这份 prepared tool categories，只在没有 planner 产物的路径回退到 `toolContext.listToolCategories('enabled'/'all')`。这样同一 turn 不会在 planning 后再次扫描并结构化全量工具目录；最终提示词仍由本轮 `allowedTools` 再过滤一次，避免降级裁剪或 run-plan page-in 后的工具边界漂移。全量 allowed 的 enabled 分类复用原 entry，只有部分工具被裁时才分配 filtered tools 数组。

工具注册表源头也要避免重复 materialize：`ToolRegistryHelper.listCategories()` 直接复用 `listAvailableEntries()` 的过滤结果分组，不先调用 `listAvailable()` 生成完整 flat descriptor 数组。这样 run-plan 首次读取 `listToolCategories('all'/'enabled')` 时只为分类输出构造一次 descriptor。

`prepareSoloRunPlanForTurn` 对同一份 runtime category 目录的内部派生也应保持单 pass：allowed category ids、schema candidate tool names、enabled descriptors 和 prepared prompt categories 从已读取目录用显式遍历收集，避免在 hot path 上叠加 `map/filter/flatMap` 中间数组。

Runtime prompt 只对本轮已暴露工具保留逐工具 name/description 摘要。requestable/loadable 目录当前不直接渲染进系统 prompt，只做单次计数并保留分类元数据和 `hiddenToolCount`，避免为未驻留工具构造 filtered arrays 或压缩大批 description；需要找工具时走默认驻留的 `tool_map` 统一查询入口，并通过其 `op=find/page/read/map` 完成只读侦察。

Prompt build 从 filtered enabled categories 派生 `enabledToolNames` 时必须单 pass 收集，不再使用 `flatMap + map` 构造中间工具名数组；这份 set 同时驱动 `canUpdatePlan` 和 requestable hidden count。

### Run Profile

`Run Profile` 在每轮模型调用前控制本轮总提示词、工具暴露规模和默认运行策略，详见 `docs/run-profiles.md`。用户默认选择是 `auto`，运行时会根据模型 `contextWindow` 或模型 catalog 自动选择 `tiny/compact/balanced/expanded`：128k 以下走 `tiny`，128k-192k 走 `compact`，192k-1M 走稳定的 `balanced`，1M+ 可升到完全放开的 `expanded`。小模型默认只看到较小的工具工作集，并裁剪低优先级 prompt 段。用户显式开启的插件和能力分类优先于 Profile 的默认裁剪。

工具参数复杂度不再是独立外层模式，而是 Run Profile 的内部默认值：Run Profile 决定“暴露多少工具和提示词，以及默认运行策略、工具参数复杂度、Team/编排等策略”。预算层不启用插件、不授予权限、不跳过 `isAvailable`。Team 与编排属于实验能力，只能在“实验模式”中使用。

### ToolOS v2 分类状态

ToolOS v2 把“能力域”和“权限/审批/插件动作”拆开。分类事实来源是宿主注入的分类表（Desktop 在 `apps/desktop/src/main/agent/DesktopAgentRuntimePolicy.ts`），形状由 `packages/core/src/types/tool.ts` 的 `ToolCategoryDefinition` 约束，每个分类都有 `toolOs.domain` 和 `toolOs.defaultState`：

- `resident`：默认驻留，可以直接调用。
- `loadable`：可通过 `tool_replace` 换入/启用；旧 `requires_approval` 只作为内部 gate，不再是 AI 主分类状态。
- `needs_setup`：缺 workspace root、浏览器站点、连接器或其它用户动作前置。Browser/Office 这类本地插件页本身是 `loadable`，由 `tool_replace` 静默启用，不再要求用户动作卡。
- `unavailable`：当前运行态不可用或被策略阻止。

默认查询入口 `tool_map` 只暴露 `domainIds`、`toolOsStates` 和 `categoryIds` 作为工具页过滤入口，并通过 `op` 支持 `map/find/page/read` 四种只读查询；旧的 availability/category group 输入兼容层已删除。大范围找工具时优先按 ToolOS v2 domain/state 定位，再按页的 `toolOsState`、`activation.method` 和 `activation.dependencies` 决定是否直接调用、换入或处理前置依赖。

运行态默认驻留、保护卸载和可换入判断从 `toolOs.defaultState` 推导；旧的默认启用/显式开启兼容字段已从 core 类型和目录数据中删除，避免后续链路继续分叉。

工具空间只把轻量目录提供给模型：类别 id、工具名、使用场景摘要、工具页状态和 activation 信息，不把未驻留工具的具体参数 schema 写入 prompt。需要执行某个工具时，先用 `tool_map` 确认目标页，再通过 `tool_replace` 把目标工具加入下一轮可见工作集，下一轮再由 AI SDK 暴露真实 schema。Browser/Office 插件页 page-in 会同时启用对应 prompt feature 和工具分类；浏览器插件页会优先换入 `enter_browser_site`，让下一轮可以直接进入目标网站。隐藏读页和反射代理入口只保留给内部链路，不属于主模型工具空间。

分配器 advisor 是独立模型调用，不能在无意义轮次常驻运行。`prepareSoloRunPlanForTurn` 只在存在显式 allocator request，或最新用户文本不是低信号续跑/寒暄时读取 allocator catalog 并调用 advisor；`继续` / `continue` / 纯问候这类低信号轮次会跳过 catalog 与 advisor，只走确定性 run-plan。`SessionToolAllocator` 本身也只有在配置了 advisor 时才构建 advisor catalog 和 catalog-only tool map；没有 advisor 的确定性申请路径不得读取 catalog-only 工具目录。allocator 运行态目录索引必须单 pass 收集 category -> tools、tool -> category 和 runtime tool name set，后续 baseline 和 granted tool 派生复用这份索引，避免显式工具申请路径重复扫描同一份 runtime categories。启用 advisor 时，轻量 advisor catalog 与 catalog tool map 也必须从同一次 catalog 遍历产生，不能先建 tool map 再 `map/filter/flatMap` 重建目录。

`tool_replace` 对具体工具的 page-in 会进入会话级 exact-tool lease：它提高该工具在后续多轮的驻留优先级，但不是永久启用。工具成功调用会续期；连续多轮未使用后，下一轮规划会自动清理这个 exact-tool lease，让大 schema 工具从预算覆盖集合退出。类别启用、会话审批、workspace/browser 域切换仍由分类状态和权限策略管理；lease 过期只影响具体工具的预算优先级，不撤销底层权限，也不把 catalog-only 工具放进 runtime grant。

如果最近几轮 planning telemetry 持续出现 schema 预算裁剪，会话级 adaptive governor 会降低下一轮 `toolSchemaBudgetScale`，让工具驻留集更保守。这个 scale 只收缩 ContextOS 分配给工具 schema 的字符预算，不改变 ToolOS 分类状态、权限审批、插件安装状态或 catalog/runtime grant 边界；压力解除后恢复到 `1`。

Workspace、Browser、System 是 Desktop 组装的三套并列能力作用域。进入 browser site 时，`browser` 分类会自动挂载，并挂起 workspace/system/office/code-intelligence 等本地分类；切换到用户打开的 Project 会话时，会清理 active browser context，卸载 `browser` 分类，并按该会话绑定的项目 root 恢复 workspace bundle。Agent 不拥有新增、删除或切换 workspace root 的系统工具；跨区任务应派发绑定目标能力的子 Agent，或由用户切换产品会话。

### `ToolExecutionPolicy` 单实例化

`ToolExecutionPolicy` 是无状态策略类，每轮 `new ToolExecutor(toolContext, events, this.executionPolicy)` 复用 loop 构造时初始化的同一份实例，避免 hot path 上无谓 GC。新增策略字段时如果引入了内部状态（如缓存、计数器），必须重新评估实例复用是否仍然安全。

## 可见性流程

```text
ToolRegistry.toAiTools(ctx, allowList)
  -> registry helper
  -> category available
  -> system enabled
  -> role/profile allow list
  -> core metadata exposure priority / maxToolCount 裁剪
  -> prompt feature gate
  -> granted permissions
  -> tool.isAvailable(ctx)
```

## 扩展点

- 新增工具：在对应 package 或 main collection 定义 schema/execute/permission，并加入 `ToolCollectionsByCategory`。
- 新增分类：改 `apps/desktop/src/main/agent/DesktopAgentRuntimePolicy.ts` 的分类表，再按需同步 `DesktopToolSpacePolicy.ts`、`ToolCollections.ts` 和角色策略。
- 新增工具展示/裁剪语义：优先改工具 descriptor 的 `exposure` 与所属分类定义，不要在 renderer 或 runtime 再加硬编码名单。
- 新增工具上下文能力：改 `apps/desktop/src/main/agent/context/ToolContext.ts` 和对应 `*Tools.ts` helper。

## 工具说明规范

面向模型的 `description` 必须像操作手册，而不是宣传文案。Workspace kernel 工具当前使用统一结构：

```text
用途
适合
不适合/禁止
用法
示例
注意（可选）
```

新增或修改工具说明时遵守这些规则：

- 先说明工具的主要副作用和返回值边界。
- 明确什么时候应该用，什么时候不应该用或禁止用。
- 写出关键参数如何组合，尤其是互斥字段、必填上界和 revision/transactionId 这类状态字段。
- 至少给一个贴近真实调用的例子。
- 不要在描述里制造全局默认偏好；只在上下文条件满足时给选择建议。

Workspace 编辑工具有一条额外约束：只有当模型明确知道其他项目线程、session 线程或 team worker 可能同时修改同一文件时，才优先选择 `oldText`、`anchorText`、符号名、import 语义、`append_text` / `prepend_text` 这类排队后更容易安全重放的操作。如果只是当前模型自己在改，优先选择最贴合语义、最容易审 diff 的工具。

## 验证锚点

- `bun run scripts:run check:architecture`
- `bun run typecheck`

## 常见风险

- 只新增工具但忘记角色白名单，导致模型看不到工具。
- 改工具名但忘记 renderer tool rendering。
- 把可复用业务逻辑写进 `execute`，导致 team-agent、IPC 或 UI 无法复用。
