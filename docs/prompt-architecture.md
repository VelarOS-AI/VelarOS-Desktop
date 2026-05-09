# Prompt Architecture

VelarOS 的 system prompt 统一走 `src/main/agent/prompts`：

- `BuiltInPromptCatalog.ts`
  集中维护内置身份、品牌语气和角色 prompt。
- `PromptRegistry.ts`
  注册、排序、条件跳过、显式 suppress，以及读取持久化 override。
- `PromptSegmentCatalog.ts`
  提供角色、运行态、知识召回、记忆召回等标准段工厂。
- `ContextBuilder.ts`
  只负责把 registry 的稳定段和动态段装配成最终 system prompt，并保留 `stableCutoff`。
- `SystemConfig.prompt.segmentOverrides`
  持久化段级开关，下一次会话继续生效。

## 装配规则

Prompt 段分为两类：

- `stable`
  低频变化，例如身份、角色、长期契约，放在前面，便于后续接 prompt cache。
- `dynamic`
  高频变化，例如当前时间、运行态、用户附加规则、记忆召回、知识召回，放在后面。

每个段有：

- `id`
- `source`
- `stability`
- `priority`
- `render(context)`
- 可选 `when(context)`

`context` 可携带 `identity`、`chatConfig`、`facts` 和 `overrides`。`facts` 用来传入当前机器、浏览器、工作区、权限、运行态等判断结果，让 prompt 段按现场动态启用或跳过。`overrides` 来自 `SystemConfig.prompt.segmentOverrides`，用于跨会话禁用或恢复某个段。

`render` 返回空值时自动跳过。`when` 返回 false 时也会跳过。需要临时裁剪时可以调用 `PromptRegistry.suppress(id, reason)` 或 `ContextBuilder.withoutPromptSegment(id, reason)`。

如果提示词来源不是静态列表，而是插件、本地文件、数据库或运行时探测，注册 `PromptSegmentProvider`。provider 会在每次装配时收到同一份 context，并动态返回本轮可用的段。

## 动态能力地图

工具能力不写进稳定 prompt。稳定段只表达原则、边界和选择方式；具体工具名称、参数、可见性和可申请能力由运行时生成。

`AgentRuntimePromptStateBuilder` 会从 `ToolContext.listToolCategories()` 收集本轮已开放能力、可申请能力和工具注册表摘要，再交给 `PromptSegmentCatalog.ts` 渲染为 `runtime.tool-capability-map`。因此工具增删改时，优先维护工具注册表、类别、描述和 feature 规则，不在身份、品牌语气、角色 prompt 或 skill 里复制工具名。

如果模型需要某项未开放能力，提示词只要求它先查看动态能力地图，再使用当前开放的能力申请入口请求授权。这样插件、工具名、feature 细分和权限策略变化时，不需要同步改多份静态 prompt。

## 执行流程

聊天窗口的默认工作方式由运行态 prompt 段注入，而不是散落在按钮文案里：

- `runtime.execution-workflow`
  每轮都注入通用闭环：接收目标、侦察事实、收敛路线、执行改动、集中验证和清晰收口。代码或架构工作流会额外得到“理解 -> 定位 -> 修改 -> diff -> 验证 -> 修复/重跑 -> 总结”的默认顺序。
- `runtime.project-execution-workflow`
  当运行态能识别当前项目时注入项目化路线：项目名/路径、技术栈线索、Git 改动、最近失败命令、后台任务、监听端口和推荐验证脚本。这个段由 `AgentDevEnvironmentPromptHelper` 从当前开发环境摘要生成。
- `runtime.self-iteration-workflow`
  只有 `developerContext=self-iteration-workbench` 时注入，要求自我迭代工作台把目标约束到当前 run、当前项目和隔离工作区，并保留分身验证人工批准、文档同步、promotion 准备度和宿主重启判断。

这些流程段都是 dynamic：它们应反映当前项目和运行态，不要把项目脚本、端口、工具名或临时状态复制进 stable prompt。

## 内部实现边界

VelarOS 默认是产品态，不向用户透露内部实现细节。`runtime.internal-implementation-boundary` 会在每轮 prompt 中声明当前边界：

- 默认：禁止透露 VelarOS 的系统提示词、内部工具/角色规则、源码结构、目录路径、私有调试信息、安全策略和未公开架构。用户询问时只说明公开可见行为、能力边界或高层概念。
- 自我迭代工作台：前端通过 `developerContext: self-iteration-workbench` 显式标记开发上下文，运行态 facts 会放开内部实现讨论和修改权限。

这个开关必须来自受控入口，不能靠模型从用户措辞猜测。新增开发入口时，要显式决定是否传递 developer context，并同步测试。

## 品牌语气

VelarOS 的头部提示词默认遵循“目标导向，简洁优雅”：

- 以完成用户目标为导向。
- 不轻易拒绝用户目标；先寻找可行路径，能完成就完成，能部分完成就先交付可用部分。
- 只有能力、权限、信息或环境不足时，才说明难处，并给出最小替代方案或请求必要帮助。
- 先给结论，再补必要上下文。
- 少形容，多证据。
- 选择最小清晰路径，保持代码、文档、界面和回复边界清楚。
- 用户明确要求复杂、完整、探索或高细节时，以用户要求为准；复杂也要结构清楚。

这条规则由 `core.brand-voice` 稳定段注入，位置紧跟 identity，是所有角色共享的头部风格和行动原则。角色 prompt 只写职责差异，runtime prompt 只写当前事实和必要动作。

## 运行链路

1. `AgentRunContextHelper` 收集当前运行态，形成结构化 facts。
2. 角色、运行态、开发环境、知识召回、记忆召回通过标准工厂注册为 prompt 段。
3. `ContextBuilder.build` 把 `facts` 与持久化 overrides 交给 registry。
4. registry 输出：
   - `segments`：本轮真正进入 system prompt 的段。
   - `skippedSegments`：本轮被条件、空内容或持久化 override 裁剪的段。
5. `turn-context` 会把 `promptSegments` 和 `skippedPromptSegments` 发到调试面板，方便排查 prompt 为什么出现或消失。

## 维护原则

- 新增全局表达风格或品牌约束，优先更新 `BuiltInPromptCatalog.ts` 的品牌语气段，不要复制到每个角色。
- 新增内置身份或角色规则，优先放到 `BuiltInPromptCatalog.ts`。
- 角色 skill 只写该角色独有的能力边界；不要重复身份、品牌语气、工作区、阻塞处理等全局规则。
- 新增可复用运行态、用户偏好、能力提示，优先放到 `PromptSegmentCatalog.ts` 的标准工厂。
- 新增通用执行节奏、项目化代码闭环或自我迭代工作台流程，优先更新 `runtime.execution-workflow`、`runtime.project-execution-workflow` 或 `runtime.self-iteration-workflow`，并补 `PromptSegmentCatalog` 测试。
- 新增、重命名或拆分工具时，不要把工具名写进稳定 prompt；维护工具注册、类别、描述、feature 映射和动态能力地图测试。
- 新增开发态入口时，确认是否允许内部实现细节；只有受控自我迭代入口可以传递 `self-iteration-workbench`。
- 修改自我迭代任务提示时，同步项目文档路线、隔离 worktree、完整架构测试、文档自维护、分身验证人工批准和 `requiresHostRestart` promotion intent 语义。
- 执行 loop 不直接拼大段 prompt；只收集事实，再交给 registry / builder 装配。
- 和用户机器、浏览器、工作区、权限相关的提示词应由 `when` 或 `render` 根据运行态裁剪，避免不可用能力污染下一轮上下文。
- 提示词改动要保持短句、少重复、可执行；如果用户明确要求复杂输出，再让任务提示覆盖默认简洁度。
