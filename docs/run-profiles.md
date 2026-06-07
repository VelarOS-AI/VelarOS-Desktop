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

| Profile | 用户文案 | 适用对象 | 默认行为 | 工具/提示词 |
| --- | --- | --- | --- | --- |
| `tiny` | 极简 | 低于 128k 上下文模型 | fast + preset tools + solo + 实验关 | 64k schema chars，12 个工具软护栏，12k prompt chars |
| `compact` | 轻量 | 128k-192k 上下文模型 | fast + guided tools + solo + 实验关 | 140k schema chars，36 个工具软护栏，40k prompt chars |
| `balanced` | 均衡 | 192k-1M 上下文模型的稳定档 | balanced + direct tools + solo + 实验关 | 240k schema chars，96 个工具软护栏，140k prompt chars |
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

- `tool_request`
- `tool_list_names`
- `tool_batch`
- `tool_map` / `tool_find` / `tool_page` / `tool_replace`
- `workspace_roots`
- `show_user_action_cards`
- `update_plan` / `get_plan`
- `switch_run_profile`

复杂任务需要项目、命令、浏览器或插件时，优先用 `tool_request` 提交压缩后的用户意图、期望能力和目标对象；也可以用 `tool_find/tool_page` 查工具页摘要。需要执行时用 `tool_replace` 或 `tool_batch` 换入目标页，下一轮 AI SDK tools 再真实暴露目标工具和完整参数 schema。主模型路径不暴露 `tool_read`/`tool_reflect`。

## Runtime 流程

```text
ExecutionCoordinator
  -> resolveRunProfilePolicyForRuntime(requested profile + selected model)
  -> pass profile defaults as internal execution policy
SoloStreamLoop turn start
  -> resolveRoleRuntime() 得到实际 provider/model/contextWindow
  -> model resolver refreshes run profile policy before provider request options
  -> prepareSoloRunPlanForTurn consumes the resolved policy
  -> apply profile defaults / auto-enabled non-plugin categories
  -> resolveSoloLoopTools()
  -> applyRunProfileToolExposure(schema memory budget + soft tool count)
  -> build system prompt with promptBudget
  -> emit turn context telemetry
  -> stream model with filtered tools
```

运行档位不授予权限、不启用插件、不绕过工具可用性。它只决定本轮 AI SDK tools 的可见工作集：以预估 schema 字符数为主预算，`maxToolCount` 只是软护栏；用户显式 page-in、热工具和常用控制工具会获得更高驻留优先级，但不能无限绕过固定内存空间。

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

## 实验能力

实验能力会显著增加上下文、步骤数或调度复杂度，因此需要明确进入“实验模式”：

- `team`：多 Agent Team 执行。
- `orchestrator`：Solo 编排执行。

前端会把实验能力 chip 标成红色；普通能力 chip 统一使用蓝色。非 `expanded` 模式下，前端会禁用这些开关，执行入口也会把对应请求降回稳定路径。

## 代码结构

核心定义集中在 `packages/core/src/constants/runProfiles.ts`，每个 profile 只分三层：

- `budget`：工具 schema 字符数、工具数量软护栏和系统提示词长度上限。
- `defaults`：运行策略、工具参数复杂度、Solo/Team、编排默认值。
- `ExperimentalRunFeatureDefinitions`：实验能力与所需运行模式。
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

## 后续

- 让模型申请升级运行模式时展示轻量卡片，避免悄悄膨胀上下文。
- 继续把 Workspace/Browser/Office 的常用工具做成 `preset/guided` surface，让 `compact` 更可用。
