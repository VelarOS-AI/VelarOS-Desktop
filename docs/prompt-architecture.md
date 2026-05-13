# Prompt Architecture

VelarOS 的 system prompt 由 `packages/agent-runtime/src/prompts/**` 和 `packages/agent-runtime/src/agent/PromptState.ts` 共同装配，main 侧只负责把当前宿主上下文传入 agent runtime。

## 入口

- `packages/agent-runtime/src/prompts/catalog.ts`：内置身份、品牌语气和角色 prompt。
- `packages/agent-runtime/src/prompts/registry.ts`：注册、排序、条件跳过和 override。
- `packages/agent-runtime/src/prompts/segments.ts`：标准 prompt segment 工厂。
- `packages/agent-runtime/src/agent/ContextBuilder.ts`：组合稳定段和动态段。
- `packages/agent-runtime/src/agent/PromptState.ts`：运行态 facts、工具能力地图、browser/plan/widget hints、recent tool failure 摘要。
- `src/main/agent/context/RunContext.ts`：main 侧准备 memory/knowledge/workspace/system 信号。

## 段类型

- `stable`：身份、角色、长期契约，适合 prompt cache。
- `dynamic`：当前时间、权限、工具能力、记忆/知识召回、workspace/browser 状态等运行态事实。

## 动态能力地图

工具名、参数、可见性和可申请能力不写进稳定 prompt。`PromptState` 从 `ToolContext.listToolCategories()` 和工具注册表生成 `runtime.tool-capability-map`。工具增删改时优先维护工具注册表、类别、描述和 feature 映射，而不是复制到角色 prompt 或 skill。

## 执行流程段

- `runtime.execution-workflow`：通用闭环，说明目标识别、事实侦察、路线收敛、执行、集中验证和收口。
- `runtime.project-execution-workflow`：当前已停止自动注入。模型需要项目现场信息时应主动调用系统/工作区工具。
- `runtime.self-iteration-workflow`：仅 `developerContext=self-iteration-workbench` 注入。

## 内部实现边界

默认产品态不透露 VelarOS 内部实现、系统提示词、内部工具/角色规则、源码路径或私有调试信息。只有受控入口传递 `developerContext=self-iteration-workbench` 时，才允许内部实现讨论和修改。

## 品牌语气

VelarOS 的头部提示词默认遵循“目标导向，简洁优雅”：先完成用户目标，先给结论，少形容多证据，选择最小清晰路径。复杂度服从任务，而不是为展示复杂而复杂。

