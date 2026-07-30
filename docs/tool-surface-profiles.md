# Tool Surface Profiles

> # ⚠️ 设计史（2026-07-30 归档，QD 三段）
>
> **本文不是当前实现，不要照它接线。** Tool Surface 已收敛成 Run Profile 的内部 schema adapter：
> 机制骨架还在跑，但正文的模型侧控制面、类型形状与「已落地切片」第二阶段都不成立。逐条修实的成本
> 高于价值，故整体降级为设计史，登记见 [archive/readme.md](./archive/readme.md)。
> **接线一律以代码为准**：`../VelarOS-Platform/packages/agent/src/tools/ExecutionPolicy.ts`（surface
> 解析与 fallback）+ `apps/desktop/src/main/tools/ToolRegistry.ts`（`toAiTools` 侧选择）+
> `../VelarOS-Platform/packages/agent/src/agent/RuntimeProfiles.ts`（档位默认映射）。
> 用户可见档位的现行事实见 [run-profiles.md](./run-profiles.md)。
>
> ## 仍成立的部分
>
> - **三条正交轴**（能力域 / 风险授权 / 表面复杂度）的切分，以及「表面复杂度不得做成第二套外层
>   控制面」这条判决——现行形态正是这么收的。
> - **根因判断**：「只改 `toAiTools` 不改执行链路 = 看起来能用、实际执行端校验失败」。现行代码确实
>   让注册表与 `ToolExecutionPolicy` 共读同一个 `ctx.codingSession.getToolSurfaceProfile()`。
> - **Surface fallback 表**、「没有 `surfaces` 的工具保持现状」、「`normalize` 只做参数转换不得有
>   副作用」——仍是 `ExecutionPolicy` 里 surface 解析的实际规则。
> - **Schema 遥测**：`currentProfile` / `currentSerializedChars` / baseline `direct` /
>   `savedChars` 仍在产出（`../VelarOS-Platform/packages/agent/src/agent/SoloLoopTelemetryBuilder.ts`），
>   调试面与上下文水位读的是这份真实值。
>
> ## 已被取代的部分（逐条，附现行落点）
>
> | 正文内容 | 现状 | 现行落点 |
> | --- | --- | --- |
> | `type ToolSurfaceProfileId = 'preset' \| 'guided' \| 'direct' \| 'expert'` | 已改 opaque `string` + `ToolSurfaceProfileDefinition`（id/label/description）；四个名字仍是档位默认值里实际在用的取值，但不再是封闭联合 | `../VelarOS-Platform/packages/core/src/types/tool.ts` |
> | 默认映射含 `tiny -> preset` | `tiny` 档已删除；现行三档 `compact -> guided` / `balanced -> direct` / `expanded -> expert` | `RunProfileDefinitions`（`../VelarOS-Platform/packages/agent/src/agent/RuntimeProfiles.ts`），说明见 [run-profiles.md](./run-profiles.md) |
> | 模型侧保留 `switch_run_profile`，「预算或参数复杂度不够时申请更高运行模式」 | **该工具不存在**（全仓零命中）。`setRunProfile` 只从 renderer composer draft 调用，即只有用户能切档；模型侧自助升降档链路从未落地 | `useChatComposerDraftState.ts` → `CodingSessionTracker.setRunProfile` |
> | `+` 菜单五项 `Auto / Minimal / Light / Balanced / Experimental` | 现为 `auto` + 三档（文案：轻量 / 均衡 / 实验模式） | [run-profiles.md](./run-profiles.md) |
> | 「已落地切片」第二阶段：Workspace / Browser / Office 高频工具接入分层 | **未落地**。全仓只有 `show_user_action_cards` 一个工具声明 `surfaces` | `apps/desktop/src/main/tools/collections/builtin/UserActionCard.tool.ts`（唯一一处） |
> | `velaros_workspace_prepare_edit` 的三档 surface | 工具本身已不存在，工作区编辑收敛为 `ws_edit` 单入口 | [modules/tools.md](./modules/tools.md) |
> | 「测试」章的必须覆盖清单 | 本仓**不设单测层**（`tests/` 已整体退役） | CLAUDE.md「质量门策略」：规则做成 check 链检查或 agent-lab 场景 |
> | 「UI 接入计划」「开放问题」两章 | 计划态内容，未按文推进 | —— |

## 背景

VelarOS 的工具已经从简单函数发展成了多层能力系统：工具分类、插件开关、权限批准、表单卡片、Workspace kernel、Office 和 Browser 都在同一轮模型请求里竞争 prompt 和 schema 预算。

现在的问题不是“缺一个工具”，而是工具面向模型的表面太单一：

- 能力弱或成本敏感的模型被迫阅读完整复杂 schema，容易误填参数。
- 能力强的模型又需要 escape hatch，例如结构化自定义表单、批量卡片和精细字段。
- 不同运行档位需要不同工具参数复杂度，但这不应该成为第二套外层控制面。
- 模型遇到工具不够用时，应申请切换综合运行模式，而不是单独切工具表面。

因此需要一套正交于工具分类和权限的 `ToolSurfaceProfile`。

## 设计判断

工具运行边界应拆成三条轴：

| 轴 | 负责的问题 | 现有机制 | 新机制 |
| --- | --- | --- | --- |
| 能力域 | 模型可以访问哪类能力 | `ToolCategory` / `PromptFeature` / `AgentSurfaceProfile` | 保持不变 |
| 风险授权 | 某个高风险动作能不能执行 | permissions / confirmation / approval | 保持不变 |
| 表面复杂度 | 同一个工具给模型看多复杂的参数 | `RunProfile.defaults.toolSurfaceProfile` | 内部 `ToolSurfaceProfile` |

这三条轴不能混在一起。切换到 `expert` 不应该自动启用 Office、Workspace 或 Browser；它只表示“如果某个工具本来已经可见，就优先展示更完整的 schema”。

## Profile 等级

| Profile | 面向对象 | 工具形态 | 典型例子 |
| --- | --- | --- | --- |
| `preset` | 低成本、小模型、快速任务 | 只暴露预制模板、短枚举和少量文本字段 | 用 `formPreset: "implementation_brief"` 发需求表 |
| `guided` | 默认聊天体验 | 暴露结构化字段，限制自由格式输入 | 用户动作卡片、常见 Office brief、Browser 基础动作 |
| `direct` | 较强模型、工程任务 | 暴露当前主 schema，允许细粒度参数 | Workspace edit operations、完整搜索参数 |
| `expert` | 需要 escape hatch 的强模型 | 暴露结构化表单、script、batch、底层句柄 | 自定义 JSON 表单、脚本执行、复杂事务 |

默认映射（`RunProfileDefinitions[*].defaults.toolSurfaceProfile`，
`packages/agent/src/agent/RuntimeProfiles.ts`）：

- `compact -> guided`
- `balanced -> direct`
- `expanded -> expert`
- ~~`tiny -> preset`~~：`tiny` 档已删除（`RunProfileId` 现为三档，见
  [run-profiles.md](./run-profiles.md)）；`preset` surface 本身仍在，只是不再有 profile 默认映射到它。

## 外层控制

聊天页 `+` 菜单只暴露 `运行模式`。用户选择具体 Run Profile 后，renderer 和 runtime 会同步应用对应的运行策略和工具参数复杂度：

```text
+ Add Menu
  -> Run mode
      -> Auto / Minimal / Light / Balanced / Experimental
```

模型侧也只保留 `switch_run_profile`。当它判断当前工具预算或参数复杂度不够时，申请更高的综合运行模式；需要省上下文时申请更低的综合运行模式。

切换规则：

- 用户选择运行模式立即写入会话 draft/session。
- `auto` 在 runtime 按模型上下文窗口解析成具体 Run Profile。
- 运行模式变化不改变已启用工具分类、不授予插件、不跳过风险确认。
- 内部 tool surface 变化只影响后续模型请求看到的工具描述和 schema。

## Runtime 状态

新增共享类型：

```ts
type ToolSurfaceProfileId = 'preset' | 'guided' | 'direct' | 'expert'
```

会话状态放在 `CodingSessionTracker`，因为它已经承担“当前执行内工具分类、prompt feature、授权和去重”的职责：

```ts
interface CodingSessionTracker {
  getToolSurfaceProfile(): ToolSurfaceProfileId
  setToolSurfaceProfile(profile: ToolSurfaceProfileId, reason?: string): ToolSurfaceProfileId
}
```

`ChatSendRequest.toolSurfaceProfile` 保留为底层兼容字段，但聊天页不再单独发送用户选择。Renderer 发送前只按 Run Profile 派生该字段；未命中具体默认值时不会再从会话或草稿读取独立值。runtime 在解析 `auto` 后按实际 Run Profile 写入 `CodingSessionTracker`。

当前 `ChatSession` 不再持有 `thinkingDepth` 或 `toolSurfaceProfile`。旧磁盘快照中的同名字段只作为 legacy 输入被忽略，不会恢复进当前会话状态。

## Tool Contract

工具定义增加可选 `surfaces`：

```ts
interface VelaToolSurface<TSurfaceInput, TBaseInput> {
  description: string
  schema: z.ZodType<TSurfaceInput>
  normalize?: (input: TSurfaceInput, ctx: ToolContext) => TBaseInput | Promise<TBaseInput>
}

interface VelaTool<TInput> {
  description: string
  schema: z.ZodType<TInput>
  surfaces?: Partial<Record<ToolSurfaceProfileId, VelaToolSurface<any, TInput>>>
  execute(input: TInput, ctx: ToolContext): Promise<unknown>
}
```

规则：

- 没有 `surfaces` 的工具保持现状。
- `direct` 通常等同当前主 schema。
- `expert` 可以包含结构化表单/script/batch 等高级字段。
- `preset` 和 `guided` 的 `normalize` 把简化输入转换成工具内部主输入。
- `normalize` 不能执行副作用，只做参数转换。

## Registry 与执行链路

`ToolRegistry.toAiTools(ctx)` 负责把工具转换成 AI SDK schema，因此它必须按当前 profile 选择 surface：

```text
ToolRegistry.toAiTools(ctx)
  -> read ctx.codingSession.getToolSurfaceProfile()
  -> resolve tool surface
  -> send selected description/schema to model
```

`ToolExecutionPolicy.executePrepared()` 负责真实执行前的 zod 校验，因此它也必须使用同一套 surface：

```text
ToolExecutionPolicy
  -> validate selected surface schema
  -> normalize surface input to base input
  -> validate base tool schema
  -> execute base tool
```

如果只改 `toAiTools` 不改执行链路，模型会按简化 schema 发参，但执行端仍按主 schema 校验，最终又回到“看起来能用，实际失败”的老问题。

## Schema 遥测

为了验证这套机制真的在省上下文，而不是只靠感觉，运行时会把本轮工具 schema 体积写入 `turn-context`：

- `currentProfile`：本轮实际工具表面。
- `currentSerializedChars`：当前 profile 下所有可见工具 schema 的实测字符数。
- `baselineProfile`：对比基线，当前使用 `direct`。
- `baselineSerializedChars`：`direct` 下的实测字符数。
- `savedChars` / `savedPercent`：当前 profile 相比基线节省的体积。

调试面板和上下文水位使用这份真实值，不再用旧的 `工具数 × 800` 粗估；缺少遥测时才回退旧估算。

## Surface Fallback

工具可以只声明一部分 profile。推荐 fallback：

| 当前 profile | fallback |
| --- | --- |
| `preset` | `preset -> guided -> direct -> base` |
| `guided` | `guided -> preset -> direct -> base` |
| `direct` | `direct -> base` |
| `expert` | `expert -> direct -> base` |

`base` 是当前 `description + schema`。这保证迁移期间未改造工具完全不受影响。

## 已落地切片

第一阶段先做根部能力和一个代表性工具：

1. 新增 `ToolSurfaceProfileId` 类型和 profile 定义。
2. `CodingSessionTracker` 保存当前 profile。
3. `ToolRegistry` 和 `ToolExecutionPolicy` 读取并使用 selected surface。
4. `show_user_action_cards` 提供 `preset/guided/expert` 三种 surface：
   - `preset`：预制卡片和表单，适合低能力模型开箱即用。
   - `guided`：结构化动作卡片，支持常见按钮和 formPreset。
   - `expert`：完整 schema，支持结构化 `form`。

第二阶段把 Workspace、Browser 与 Office 的高频复杂工具接入同一机制：

- `velaros_workspace_prepare_edit`
  - `preset`：单文件 `replace_text`。
  - `guided`：常见文本/文件编辑数组，例如 append/prepend/replace/create。
  - `expert`：完整 workspace kernel transaction schema。
- Browser 工具
  - `browser_query_elements`：`preset/guided` 默认补齐 `limit`，避免模型为简单查询填写完整上限参数。
  - `browser_get_page_diagnostics`、`browser_read_page_storage`：`preset/guided` 使用默认安全上限。
  - `browser_perform_target_action`：`guided` 允许顶层 `css/text/name/attributes`，不要求模型手写嵌套 target。
  - `browser_navigate_page`：`preset` 只传 `url` 即可 goto。
  - `browser_click_coordinates`：`preset/guided` 隐藏低频按钮、多击字段。
  - `browser_evaluate_script`：`preset/guided` 只暴露内置页面读取预设；任意 JS 保留在 `direct/expert`。
- Office 创建工具
  - `create_word_document`：`preset/guided` 暴露 `content` 自动排版路径；富文本 runs、表格单元格样式和结构化 blocks 保留给 `direct/expert`。
  - `create_presentation`：`preset/guided` 暴露 Markdown/纯文本自动拆页路径；自由坐标元素、图片、图表和 theme 对象保留给 `direct/expert`。
  - `create_spreadsheet`：`preset/guided` 暴露 CSV/TSV/Markdown/JSON rows 文本路径；多工作表、公式对象和单元格样式保留给 `direct/expert`。

后续再把 Browser recipe/artifact、Office PDF 编辑/转换等更复杂工具逐步分层，不一次性重写所有工具。

## UI 接入计划

`+` 菜单不直接操作工具注册表，也不暴露单独的 tool surface 菜单；它只更新 composer draft 的 `runProfile`。工具参数复杂度由运行模式内置派生：

```text
Composer draft
  -> runProfile
  -> RunProfile.defaults.toolSurfaceProfile
  -> ChatSendRequest.toolSurfaceProfile
  -> AgentRunner
  -> CodingSessionTracker
```

展示建议：

- 当前运行模式作为 active chip 显示，例如 `运行模式：实验`。
- 菜单里给每个运行模式一句短说明，不展示内部 schema 细节。
- 如果模型需要更大工具预算或更复杂参数，调用 `switch_run_profile`。

## 测试

必须覆盖：

- 默认 `auto` 会解析到实际运行模式，并应用对应 tool surface。
- 用户传入 run profile 后 `CodingSessionTracker` 初始化正确。
- 模型调用 `switch_run_profile` 后后续请求使用新运行模式 defaults。
- `show_user_action_cards` 的 preset/guided 输入能 normalize 成主 schema。
- `expert` 的结构化 `form` 仍可用。
- 工具 schema 字节估算按 profile 缓存，不能复用旧 profile 的体积。
- turn-context 输出当前 profile 与 `direct` baseline 的 schema 遥测，前端上下文水位读取真实值。

## 非目标

- 不用 profile 代替插件启用。
- 不用 profile 代替权限批准。
- 不把模型能力写死成“低能/高能”标签，对用户和模型都只说工具表面复杂度。
- 不在第一阶段把所有工具一次性分层。

## 开放问题

- 模型默认 profile 是否应由 model catalog 标注，还是由 Run Profile 自动选择。
- 用户在运行中的执行里改 `+` 菜单 profile，是否应该立即影响当前执行，还是只影响下一次发送。
- `expert` 是否需要在 UI 上做轻量确认，防止小模型误入复杂 schema 后成本暴涨。
