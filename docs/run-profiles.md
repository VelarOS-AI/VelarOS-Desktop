# Run Profiles

> 状态：Run Profile 是聊天页 `+` 菜单里的总开关。子 Agent 并行派发（`dispatch_agent`）在所有 profile 下默认可用；实验编排由 `expanded` 默认开启，并只在实验档位作为内置默认行为。

## 背景

不同模型的上下文窗口、推理速度和 schema 理解能力差异很大。本地 Ollama 之类的小模型常见只有 32k 上下文，如果仍注入完整系统提示词、插件说明、Office/Browser/Workspace 大 schema，很容易出现：

- 请求前就被 prompt 和工具 schema 塞满。
- 模型花大量时间读工具而不是做任务。
- 小模型看见复杂 schema 后乱填参数，失败后又没有足够上下文修正。

所以需要一个统一的运行档位层，在每轮模型调用前决定：

- 当前模型适合哪个预算档位。
- 本轮最多暴露多少工具。
- 系统提示词最多保留多少字符。
- 默认运行策略、工具参数复杂度、Solo/Team 和编排模式。
- 是否自动启用非插件实验能力。

## Profile 等级

> **实况校正（2026-07-30）**：`RunProfileId` 现在只有 **`compact` / `balanced` / `expanded` 三档**
> （`@velaros-ai/core/types` 的 `runProfile.ts`），**`tiny` 档已删除**——下表 `tiny` 行、`< 128000` 解析行
> 与「Tiny Global Tools」一节均为决策史，实际低窗口模型落 `compact`。各档具体预算数值以
> `packages/agent/src/agent/RuntimeProfiles.ts` 的 `RunProfileDefinitions` 为准（下表数值为旧版留档）。

| Profile    | 用户文案 | 适用对象                           | 默认行为                                                      | 工具/提示词                                                                                |
| ---------- | -------- | ---------------------------------- | ------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `tiny`     | 极简     | 低于 128k 上下文模型               | fast + preset tools + solo + 实验关                           | 64k schema chars，12 个工具软护栏，12k prompt chars                                        |
| `compact`  | 轻量     | 128k-192k 上下文模型               | fast + guided tools + solo + 实验关                           | 140k schema chars，36 个工具软护栏，40k prompt chars                                       |
| `balanced` | 均衡     | 192k-1M 上下文模型的稳定档         | balanced + direct tools + solo + 实验关                       | 240k schema chars，96 个工具软护栏，140k prompt chars                                      |
| `expanded` | 实验模式 | 1M+ 上下文模型或显式选择的终极形态 | deep + expert tools + solo，默认开启实验编排，Team 可手动开启 | run-profile 层不限制工具数量、schema chars 或 prompt chars，并自动启用 `web` / `knowledge` |

用户侧默认选择是 `auto`，运行时再按模型上下文窗口解析成实际 profile：

- `contextWindow < 128000`：`tiny`
- `contextWindow < 192000`：`compact`
- `contextWindow >= 1000000`：`expanded`
- 其他：`balanced`

运行时优先使用 provider 返回的 `contextWindow`；缺省时按模型名回查 catalog；模型未知时使用 128k 兜底，因此不会因为缺少窗口元数据直接进入大档位。`balanced` 是 200k/400k 等常见强模型的稳定档，目标是保留绝大多数上下文与工具能力，同时仍保留硬预算，避免大模型场景下无界膨胀。`expanded` 允许在 1M+ 上下文模型自动进入，也可以由用户或模型显式选择；它代表完全放开的实验形态，允许更高不确定性。

用户或模型显式选择具体 profile 时，优先于自动判断；重新选择 `auto` 会恢复自动判断。

选择 Profile 是唯一的外层运行策略入口。插件、技能、风险确认等仍是独立能力/安全开关；运行策略、工具参数复杂度和编排默认值由 Profile 内置派生，不再作为并列会话开关。

**Team 模式变更：** 旧版静态 DAG Team 已从主路径移除。复杂任务由主 Agent 通过 `dispatch_agent` 工具按需并行派发子 Agent；详见 [team-agent.md](./modules/team-agent.md)。

## Tiny Global Tools

`tiny` 不承担复杂执行，不注入大段工具链说明，不默认暴露 workspace、browser、office、shell、插件或专家入口。它只保留少量高频控制工具；复杂工具以 ContextOS 工具页摘要存在，需要时通过轻量工具目录查询和换入：

- ToolOS 内核：`tool_map` / `tool_replace`
- 基础工作区与命令入口：`read` / `list` / `grep` / `bash` / `get_project_info` / `ws_edit`
- 目标模式入口：`get_goal` / `create_goal` / `update_goal`

复杂任务需要项目、命令、浏览器或插件时，先用 `tool_map` 查询工具页状态、完整工具名索引和 activation 信息；需要一类能力或某个 loadable 工具时，用 `tool_replace` 换入目标页，下一轮 AI SDK tools 再真实暴露目标工具和完整参数 schema。主模型路径不暴露隐藏读页和反射代理入口。

## Runtime 流程

```text
ExecutionCoordinator
  -> resolveRunProfilePolicyForRuntime(requested profile + selected model)
  -> pass profile defaults as internal execution policy
SoloStreamLoop turn start
  -> resolveRoleRuntime() 得到实际 provider/model/contextWindow
  -> model resolver refreshes run profile policy before provider request options
  -> prepareSoloRunPlanForTurn consumes the resolved policy
  -> prune expired exact-tool leases and reuse stable planning snapshots when possible
  -> compute adaptive tool schema budget scale from recent planning telemetry
  -> apply profile defaults / auto-enabled non-plugin categories
  -> resolveSoloLoopTools()
  -> applyRunProfileToolExposure(adaptive schema memory budget + soft tool count)
  -> build system prompt with promptBudget
  -> emit turn context telemetry
  -> stream model with filtered tools
```

运行档位不授予权限、不自动启用插件、不绕过工具可用性。它只决定本轮 AI SDK tools 的可见工作集：以预估 schema 字符数为主预算，`maxToolCount` 只是软护栏；用户或模型通过 `tool_replace` 显式 page-in 的插件页会静默启用对应能力，显式 page-in 的热工具和常用控制工具会获得更高驻留优先级，但不能无限绕过固定内存空间。

Capability planner 在同一轮内会复用已解析的 enabled category 集合；保护工具、workspace 核心工具和预算覆盖工具从这份集合单 pass 收集，避免在工具裁剪前为同一批 enabled tools 反复构造 `flatMap/map/some` 中间数组。

连续稳定轮次会复用会话内 `TurnPlanningSnapshot`，只缓存工具目录、可见分类、schema 字节估算等昂贵中间态，不缓存最终 `AgentRunPlan`。最终意图、恢复策略、证据状态、bootstrap reminder 和验证 gate 每轮仍重新计算。snapshot 签名包含 provider/model/window/profile、角色工具、当前可见工具、启用分类、budget override 工具和 workspace root 状态；出现新的工具页换入计划或运行边界变化时直接走全量规划，避免权限状态被旧快照短路。

具体工具 page-in 现在是带 TTL 的 lease，而不是永久预算覆盖。`enableToolNames()` 会把工具加入 exact-tool lease，成功调用会续期；每轮规划入口会清理连续多轮未使用的 exact-tool lease。分类级启用、审批、profile 自动分类和 workspace/browser 域切换仍按原有类别状态管理，不受 exact-tool lease TTL 影响。

会话还会把最近几轮 turn planning telemetry 反馈给 ContextOS 的工具 schema 预算。连续多轮出现 schema 预算裁剪时，下一轮会降低 `toolSchemaBudgetScale`，只影响本轮可驻留工具的 schema 字符预算；模型物理上下文窗口、权限、分类启用和最终 `AgentRunPlan` 的其它决策仍每轮重新计算。压力消失后 scale 回到 `1`，避免长期惩罚偶发的大工具调用。

主 Agent 本轮工具 schema 字符数在 `prepareSoloRunPlanForTurn` 阶段按工具名测一次，随后复用于 `LoopHistory` 的上下文 reserve、tool schema telemetry、`StreamTurn` 的 provider request compiler 和 Anthropic 工具前缀 cache breakpoint 判断。`building-prompt` 也复用同一阶段整理出的 prepared tool categories，只按最终 `allowedTools` 再过滤，不重新扫描 `listToolCategories('enabled'/'all')`；requestable/loadable 目录只保留分类和 hidden count，不压缩未驻留工具 description。子 Agent 路径由 `QueryLoop` 在每轮 query turn 前测一次，并把同一份 map 传给 `LoopHistory` 和 `QueryTurn`。这样避免同一 turn 在 planning、building-prompt、provider compile 三段重复调用 schema/目录估算接口；降级收窄工具集时仍按当前 allowed tools 从同一 map 求和。

工具空间启动调度只在最新用户意图带有明确能力需求时主动运行；对 `继续` / `continue` / 纯寒暄等低信号轮次，`prepareSoloRunPlanForTurn` 会跳过目录侦察提醒，只保留确定性的 run-plan 计算。

Workspace 与 Browser 是互斥运行域：进入 browser site 后，browser 分类会自动挂载，本地 workspace/system/office/code-intelligence 分类会从当前会话工作集卸载；切回项目 root 或退出 browser 后，系统按当前项目 root 状态恢复项目工具分类。

## 与工具参数复杂度的关系

工具参数复杂度已经收敛为 Run Profile 的内部默认行为：

- `Run Profile` 控制“总量和运行策略”：工具数量、系统提示词长度、低优先级上下文裁剪、运行策略、工具参数复杂度、Solo/Team 和编排默认值。
- 四个具体运行档位按位置内置对应四个工具参数复杂度：`tiny -> preset`、`compact -> guided`、`balanced -> direct`、`expanded -> expert`。
- 用户和模型不再单独切换工具参数复杂度；需要更强或更省的工具表面时，统一切换运行模式。

因此外层组合被简化为单个运行模式选择，例如：

- `tiny`：低于 128k 上下文时的基础档，保留启动盘和常用路由提示。
- `compact`：128k-192k 上下文的轻量档，保留常用能力并适度压缩。
- `balanced`：192k-1M 上下文的稳定档，保留绝大多数内容但仍有硬预算。
- `expanded`：1M+ 或显式实验档，完全放开预算并使用高级工具参数复杂度。

`auto` 会在运行时按模型上下文窗口解析成具体档位，并应用该档位的内部默认值。

## 实验能力（已退役，留档）

> **本节整体被取代**：`ExperimentalRunFeatureDefinitions` 这套「实验能力开关」在代码里**已不存在**
> （`team` / `orchestrator` 两项：实验编排器 2026-07 整体移除，多 Agent 编排现走 `dispatch_agent`
> 与 `run_agent_workflow`，见 [workflow-orchestration.md](./workflow-orchestration.md)）。
> 现存的「实验」轴只剩 `expanded` 档位本身受云端 `experimentalFeatures` entitlement 门控。
> 下文保留作决策史。

实验能力会显著增加上下文、步骤数或调度复杂度，因此需要明确进入“实验模式”：

- `team`：多 Agent Team 执行。
- `orchestrator`：Solo 编排执行。

前端会把实验能力 chip 标成红色；普通能力 chip 统一使用蓝色。非 `expanded` 模式下，前端会禁用这些开关，执行入口也会把对应请求降回稳定路径。

## 代码结构

核心定义集中在 `packages/agent/src/agent/RuntimeProfiles.ts` 的 `RunProfileDefinitions`
（`@velaros-ai/agent` 住 **VelarOS-Platform 单仓**：`../VelarOS-Platform/packages/agent`；类型在
`@velaros-ai/core/types` 的 `RunProfileDefinition`。旧的 `packages/core/src/constants/runProfiles.ts` 已不存在），
每个 profile 只分三层：

- `budget`：工具 schema 字符数、工具数量软护栏和系统提示词长度上限。
- `defaults`：运行策略（thinkingDepth）、工具表面 profile、模型请求策略默认值。
- `automaticToolCategories`：运行时自动启用的非插件工具类别。

前端只保留运行模式入口；执行入口和模型运行时通过 `resolveRunProfilePolicyForRuntime` 派生 `defaults`、`budget` 和 `automaticToolCategories`。新增维度时优先扩展这三层或新增同级分层，不把字段散落到 UI 和执行入口。

## Prompt 裁剪

`ContextBuilder` 在最终组装 XML prompt 前应用 `promptBudget`。裁剪规则：

- 不裁用户追加提示词。
- 不裁 P0/P1 核心身份和关键规则。
- 从低优先级、大体积片段开始移除。
- 被裁片段写入 `skippedPromptSegments`，原因包含 `trimmed by run profile ...`，调试面板可追踪。

这保证小模型能先拿到最重要的规则和当前任务上下文，而不是被低价值说明挤爆。

## Telemetry

每轮 `turn-context` 增加 `runProfileTelemetry`：

- `profile` / `reason`
- `contextWindow`
- `maxToolCount` / `maxToolSchemaChars` / `maxSystemPromptChars`
- `baseAllowedToolCount` / `exposedToolCount`
- `droppedToolCount` / `droppedTools`
- `systemPromptChars`
- `promptTrimmedSegmentCount`

调试面板用这份遥测判断本轮到底省掉了什么，而不是靠猜。

后端会话还记录轻量的 turn planning telemetry：`cacheHit`、`categoryListCalls`、`schemaEstimateCalls`、`estimatedToolSchemaChars`、`toolSchemaBudgetScale`、`residentToolCount`、`droppedToolCount`、`expiredToolNameLeases` 等。分类摘要只保留 category id 和工具数量，不携带工具名数组；snapshot signature 对外只暴露短 hash，不发送内部完整 JSON cache key，避免 turn-context/debug snapshot 因诊断明细继续膨胀。它用于优化 `preparing-tools` / `building-prompt` 热路径，并驱动保守的工具 schema 自适应预算；这些诊断留在 runtime/debug 侧，不作为模型稳定上下文常驻内容。

## 后续

- 让模型申请升级运行模式时展示轻量卡片，避免悄悄膨胀上下文。
- 继续把 Workspace/Browser/Office 的常用工具做成 `preset/guided` surface，让 `compact` 更可用。
