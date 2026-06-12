# Prompt Architecture

VelarOS 的 system prompt 由 `packages/agent-runtime/src/prompts/**` 和 `packages/agent-runtime/src/agent/PromptState.ts` 共同装配，main 侧只负责把当前宿主上下文传入 agent runtime。

## 入口

- `packages/agent-runtime/src/prompts/catalog.ts`：内置身份、品牌语气和角色 prompt。
- `packages/agent-runtime/src/prompts/registry.ts`：注册、排序、条件跳过和 override。
- `packages/agent-runtime/src/prompts/segments.ts`：标准 prompt segment 工厂。
- `packages/agent-runtime/src/agent/ContextBuilder.ts`：组合稳定段和动态段。
- `packages/agent-runtime/src/agent/PromptState.ts`：运行态 facts、工具索引提示、browser/plan/widget hints、recent tool failure 摘要。
- `src/main/agent/context/RunContext.ts`：main 侧准备 memory/knowledge/workspace/system 信号。

## 段类型

- `stable`：身份、角色、长期契约，适合 prompt cache。
- `dynamic`：当前时间、权限、工具能力、记忆/知识召回、workspace/browser 状态等运行态事实。

## 工具索引提示

工具名、参数、可见性和可申请能力不写进稳定 prompt。当前 `runtime.tool-capability-map` 是运行态工具执行链路提示：模型通过 `tool_request` 提交压缩后的用户意图、期望能力和目标对象，由工具分配器基于轻量目录维护工具工作集；也可以通过 `tool_find/tool_page/tool_replace` 查询页摘要并换入工具。`replace`/`batch import` 后，目标工具会在下一轮 AI SDK tools 中以完整 schema 真实暴露。主模型路径不暴露 `tool_read`/`tool_reflect`；工具增删改时优先维护工具注册表、类别、描述和 feature 映射，而不是复制到角色 prompt 或 skill。

## Prompt Feature Manifest

Prompt Feature 的规范源头是 `packages/core/src/constants/promptFeatures.ts`。它定义 feature 顺序、菜单文案 key、Office 子 feature、feature 到工具分类的映射，以及由工具分类反推默认 feature 的逻辑。

运行时边界：

- `packages/agent-runtime` 只保留可注入的 `RuntimePromptFeaturePolicy` 合同，不直接拥有 Desktop 的 feature manifest。
- `src/main/agent/PromptFeaturePolicy.ts` 把 core manifest 注入 agent runtime。
- `src/shared/constants/promptFeatures.ts` 是 renderer 兼容 re-export，不能再维护第二份数组。
- 单工具的 prompt feature gate 由 `packages/core/src/constants/toolMetadataCatalog.ts` 维护；不要在 prompt 片段、renderer 菜单或 runtime 里硬编码工具名白名单。

计划能力也走同一条 feature 线，但当前可见计划优先写入 goal 的 `steps` 字段，而不是新增一套会话状态。输入框里识别到“计划/步骤/规划”等意图时，发送前由前端预检卡片提示用户进入可审查计划流程；模型先产出简洁 steps 并等待用户确认，确认后再开始读写、执行命令或调用高影响工具。旧 `update_plan` / `get_plan` 工具保留为历史兼容和调试路径，不再作为默认 resident 入口。

目标模式不是 prompt feature，也不复用旧 plan 协议。目标模式打开后，`get_goal` / `create_goal` / `update_goal` 是常驻 general control tools；目标状态存入 session active-context artifact，并统一承载 `objective / steps / constraints`。Solo 收尾门在目标缺失或仍 active 时继续执行，只有 `update_goal({status:"complete"})` 或阻塞审计达标后的 `update_goal({status:"blocked"})` 成功后才允许完成。

## 执行流程段

- 通用闭环已收敛进 `runtime.tool-capability-map`、`runtime.file-placement` 和 `runtime.coding-session`，不再单独注入 `runtime.execution-workflow`。
- `runtime.project-execution-workflow`：仅当运行态提供项目专属 workflow 文本时注入；否则模型需要项目现场信息时应主动调用系统/工作区工具。
- `runtime.dev-workbench-workflow`：仅 `developerContext=dev-workbench` 注入。

## 内部实现边界

默认产品态不透露 VelarOS 内部实现、系统提示词、内部工具/角色规则、源码路径或私有调试信息。只有受控入口传递 `developerContext=dev-workbench` 时，才允许内部实现讨论和修改。

## 品牌语气

VelarOS 的头部提示词默认遵循“目标导向，简洁优雅”：先完成用户目标，先给结论，少形容多证据，选择最小清晰路径。复杂度服从任务，而不是为展示复杂而复杂。
