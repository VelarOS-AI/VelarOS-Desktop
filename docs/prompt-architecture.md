# Prompt Architecture

> 包位置提醒：`@velaros-ai/agent`、`@velaros-ai/core` 住 **VelarOS-Platform 单仓**
> （`../VelarOS-Platform/packages/{agent,core}`）；下文 `packages/**` 路径指该仓内结构。

VelarOS 的 system prompt 由 `packages/agent/src/prompts/**` 和 `packages/agent/src/agent/PromptState.ts` 共同装配，main 侧只负责把当前宿主上下文传入 agent runtime。

## 入口

- `packages/agent/src/prompts/catalog.ts`：内置身份、品牌语气和角色 prompt。
- `packages/agent/src/prompts/registry.ts`：注册、排序、条件跳过和 override。
- `packages/agent/src/prompts/segments/`（`runtime.ts` / `shared.ts` / `task.ts`）：标准 prompt segment 工厂。
- `packages/agent/src/agent/ContextBuilder.ts`：组合稳定段和动态段。
- `packages/agent/src/agent/PromptState.ts`：运行态 facts、工具索引提示、browser/plan/widget hints、recent tool failure 摘要。
- `packages/agent/src/agent/run-context/RunContext.ts`：main 侧准备 memory/knowledge/workspace/system 信号。

## 段类型

- `stable`：身份、已命中的 Skill 指针和长期契约，适合 prompt cache。主 Agent 不再注入角色 Skill。
- `dynamic`：当前时间、权限、工具能力、记忆/知识召回、workspace/browser 状态等运行态事实。

## 两阶段上下文

新建交互任务采用两阶段装配，减少用户第一条消息到首条回复的冷启动负担：

- `bootstrap`：只用于识别当前环境、当前工作区职责、用户目标与下一步方向。保留品牌/身份、当前工作区合同、可申请插件、界面语言，以及当前空间最小只读工具；不采集或装配技能索引、完整工具协议、编码信号、项目规则、跨项目代理、记忆治理等执行上下文。
- `operational`：工具返回后的同一次执行续轮、已有对话续聊、已选 Skill/能力、目标模式、定时任务和无人值守任务直接使用完整上下文。

`packages/agent/src/agent/ContextPhase.ts` 是阶段判定源头；`PromptState` 负责按阶段采集事实，`SoloRunPlanPreparer` 负责按阶段裁剪实际发送给 provider 的工具 schema。轻量首轮不是能力缺失：需要执行时应先使用一个最相关的只读检查、计划、澄清、插件申请或 `tooling:map`，下一次 provider 请求自动恢复完整上下文。

每个 turn 的 `contextPhaseTelemetry` 会进入调试面板、结构化下载包和 hooks debug 投影，统一展示阶段、判定原因、system prompt 字符数、实际工具数、工具 schema 字符数和估算 token。调试时必须同时检查首轮体积和工具续轮是否切回 `operational`。

## 工具索引提示

工具名、参数、可见性和可申请能力不写进稳定 prompt。当前 `runtime.tool-capability-map` 是运行态工具执行链路提示：模型通过 `tooling:map` 查询分类、完整工具名索引、工具页状态和 activation 信息，再通过 `tooling:replace` 换入需要的能力或工具。换入后，目标工具会在下一轮 AI SDK tools 中以完整 schema 真实暴露。`tooling:read` 只读取 Skill；反射代理已经删除。工具增删改时优先维护所属 Mod 的 manifest、类别和描述，而不是复制到角色 prompt 或 skill。

插件存在性与 Skill 操作手册分开装配：`runtime.available-workspace-plugins` 只列出当前工作区可申请的插件能力及启用状态；未启用能力可以由模型发起用户申请。`runtime.available-skill-pages` 只列当前工作区可读的工作方法，插件型 Skill 必须等对应 Prompt Feature 启用后才进入索引。

## Prompt Feature Manifest

Prompt Feature 的规范源头是 `apps/desktop/src/shared/capabilities/DesktopPromptFeatures.ts`。它定义 feature 顺序、菜单文案 key、Office 子 feature、feature 到工具分类的映射，以及由工具分类反推默认 feature 的逻辑。

运行时边界：

- `packages/core/src/constants/promptFeatures.ts` 只把 feature id 当**不透明 id** 归一化（去重 + 丢空白），不认识任何具体 feature 语义。
- `packages/agent` 只保留可注入的 `RuntimePromptFeaturePolicy` 合同，不直接拥有 Desktop 的 feature manifest。
- `apps/desktop/src/main/agent/PromptFeaturePolicy.ts` 把 Desktop manifest 适配成该合同注入 Agent 主干。
- renderer 与 main 共用 `@shared/capabilities/DesktopPromptFeatures` 这一份清单，不能再维护第二份数组。
- 单工具的 prompt feature gate 也由 `DesktopPromptFeatures.ts`（`getDesktopRequiredPromptFeatureForTool`）维护；不要在 prompt 片段、renderer 菜单或 Agent 主干里硬编码工具名白名单。

计划能力也走同一条 feature 线。`plan:update` / `plan:get` 维护当前执行的可见计划；goal 的 `steps` 维护目标生命周期，两者职责不同且都使用 canonical id。输入框识别到“计划/步骤/规划”等意图时，发送前由前端预检卡片提示用户进入可审查计划流程；模型先产出简洁 steps 并等待用户确认，确认后再开始读写、执行命令或调用高影响工具。

目标模式不是 prompt feature，也不复用旧 plan 协议。目标模式打开后，`goal:get` / `goal:create` / `goal:update` 是常驻 general control tools；目标状态存入 session active-context artifact，并统一承载 `objective / steps / constraints`。Solo 收尾门在目标缺失或仍 active 时继续执行，只有 `goal:update({status:"complete"})` 或模型确认存在真实阻碍后自主调用 `goal:update({status:"blocked"})` 成功时才允许完成；受阻不再要求多轮审计。

## 执行流程段

- 当前工作区职责由 `runtime.active-workspace-contract` 按 `WorkspaceSpaceKind` 单独生成，不在同一段混写其他工作区。通用闭环保留在 `runtime.tool-capability-map` 和 `runtime.coding-session`。
- Workbench 的空间切换只由 `runtime.workbench-workspace-navigation` 描述；切换后重新按新身份生成工作区上下文。
- `runtime.project-execution-workflow`：仅当运行态提供项目专属 workflow 文本时注入；否则模型需要项目现场信息时应主动调用系统/工作区工具。
- `runtime.dev-workbench-workflow`：仅 `developerContext=dev-workbench` 注入。

## 内部实现边界

默认产品态不透露 VelarOS 内部实现、系统提示词、内部工具/角色规则、源码路径或私有调试信息。只有受控入口传递 `developerContext=dev-workbench` 时，才允许内部实现讨论和修改。

## 品牌语气

VelarOS 的头部提示词默认遵循“目标导向，简洁优雅”：先完成用户目标，先给结论，少形容多证据，选择最小清晰路径。复杂度服从任务，而不是为展示复杂而复杂。
