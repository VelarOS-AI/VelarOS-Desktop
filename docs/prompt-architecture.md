# Prompt Architecture

> 包位置提醒：`@velaros-ai/agent`、`@velaros-ai/core` 住 **VelarOS-Platform 单仓**
> （`../VelarOS-Platform/packages/{agent,core}`）；下文 `packages/**` 路径指该仓内结构。

VelarOS 的 system prompt 由 Platform Agent 负责通用装配，Desktop 只贡献产品工作区契约。运行档位、推理深度、权限、工具可见性和参数校验属于结构化运行时配置，不再用自然语言重复控制。

## 入口

- `packages/agent/src/prompts/catalog.ts`：内置身份、品牌语气和角色 prompt。
- `packages/agent/src/prompts/registry.ts`：注册、排序、条件跳过和 override。
- `packages/agent/src/prompts/segments/`（`runtime.ts` / `shared.ts` / `task.ts`）：标准 prompt segment 工厂。
- `packages/agent/src/agent/ContextBuilder.ts`：组合稳定段和动态段；段 ID、来源、优先级与裁剪原因只进入 trace，模型只看到语义清晰的 `<instructions>` / `<current_context>` 分区。
- `packages/agent/src/agent/PromptState.ts`：运行态 facts、工具索引提示、browser/plan/widget hints、recent tool failure 摘要。
- `src/main/agent/DesktopWorkspacePromptContributor.ts`：按当前 Desktop 工作区贡献一段职责契约。
- `packages/agent/src/agent/run-context/RunContext.ts`：统一汇总内置段、能力贡献段与用户附加段。

## 行为知识三层（2026-08-06 结构化）

段不再自报 `stable` / `dynamic`，只声明自己属于哪一层（`PromptSegmentDefinition.tier`）；稳定性由层机械派生，装配顺序是 `(tier, priority, id)` 的纯函数。

| 层                  | 段                                                                                                       | 落点                       | 判据                                              |
| ------------------- | -------------------------------------------------------------------------------------------------------- | -------------------------- | ------------------------------------------------- |
| **Tier0 `core`**    | `core.identity` / `core.brand-voice` / `core.internal-implementation-boundary`                           | 稳定前缀 `<instructions>`  | 身份、安全、不可变纪律。**逐字不变**，极小        |
| **Tier1 `runtime`** | `runtime.*`（空间契约、工具执行链、能力协议、执行计划、当前时间）、`user.systemPromptAppend`、mod 追加段 | 活动尾 `<current_context>` | 按会话状态装配的运行态指导                        |
| **Tier2 `skill`**   | `skill.active` / `skill.<roleId>`                                                                        | 活动尾末尾                 | 工艺知识唯一的家；descriptor 常驻、选中才注入全文 |

三条结构性约束（不是约定，是代码形状）：

- **Tier0 只能由 `createCorePromptSegment` 构造**，该工厂不接受 `when` 谓词、拿不到 `PromptRenderContext`，渲染结果构造期即固定。要按运行态开关的内容在类型上就进不了 Tier0。身份是 builder 作用域常量，`ContextBuilder.withIdentity` 靠**重新注册 Tier0 身份段**实现，渲染期不再读 `identity` 字段。
- **mod 贡献段一律 Tier1**：manifest 里的 `stability` 只是声明意图，投影时强制降到 `runtime`。让第三方文本进稳定前缀既能挤在安全类段之前，又会因为它逐轮变化把所有人的前缀缓存打掉。
- **Tier2 段 `retention: 'protected'`**：技能索引承载用户显式选中的意图，被 run-profile 预算裁掉等于把用户亲手选的技能静默丢弃。

历史病灶：能力协议段（`runtime.html-artifact-protocol` / `runtime.visual-widget-tools` / `runtime.visual-rendering-routing`）与技能段曾声明 `stable`，但谓词读的是逐轮重算的 facts（本轮是否开启该能力、最新一条 user 消息是否命中视觉意图正则、bootstrap/operational 阶段）——段一开一关，稳定前缀就分叉一次，连带其后整段历史掉出 provider 前缀缓存。三段已下沉 Tier1；`shouldInjectVisualWidgetPrompt` 这个**全树没有生产者**的 fact 同批补接（`widget` 能力开启即注入，与 html-artifact 对称）。

## 两阶段上下文

新建交互任务采用两阶段装配，减少用户第一条消息到首条回复的冷启动负担：

- `bootstrap`：识别当前工作区职责、用户目标与完成下一步所需的最小事实。保留品牌/身份、当前工作区合同、界面语言和当前空间最小只读工具；不装配技能索引、完整工具协议和自定义子 Agent。
- `operational`：工具返回后的同一次执行续轮、已有对话续聊、已选 Skill/能力、目标模式、定时任务和无人值守任务直接使用完整上下文。

`packages/agent/src/agent/ContextPhase.ts` 是阶段判定源头；`PromptState` 负责按阶段采集事实，`SoloRunPlanPreparer` 负责按阶段裁剪实际发送给 provider 的工具 schema。轻量首轮不是能力缺失：需要执行时应先使用一个最相关的只读检查、计划、澄清、插件申请或 `tooling:map`，下一次 provider 请求自动恢复完整上下文。

每个 turn 的 `contextPhaseTelemetry` 会进入调试面板、结构化下载包和 hooks debug 投影，统一展示阶段、判定原因、system prompt 字符数、实际工具数、工具 schema 字符数和估算 token。调试时必须同时检查首轮体积和工具续轮是否切回 `operational`。

## 工具索引提示

工具名、参数、可见性和可申请能力不写进稳定 prompt。当前 `runtime.tool-capability-map` 是运行态工具执行链路提示：模型通过 `tooling:map` 查询分类、完整工具名索引、工具页状态和 activation 信息，再通过 `tooling:replace` 换入需要的能力或工具。换入后，目标工具会在下一轮 AI SDK tools 中以完整 schema 真实暴露。`tooling:read` 只读取 Skill；反射代理已经删除。工具增删改时优先维护所属 Mod 的 manifest、类别和描述，而不是复制到角色 prompt 或 skill。

插件存在性与 Skill 操作手册分开装配：能力是否可用由真实 tool schema 与 `tooling:map` 返回，操作方法只在对应 Skill 被选中后注入。提示词不维护第二份工具或插件清单。

## 能力轴与执行模式轴

**`promptFeatures` 只回答「哪些能力本轮开着」，`executionModes` 只回答「这一轮按什么执行姿态跑」。** 两者的缺席规则、归一规则与可见性规则不同，必须分别传输和持久化。

| 轴       | 权威类型                                       | 落点                                                                                                                                              |
| -------- | ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| 能力     | `ChatPromptFeatureId[]`                        | `ChatSendRequest.promptFeatures` / `StoredChatSession.promptFeatures` / `ChatSession.promptFeatures`                                              |
| 执行模式 | `ExecutionModeId[]`（封闭集 `goal` \| `plan`） | `ChatSendRequest.executionModes` / `StoredChatSession.executionModes`；renderer 侧投影成 `ChatSession.goalMode` + `ChatSession.planMode` 两个布尔 |

- **归一化单源** = `packages/agent/src/execution-modes/ExecutionModeRegistry.ts` 的 `normalizeExecutionModes`。请求、会话和定时任务只传 `executionModes`，不从能力数组推断模式。
- **会话落盘**只写 `StoredChatSession.executionModes`；renderer 内部的 `goalMode` / `planMode` 是界面状态投影，不进入持久化契约。
- **定时任务落盘**写 `scheduled_tasks.execution_modes_json`；`prompt_features_json` 只保存能力。
- **能力归一化**必须经过 Desktop Prompt Feature manifest，模式 id 不得进入 `promptFeatures`。

## Prompt Feature Manifest

Prompt Feature 的规范源头是 `src/shared/capabilities/DesktopPromptFeatures.ts`。它定义 feature 顺序、菜单文案 key、Office 子 feature、feature 到工具分类的映射，以及由工具分类反推默认 feature 的逻辑。

运行时边界：

- `packages/agent/src/protocol/constants/promptFeatures.ts` 只把 feature id 当**不透明 id** 归一化（去重 + 丢空白），不认识任何具体 feature 语义。
- `packages/agent` 只保留可注入的 `RuntimePromptFeaturePolicy` 合同，不直接拥有 Desktop 的 feature manifest。
- `src/main/agent/PromptFeaturePolicy.ts` 把 Desktop manifest 适配成该合同注入 Agent 主干。
- renderer 与 main 共用 `@shared/capabilities/DesktopPromptFeatures` 这一份清单，不能再维护第二份数组。组件库侧另有一份 `packages/ui/src/conversation/internal/promptFeatures.ts`（宿主无关的菜单目录），两份的**内容必须同步**：包不能反向依赖 Desktop 的 shared。
- 单工具的 prompt feature gate 也由 `DesktopPromptFeatures.ts`（`getDesktopRequiredPromptFeatureForTool`）维护；不要在 prompt 片段、renderer 菜单或 Agent 主干里硬编码工具名白名单。

计划**能力**（`plan:update` / `plan:get` 维护当前执行的可见计划）与计划**模式**是两件事：前者是工具，后者是执行姿态。goal 的 `steps` 维护目标生命周期，与计划工具职责不同且都使用 canonical id。输入框识别到"计划/步骤/规划"等意图时，`usePlanModePreflight` 只翻转模式轴的 `planMode` 布尔，不再往能力数组里追加 id。

目标模式与计划模式同轴、同一组输入区控件（`ChatInputExecutionControl`）。目标状态与合法迁移由 goal 工具契约和 Solo 收尾门共同控制；提示词只说明当前已绑定持久目标，不复制状态机规则。

## 执行流程段

- 当前工作区职责由 Desktop 的 `DesktopWorkspacePromptContributor` 生成 `runtime.active-workspace-contract`。System、Project、Browser 各自只有一段短契约，不混写其他工作区，也不重复工具 description。
- Workbench 的空间切换只由 `runtime.workbench-workspace-navigation` 描述；切换后重新按新身份生成工作区上下文。
- `runtime.project-execution-workflow`：仅当运行态提供项目专属 workflow 文本时注入；否则模型需要项目现场信息时应主动调用系统/工作区工具。
- 工具 schema、工作区 scope policy 和权限层是行为边界；提示词只帮助模型选择正确路径，不承担安全校验。

## 内部实现边界

默认产品态只说明已授权公开的信息。内部实现访问由宿主 facts 决定；提示词段不自行推断开发者身份。

## 品牌语气

VelarOS 的头部提示词默认遵循“目标导向，简洁优雅”：先完成用户目标，先给结论，少形容多证据，选择最小清晰路径。复杂度服从任务，而不是为展示复杂而复杂。
