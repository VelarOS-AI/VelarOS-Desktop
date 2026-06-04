# Run Profiles

> 状态：Run Profile 是聊天页 `+` 菜单里的总开关。子 Agent 并行派发（`dispatch_agent`）在所有 profile 下默认可用；编排模式不再要求 `expanded`。

## 背景

不同模型的上下文窗口、推理速度和 schema 理解能力差异很大。本地 Ollama 之类的小模型常见只有 32k 上下文，如果仍注入完整系统提示词、插件说明、Office/Browser/Workspace 大 schema，很容易出现：

- 请求前就被 prompt 和工具 schema 塞满。
- 模型花大量时间读工具而不是做任务。
- 小模型看见复杂 schema 后乱填参数，失败后又没有足够上下文修正。

所以需要一个统一的运行档位层，在每轮模型调用前决定：

- 当前模型适合哪个预算档位。
- 本轮最多暴露多少工具。
- 系统提示词最多保留多少字符。
- 默认思考深度、工具模式、Solo/Team 和编排模式。
- 是否自动启用非插件实验能力。

## Profile 等级

| Profile | 用户文案 | 适用对象 | 默认行为 | 工具/提示词 |
| --- | --- | --- | --- | --- |
| `tiny` | 极简 | 32k 左右本地/小模型 | fast + simple tools + solo + 实验关 | 32k schema chars，6 个工具软护栏，4k prompt chars |
| `compact` | 轻量 | 成本敏感或中等上下文模型 | fast + standard tools + solo + 实验关 | 80k schema chars，18 个工具软护栏，16k prompt chars |
| `balanced` | 均衡 | 默认聊天和编码任务 | balanced + full tools + solo + 实验关 | 120k schema chars，64 个工具软护栏，60k prompt chars |
| `expanded` | 实验模式 | 大上下文强模型 | deep + advanced tools + solo，默认开启实验编排，Team 可手动开启 | 320k schema chars，128 个工具软护栏，并自动启用 `web` / `knowledge` |

用户侧默认选择是 `auto`，运行时再按模型上下文窗口解析成实际 profile：

- `contextWindow <= 32768`：`tiny`
- `contextWindow <= 128000`：`compact`
- `contextWindow > 400000`：`expanded`
- 其他：`balanced`

用户或模型显式选择具体 profile 时，优先于自动判断；重新选择 `auto` 会恢复自动判断。

选择 Profile 只是设置一组默认值。用户随后单独打开插件、工具模式或其它开关时，显式选择优先于 Profile 的默认策略；预算裁剪会保留这些显式开启能力对应的工具。

**Team 模式变更：** 旧版静态 DAG Team 已从主路径移除。复杂任务由主 Agent 通过 `dispatch_agent` 工具按需并行派发子 Agent；详见 [team-agent.md](./modules/team-agent.md)。

## Tiny Global Tools

`tiny` 不承担复杂执行，不注入大段工具链说明，不默认暴露 workspace、browser、office、shell、插件或专家入口。它只保留少量高频控制工具；复杂工具以 ContextOS 工具页摘要存在，需要时通过 `tool_space` 查询和换入：

- `tool_space`
- `tool_reflect`
- `show_user_action_cards`
- `update_plan` / `get_plan`
- `switch_run_profile`

复杂任务需要项目、命令、浏览器或插件时，先用 `tool_space find/page/read` 找工具页；需要完整 schema 时用 `tool_space replace` page-in，下一轮 AI SDK tools 再真实暴露目标工具。偶发一次性隐藏调用可以走 `tool_reflect`，但仍受执行策略、风险确认和审计约束。

## Runtime 流程

```text
SoloStreamLoop turn start
  -> resolveRoleRuntime() 得到模型和 contextWindow
  -> resolveRunProfileForRuntime(auto or explicit run profile)
  -> apply profile defaults / auto-enabled non-plugin categories
  -> resolveSoloLoopTools()
  -> applyRunProfileToolExposure(schema memory budget + soft tool count)
  -> build system prompt with promptBudget
  -> emit turn context telemetry
  -> stream model with filtered tools
```

运行档位不授予权限、不启用插件、不绕过工具可用性。它只决定本轮 AI SDK tools 的可见工作集：以预估 schema 字符数为主预算，`maxToolCount` 只是软护栏；用户显式 page-in、热工具和常用控制工具会获得更高驻留优先级，但不能无限绕过固定内存空间。

## 与工具模式的关系

这两组选项是正交的：

- `Run Profile` 控制“总量和默认策略”：工具数量、系统提示词长度、低优先级上下文裁剪，以及思考深度、工具模式、Solo/Team、编排默认值。四个具体运行档位按位置默认对应四个工具模式：`tiny -> preset`、`compact -> guided`、`balanced -> direct`、`expanded -> expert`。
- `Tool mode` 控制“单个工具的复杂度”：同一个工具给模型看 `simple/standard/full/advanced` 哪种参数形态。

因此组合是允许的，例如：

- `tiny + standard`：小模型只看到少量全局工具；工具模式影响很小。
- `tiny + simple`：最省上下文，适合本地小模型。
- `balanced + simple`：工具数量正常，但单工具参数保持简单。
- `实验模式 + advanced`：强模型和大上下文场景。

运行档位会在用户选择时设置工具模式默认值；之后用户或模型显式切换工具模式时，以显式选择为准。`auto` 只影响运行档位解析，不直接改其它开关。

## 实验能力

实验能力会显著增加上下文、步骤数或调度复杂度，因此需要明确进入“实验模式”：

- `team`：多 Agent Team 执行。
- `orchestrator`：Solo 编排执行。

前端会把实验能力 chip 标成红色；普通能力 chip 统一使用蓝色。非 `expanded` 模式下，前端会禁用这些开关，执行入口也会把对应请求降回稳定路径。

## 代码结构

核心定义集中在 `packages/core/src/constants/runProfiles.ts`，每个 profile 只分三层：

- `budget`：工具 schema 字符数、工具数量软护栏和系统提示词长度上限。
- `defaults`：思考深度、工具模式、Solo/Team、编排默认值。
- `ExperimentalRunFeatureDefinitions`：实验能力与所需运行模式。
- `automaticToolCategories`：运行时自动启用的非插件工具类别。

前端只通过纯函数把 `defaults` 应用到 composer draft；运行时只读取 `budget` 和 `automaticToolCategories`。新增维度时优先扩展这三层或新增同级分层，不把字段散落到 UI 和执行入口。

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
