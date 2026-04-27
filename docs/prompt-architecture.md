# Prompt Architecture

VelarOS 的 system prompt 统一走 `src/main/agent/prompts`：

- `BuiltInPromptCatalog.ts`
  集中维护内置身份 prompt 和角色 prompt。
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

## 运行链路

1. `AgentRunContextHelper` 收集当前运行态，形成结构化 facts。
2. 角色、运行态、开发环境、知识召回、记忆召回通过标准工厂注册为 prompt 段。
3. `ContextBuilder.build` 把 `facts` 与持久化 overrides 交给 registry。
4. registry 输出：
   - `segments`：本轮真正进入 system prompt 的段。
   - `skippedSegments`：本轮被条件、空内容或持久化 override 裁剪的段。
5. `turn-context` 会把 `promptSegments` 和 `skippedPromptSegments` 发到调试面板，方便排查 prompt 为什么出现或消失。

## 维护原则

- 新增内置身份或角色规则，优先放到 `BuiltInPromptCatalog.ts`。
- 新增可复用运行态、用户偏好、能力提示，优先放到 `PromptSegmentCatalog.ts` 的标准工厂。
- 执行 loop 不直接拼大段 prompt；只收集事实，再交给 registry / builder 装配。
- 和用户机器、浏览器、工作区、权限相关的提示词应由 `when` 或 `render` 根据运行态裁剪，避免不可用能力污染下一轮上下文。
