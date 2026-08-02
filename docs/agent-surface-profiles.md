# Agent Surface Profiles

> # ⚠️ 设计史（2026-07-30 归档，QD 三段）
>
> **本文不是当前实现，不要照它接线。** 正文是 Agent Surface 机制的**原始设计稿**：概念分层与
> 判据仍有参考价值，但落地形态与正文差得很远（八字段 profile 收成三字段、五个预置 surface 只活下来三个、
> Phase 4-6 未执行）。逐条修实的成本高于价值，故整体降级为设计史，登记见
> [archive/readme.md](./archive/readme.md)。**接线一律以代码为准**：
> `../VelarOS-Platform/packages/agent/src/agent/runner/AgentSurfaceProfile.ts`（契约）+
> `apps/desktop/src/main/agent/DesktopAgentRuntimePolicy.ts`（Desktop 实现）。
>
> ## 仍成立的部分
>
> - **核心判据本身落地了**：「一个 AI 场景 = 一份显式的运行边界声明」已是现行形状——`agentSurfaceId`
>   是 send request 的正式字段，surface 在 `ChatExecutionCoordinator` 之前被 resolve 成运行策略。
> - **工具边界的形状**：「专用场景不继承聊天页全量能力」「不拆第二套 `ToolRegistry`，profile 只决定
>   可见与可申请范围」两条被现行 `AgentSurfaceToolPolicy` 逐字实现（`baseCategories` /
>   `allowedCategories` / `includePromptFeatureCategories` / `restoreApprovedCategories` /
>   `hiddenToolNames`）。
> - **产品红线**：「不给模型真实删除记忆的工具，模型侧删除一律映射为归档」仍然有效。
> - **前端复用原则**：「复用消息流 / composer / 工具卡片等展示原子，但不复用聊天页整套页面 hook」——
>   `apps/desktop/src/renderer/src/features/agentSurface/` 就是这个形状。
>
> ## 已被取代的部分（逐条，附现行落点）
>
> | 正文内容                                                                                                                                                            | 现状                                                                                                                                           | 现行落点                                                                                                                                           |
> | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
> | 「request 逐步从 `developerContext` 迁到 `agentSurfaceId`」的迁移叙事                                                                                               | **迁移已完成**，无剩余分支                                                                                                                     | `AgentDeveloperContext = never`（`../VelarOS-Platform/packages/core/src/types/agent.ts`，注释：「迁移期字段已清空；新场景只使用 AgentSurfaceId」） |
> | `AgentSurfaceId` 五枚举（`chat`/`memory-manager`/`workbench-ai`/`dev-workbench`/`browser-control`）                                                                 | 类型已是 opaque `string`；Desktop 实际只注册 **三个** profile：`chat` / `browser-control` / `scheduled-task`（正文从未提过后者）               | `DesktopSurfaceProfiles`（`apps/desktop/src/main/agent/DesktopAgentRuntimePolicy.ts`）                                                             |
> | 八字段 `AgentSurfaceProfile`（`sessionNamespace` / `defaultPromptProfile` / `contextPolicy` / `memoryPolicy` / `modelPolicy` / `uiPolicy` / `unsupportedBehavior`） | 实际是**三字段** `{ id, toolPolicy, allowSubAgents }`；上下文 / 记忆 / 模型 / UI 策略没有进 profile，仍归各自 owner                            | `../VelarOS-Platform/packages/agent/src/agent/runner/AgentSurfaceProfile.ts`                                                                       |
> | `AgentSurfaceRegistry` 作为运行时内建注册表                                                                                                                         | **判决反转**：runtime 明确不发注册表、不发内建 profile、不发兜底 surface，改由产品实现 `AgentSurfaceProfileProvider`。本仓同名导出只是转发垫片 | 同上（`AgentSurfaceProfileProvider`）+ `apps/desktop/src/main/agent/AgentSurfaceProfile.ts`（垫片）                                                |
> | 「预置 Profile」章的 **Memory Manager** 一节                                                                                                                        | 从未落地，全仓零 `memory-manager` 命中                                                                                                         | 记忆链路见 [memory-product.md](./memory-product.md)                                                                                                |
> | 「预置 Profile」章的 **Workbench AI** 一节                                                                                                                          | 无 profile 条目；`workbench-ai` 只作为一个 surface id 字符串出现在工作区根判定里                                                               | [workbench-product-architecture.md](./workbench-product-architecture.md)（Workbench 已住独立仓）                                                   |
> | 「预置 Profile」章的 **Dev Console** 一节 + 所有 `dev-workbench` / `developerContext='dev-workbench'` / `dev-workbench-run` collector                               | **整条产品能力已移除**（平级页、后端账本、worktree、dev 会话 kind、`features/devWorkbench` 全删；`/workbench` IDE 与聊天页内嵌编辑器保留）     | 无承接（能力不存在）                                                                                                                               |
> | 迁移计划 Phase 2 / 4（Memory 管理台收口与接入）、Phase 5（Workbench AI 接入）、Phase 6（清理旧分支）                                                                | 未执行且不再排期；Phase 1 后端地基与 `agentSurfaceId` 迁移已落                                                                                 | ——                                                                                                                                                 |
> | 「后端单元测试 / Renderer 测试」清单里的 `*.test.ts`                                                                                                                | 本仓**不设单测层**（`tests/` 已整体退役）                                                                                                      | CLAUDE.md「质量门策略」：规则做成 check 链检查或 agent-lab 场景                                                                                    |

## 背景

VelarOS 现在已经不再只有一个聊天页。产品里正在出现多个 AI 场景：

- 聊天页：全能力聚合体，面向普通对话、项目协作、浏览器、工具、记忆和插件。
- Memory 管理台：只负责长期记忆治理，应该只暴露记忆相关上下文和工具。
- Workbench AI：嵌入工作台右侧，应该围绕当前项目、编辑器、诊断、Git、终端和运行状态工作。
- 开发工作台：开发调试场景，提供完整聊天能力加上轻量运行/验证账本；外部 Agent 通过 `velaros agent` CLI 与 `.velaros/` 制品协作。
- 未来 Browser Control：专门操控浏览器页面，拥有浏览器上下文和浏览器工具，但不应该默认拥有项目工作区能力。

迁移前，Memory 管理台和 Workbench Chat 都直接复用了 `useChatPageSurface`，后端也主要靠 `developerContext` 在通用聊天执行链里分支。这带来几个问题：

- 专用场景很容易继承聊天页的全部上下文、工具和历史行为。
- 一个页面想要一小部分聊天能力时，只能把整套聊天页 hook 也带进来。
- 工具授权、记忆召回、工作区上下文和 prompt 之间没有稳定的场景级契约。
- 后续增加浏览器控制、独立工作区、外部监督等场景时，会继续把聊天页做胖。

本文提出 `AgentSurfaceProfile`：把“这个 AI 场景能看见什么、能做什么、怎么组织上下文、怎么显示执行过程”变成显式配置和运行时契约。

## 目标

- 聊天页继续作为全能力聚合面。
- 专用场景通过 profile 获得隔离环境，不再继承聊天页全量能力。
- 后端工具、prompt、上下文收集、记忆策略和授权恢复都由 profile 决定。
- 前端复用消息流、composer、工具卡片等展示原子，但不复用聊天页整套页面 hook。
- Memory 管理台先落到“只暴露记忆工具和记忆上下文”。
- Workbench AI 再落到“围绕当前项目和编辑器工作的项目局部 AI”。
- 未来新场景只需新增 profile 和少量 surface 组合，不改聊天页核心。

## 非目标

- 不把所有页面 UI 一次性重写。
- 不在第一阶段替换 chat stream IPC 的全部事件协议。
- 不把工具系统拆成多套注册表；仍然使用同一个 `ToolRegistry`，只是 profile 决定可见和可申请范围。
- 不允许模型获得真实删除记忆的工具。模型侧“删除”统一映射为归档。

## 核心概念

### Agent Surface

一个有独立 UI、上下文和工具边界的 AI 使用场景。

例子：

```ts
type AgentSurfaceId =
  'chat' | 'memory-manager' | 'workbench-ai' | 'dev-workbench' | 'browser-control'
```

### Agent Surface Profile

某个 surface 的后端运行策略和前端能力声明。它不是视觉主题，而是 AI 运行边界。

```ts
interface AgentSurfaceProfile {
  id: AgentSurfaceId
  label: string
  sessionNamespace: string
  defaultPromptProfile: AgentPromptProfileId
  toolPolicy: AgentSurfaceToolPolicy
  contextPolicy: AgentSurfaceContextPolicy
  memoryPolicy: AgentSurfaceMemoryPolicy
  modelPolicy: AgentSurfaceModelPolicy
  uiPolicy: AgentSurfaceUiPolicy
  unsupportedBehavior: AgentSurfaceUnsupportedBehavior
}
```

### Chat Page

聊天页是一个 surface，但它是聚合体。它可以打开工作区、浏览器、插件、记忆、Context OS 和工具分类。

重要规则：聊天页可以复用底层 agent surface 原语，但其他页面不能继续复用 `useChatPageSurface` 作为运行时母体。

### Specialized Surface

专用 surface 只拥有完成本场景任务所需的上下文和工具。遇到 profile 不支持的请求时，模型应该明确说明“不支持当前场景”，而不是请求更多聊天页能力。

## 总体架构

```text
Renderer Page
  -> feature-specific surface hook
  -> shared agent surface primitives
  -> Chat/Agent stream runtime
  -> IPC send request with agentSurfaceId
  -> ChatExecutionCoordinator
  -> AgentSurfaceRegistry.resolve()
  -> AgentRunner
  -> Prompt/Profile/Context/Tools/Memory policy
  -> model loop
  -> stream events
  -> shared conversation/tool rendering primitives
```

现有路径中可以先保留 `ChatExecutionCoordinator` 和 chat stream 事件名，但 request 必须逐步从 `developerContext` 迁移到 `agentSurfaceId`。

## 后端设计

### Profile 注册表

建议新增：

```text
src/main/agent/surfaces/
  AgentSurfaceProfile.ts
  AgentSurfaceRegistry.ts
  profiles/chat.ts
  profiles/memoryManager.ts
  profiles/workbenchAi.ts
  profiles/devWorkbench.ts
  profiles/browserControl.ts
```

职责：

- 将 renderer 传来的 `agentSurfaceId` 解析为稳定 profile。
- 兼容旧字段 `developerContext`，只作为迁移期映射。
- 根据 runtime 状态派生最终 tool/context/memory/model policy。
- 提供测试用的 profile snapshot，避免隐式漂移。

迁移期映射：

```ts
function resolveSurfaceId(input: {
  agentSurfaceId?: AgentSurfaceId | null
  developerContext?: AgentDeveloperContext | null
}): AgentSurfaceId {
  if (input.agentSurfaceId) return input.agentSurfaceId
  if (input.developerContext === 'memory-manager') return 'memory-manager'
  if (input.developerContext === 'dev-workbench') return 'dev-workbench'
  return 'chat'
}
```

### Tool Policy

工具可见性需要从“默认分类 + promptFeatures + 历史授权”改成 profile 驱动。

```ts
interface AgentSurfaceToolPolicy {
  initialCategories: ToolCategoryId[]
  requestableCategories: ToolCategoryId[]
  restoreApprovedCategories: boolean
  restoreApprovedCategoryFilter?: (category: ToolCategoryId) => boolean
  allowPromptFeatures: boolean
  allowToolCategoryEnablement: boolean
}
```

关键规则：

- `chat` 可以使用默认分类、prompt features、历史授权和按需 enable。
- `memory-manager` 只允许 `memory` 分类，不恢复聊天页历史授权，不允许 enable 其它分类。
- `workbench-ai` 只允许工作台需要的 workspace/git/terminal/memory 子集，是否允许写入由工作台权限和用户确认决定。
- `browser-control` 只允许 browser 相关能力，不默认拥有 workspace。
- `dev-workbench` 拥有开发调试相关能力，但必须可审计。

工具分类授权的 session key 不能再只用 `sessionId`。建议改成：

```text
approvalKey = `${surfaceId}:${sessionId}`
```

否则同一个 session 在聊天页批准过 workspace，Memory 管理台也可能继承到 workspace。

### Context Policy

上下文收集需要插件化，不同 surface 使用自己的 collector。

```ts
interface AgentSurfaceContextPolicy {
  collectors: AgentContextCollectorId[]
  includeChatHistory: boolean
  includeContextOs: boolean
  includeCodingSignals: boolean
  includeWorkspaceSignals: boolean
  includeBrowserSignals: boolean
  includeMemoryRecall: boolean
}
```

建议 collector：

| Collector            | 使用场景        | 内容                                                              |
| -------------------- | --------------- | ----------------------------------------------------------------- |
| `chat-history`       | chat            | 当前聊天 transcript、Context OS view、动态检索 handle             |
| `memory-page-state`  | memory-manager  | 当前筛选 scope、候选记忆、选中记忆、记忆统计                      |
| `workbench-project`  | workbench-ai    | 当前项目 root、打开文件、焦点文件、光标、诊断、Git diff、终端摘要 |
| `browser-page-state` | browser-control | 当前 URL、DOM/screenshot/console/network 相关摘要                 |
| `dev-workbench-run`  | dev-workbench   | 当前内部 AI run、supervisor lane、任务状态、审计事件              |

`CodingContextCoordinator.collectSignals()` 只能在 profile 明确允许时执行。Memory 管理台不应该因为当前 session 有 active workspace 就自动跑 coding context。

### Prompt Profile

现有 `runtime.memory-management-workflow`、`runtime.dev-workbench-workflow` 是按 `developerContext` 注入的。迁移后应按 `agentSurfaceId` 注入。

```ts
type AgentPromptProfileId =
  | 'chat-default'
  | 'memory-management'
  | 'workbench-coding'
  | 'dev-workbench-supervision'
  | 'browser-control'
```

规则：

- 通用工具执行链路提示只给允许申请工具的 profile。
- Memory 管理台 prompt 不提 workspace/knowledge/browser/system 操作能力。
- Workbench prompt 聚焦当前项目和编辑器现场，不继承聊天页所有 feature 说明。
- Dev Console prompt 强调审计、观察内部 AI、外部监督记录。
- Browser Control prompt 强调页面状态、可见用户动作和浏览器安全边界。

### Memory Policy

记忆策略必须从聊天页默认行为里拆出来。

```ts
interface AgentSurfaceMemoryPolicy {
  allowRecall: boolean
  allowAutoRecall: boolean
  allowWrite: boolean
  allowAutoWrite: boolean
  allowArchive: boolean
  allowHardDelete: false
  runStrategyBehavior: 'ignore' | 'standard'
}
```

当前产品规则：

- 模型可以暴露 `memory:archive`，把它当“删除”用。
- `memory:archive` 是软删除：归档后默认不可见，不参与召回、搜索、画像和自动上下文。
- 真删除只能由用户在 Memory 管理页面执行。
- 模型不暴露 `delete_memory`。
- 模型侧浏览/召回工具不允许 `includeArchived`，否则归档不可见语义会被破坏。
- 自动写入由会话级自动记忆开关控制，不再挂在运行策略档位上。
- 运行模式只影响召回预算、上下文预算和去重/合并力度。
- Memory 管理台是显式管理场景：可以手动调用记忆工具，但不做聊天页式自动沉淀。

### Model Policy

不同 surface 可以继承用户当前会话模型，也可以限制某些行为。

```ts
interface AgentSurfaceModelPolicy {
  useSessionModel: boolean
  allowTeamMode: boolean
  allowOrchestratorMode: boolean
  maxStepsMode: 'chat' | 'compact' | 'dev'
}
```

建议：

- `chat`：按用户会话设置。
- `memory-manager`：强制 solo，步数较小。
- `workbench-ai`：默认 solo，可保留 orchestrator 后续扩展。
- `dev-workbench`：按 Dev Console 配置。
- `browser-control`：默认 solo，避免后台隐式多 agent 操作页面。

### Unsupported Behavior

专用场景遇到不支持能力时不应该尝试自救到全能力聊天页。

```ts
interface AgentSurfaceUnsupportedBehavior {
  message: string
  allowSuggestOpenChat: boolean
  allowSuggestOpenWorkbench: boolean
}
```

例子：

- Memory 管理台收到“帮我改这个文件”：回复当前记忆管理场景不支持工作区改动，请到聊天页或 Workbench。
- Browser Control 收到“删除全部记忆”：回复当前浏览器控制场景不支持记忆管理。
- Workbench AI 收到“打开网页登录并操作”：如果 profile 未启用 browser，则说明不支持当前场景。

## 前端设计

### 问题边界

迁移前：

- `MemoryPage` 直接使用 `useChatPageSurface({ developerContext: 'memory-manager' })`。
- `WorkbenchChatPanel` 直接使用 `useChatPageSurface({})`。
- 这让专用页面继承了聊天页的 workspace/browser/chrome/preflight/composer 组合。

当前收口：

- `MemoryPage` 通过 `useMemoryManagerAgentSurface` 接入独立记忆场景。
- `WorkbenchChatPanel` 通过 `useWorkbenchAgentSurface` 接入工作区场景。
- `Dev Console` 通过 agent surface 适配层复用 composer、preflight 和 workspace-browser 能力，不再直接拿聊天页私有 wiring。
- 聊天页只是其中一个组合方。
- Memory 和 Workbench 使用自己的 surface hook。

### 建议目录

```text
src/renderer/src/features/agentSurface/
  hooks/
    useAgentSurfaceRuntime.ts
    useAgentSurfaceComposer.ts
    useAgentSurfaceConversation.ts
    useAgentSurfaceStream.ts
  components/
    AgentConversationPane.tsx
    AgentComposerDock.tsx
    AgentToolEventCard.tsx
    AgentMemoryRecallGroup.tsx
  models/
    agentSurfaceProfiles.ts
    agentSurfaceTypes.ts
```

聊天页迁移后：

```text
ChatPage
  -> useChatAgentSurface()
  -> Chat-specific chrome/browser/workspace controls
  -> shared AgentConversationPane + AgentComposerDock
```

Memory 管理台：

```text
MemoryPage
  -> useMemoryManagerAgentSurface()
  -> memory-page context bridge
  -> shared AgentConversationPane + compact composer
```

Workbench：

```text
WorkbenchChatPanel
  -> useWorkbenchAgentSurface(projectRoot, editorState)
  -> workbench context bridge
  -> shared AgentConversationPane + compact composer
```

### UI 复用原则

可以复用：

- 消息列表渲染
- 模型文本流
- reasoning/tool 动态效果
- 记忆召回卡片
- 文件变更卡片
- confirmation/input 卡片
- composer 基础输入

不复用：

- `useChatPageSurface`
- 聊天页 chrome
- 聊天页 browser workspace 控制
- 聊天页 preflight 规则
- 聊天页工具 feature 开关

### Session Namespace

不同 surface 的 session 不应该互相污染。

建议 session id 或 metadata 带 namespace：

```text
chat:<id>
memory-manager:<id>
workbench-ai:<projectId>:<id>
dev-workbench:<runId>
browser-control:<siteId>:<id>
```

如果短期不能改 session id 格式，至少在 `ChatSendRequest` 和本地 runtime state 上记录：

```ts
agentSurfaceId: AgentSurfaceId
surfaceScope: {
  projectRoot?: string
  memoryWorkspaceRoot?: string
  browserSessionId?: string
  devRunId?: string
}
```

## 预置 Profile

### Chat

用途：默认聊天页，全能力聚合体。

```ts
{
  id: 'chat',
  toolPolicy: {
    initialCategories: DefaultResidentToolCategories,
    requestableCategories: 'all-user-enabled',
    restoreApprovedCategories: true,
    allowPromptFeatures: true,
    allowToolCategoryEnablement: true,
  },
  contextPolicy: {
    collectors: ['chat-history'],
    includeContextOs: true,
    includeCodingSignals: true,
    includeWorkspaceSignals: true,
    includeBrowserSignals: true,
    includeMemoryRecall: true,
  },
  memoryPolicy: {
    allowRecall: true,
    allowAutoRecall: true,
    allowWrite: true,
    allowAutoWrite: true,
    allowArchive: false,
    allowHardDelete: false,
    runStrategyBehavior: 'standard',
  },
}
```

### Memory Manager

用途：记忆治理，不是泛聊天。

```ts
{
  id: 'memory-manager',
  toolPolicy: {
    initialCategories: ['memory'],
    requestableCategories: [],
    restoreApprovedCategories: false,
    allowPromptFeatures: false,
    allowToolCategoryEnablement: false,
  },
  contextPolicy: {
    collectors: ['memory-page-state'],
    includeChatHistory: false,
    includeContextOs: false,
    includeCodingSignals: false,
    includeWorkspaceSignals: false,
    includeBrowserSignals: false,
    includeMemoryRecall: false,
  },
  memoryPolicy: {
    allowRecall: true,
    allowAutoRecall: false,
    allowWrite: true,
    allowAutoWrite: false,
    allowArchive: true,
    allowHardDelete: false,
    runStrategyBehavior: 'ignore',
  },
}
```

工具：

- `memory:search`
- `memory:get`
- `memory:save`
- `memory:archive`

明确不暴露：

- `delete_memory`
- workspace 工具
- browser 工具
- knowledge 重建工具
- system 工具
- general 的工具类别开关工具

### Workbench AI

用途：当前项目内的编辑、理解、运行和验证。

```ts
{
  id: 'workbench-ai',
  toolPolicy: {
    initialCategories: [
      'project-files',
      'project-changes',
      'project-execution',
      'memory',
    ],
    requestableCategories: ['git', 'knowledge'],
    restoreApprovedCategories: true,
    allowPromptFeatures: false,
    allowToolCategoryEnablement: true,
  },
  contextPolicy: {
    collectors: ['workbench-project'],
    includeChatHistory: true,
    includeContextOs: false,
    includeCodingSignals: true,
    includeWorkspaceSignals: true,
    includeBrowserSignals: false,
    includeMemoryRecall: true,
  },
}
```

Workbench AI 的上下文来自 Workbench 当前状态，而不是聊天页 workspace/browser surface。

必须包含：

- 当前 project root
- 打开 tab
- 当前文件和光标
- 编辑器诊断
- Git change summary
- 最近命令/终端摘要
- Workbench project AI rules

### Dev Console

用途：观察和控制内部 AI / 外部监督链路。

```ts
{
  id: 'dev-workbench',
  toolPolicy: {
    initialCategories: ['dev-workbench', 'memory'],
    requestableCategories: [],
    restoreApprovedCategories: false,
    allowPromptFeatures: false,
    allowToolCategoryEnablement: false,
  },
  contextPolicy: {
    collectors: ['dev-workbench-run'],
    includeChatHistory: true,
    includeContextOs: false,
    includeCodingSignals: false,
    includeWorkspaceSignals: false,
    includeBrowserSignals: false,
    includeMemoryRecall: false,
  },
}
```

### Browser Control

用途：未来专用浏览器操控界面。

```ts
{
  id: 'browser-control',
  toolPolicy: {
    initialCategories: ['browser'],
    requestableCategories: [],
    restoreApprovedCategories: false,
    allowPromptFeatures: false,
    allowToolCategoryEnablement: false,
  },
  contextPolicy: {
    collectors: ['browser-page-state'],
    includeChatHistory: true,
    includeContextOs: false,
    includeCodingSignals: false,
    includeWorkspaceSignals: false,
    includeBrowserSignals: true,
    includeMemoryRecall: false,
  },
}
```

## 记忆归档语义

模型侧删除必须统一映射为归档。

### Tool Contract

```ts
memory:archive({
  id: string,
  reason?: string
})
```

行为：

- 设置 `archived = true`。
- 从向量召回中移除。
- 默认列表、搜索、召回和画像不再返回。
- 后续模型工具不能用 `includeArchived` 绕过不可见语义。
- 返回结果说明“已归档，这是软删除”。

禁止：

- 模型工具不提供 `delete_memory`。
- 模型工具不提供批量硬删除。
- 模型工具不提供查看 archived 记忆的入口。

用户仍然可以在 Memory 管理页面：

- 查看归档筛选。
- 恢复归档。
- 真删除。
- 批量管理。

## 与现有系统的关系

### ChatExecutionCoordinator

短期保留它作为执行入口，但 request 增加：

```ts
agentSurfaceId?: AgentSurfaceId
surfaceScope?: AgentSurfaceScope
```

然后由 `ChatExecutionCoordinator` 传给 `AgentRunner`。

### AgentRunner

`AgentRunner.streamSoloMode()` 开始阶段改为：

```text
resolve surface profile
  -> derive tool policy
  -> derive context policy
  -> derive memory policy
  -> derive prompt profile
  -> create CodingSessionTracker
  -> build ToolContext
  -> collect context allowed by policy
  -> run loop
```

不要再把 `isMemoryManager` 这类分支散在函数内部。

### CodingSessionTracker

需要接受 surface policy：

- 初始工具类别来自 profile。
- restore approved categories 由 profile 控制。
- memory autonomy 由 profile 和会话级自动记忆开关决定。
- profile 禁止时，`enableToolCategories` 必须拒绝越权分类。

### PromptState

运行时 prompt snapshot 需要带：

```ts
agentSurfaceId
promptProfileId
surfaceUnsupportedBehavior
```

然后 prompt segment 使用 profile 判断是否注入，而不是直接判断 `developerContext`。

### ToolContext

`ToolContext` 可以继续注入同一套 domain facade，但工具可见性必须由 registry/policy gate 控制。不要因为 context 里有 workspace service，就让 Memory 管理台可见 workspace 工具。

## 迁移计划

### Phase 0：文档与冻结规则

- 新增本文档。
- 明确 Memory 管理台和 Workbench Chat 不再继续扩大对 `useChatPageSurface` 的依赖。
- 后续新增 AI 场景必须先声明 profile。

### Phase 1：后端 Profile 地基

- 增加 `AgentSurfaceId` shared 类型。
- 增加 `AgentSurfaceProfile` 和 registry。
- `ChatSendRequest` 增加 `agentSurfaceId` / `surfaceScope`。
- `developerContext` 迁移为兼容字段。
- `AgentRunner` 使用 profile 解析工具、记忆和上下文策略。
- approval registry 改为 surface scoped。

验收：

- `chat` 行为不变。
- `memory-manager` 不再恢复聊天页批准过的工具分类。
- profile snapshot 测试覆盖默认配置。

### Phase 2：Memory 管理台能力收口

- 增加 `memory:archive`。
- 移除模型工具里的 archived 可见入口。
- Memory 管理台 profile 只暴露 memory 工具。
- Memory 管理台不跑 coding context，不跑聊天页 Context OS。
- Prompt 改成 memory-management profile。

验收：

- 模型在 Memory 管理台无法启用 workspace/browser/system 工具。
- 归档后该记忆不参与搜索、召回、画像和自动上下文。
- 真删除仍只能从 UI 调 IPC。

### Phase 3：前端 Agent Surface 原语

- 新增 `features/agentSurface`。
- 抽出 runtime/composer/conversation 共享 hook。
- `ChatPage` 迁移到 `useChatAgentSurface`，视觉保持不变。
- `useChatPageSurface` 标记为聊天页私有，不给其他页面 import。

验收：

- ChatPage 行为不变。
- MemoryPage / WorkbenchChatPanel 不再直接 import `useChatPageSurface`。
- 消息流、工具卡片、reasoning 动态效果仍然复用。

### Phase 4：MemoryPage 接入独立 Surface

- 新增 `useMemoryManagerAgentSurface`。
- 将当前页面筛选、候选、选中记忆、scope 注入 `memory-page-state` collector。
- 移除 MemoryPage 对聊天页 workspace/browser/preflight 的依赖。

验收：

- MemoryPage AI 只知道记忆管理现场。
- 请求工作区/浏览器/系统能力时回复不支持。
- Quick prompts 只围绕记忆治理。

### Phase 5：Workbench AI 接入独立 Surface

- 新增 `useWorkbenchAgentSurface`。
- Workbench 向后端发送 `agentSurfaceId='workbench-ai'` 和 `surfaceScope.projectRoot`。
- Workbench collector 注入打开文件、焦点、诊断、Git 和终端摘要。
- Workbench AI 不再通过聊天页 workspace browser slice 同步项目。

验收：

- Workbench Chat 只围绕当前项目运行。
- 切换项目不会污染普通聊天 session。
- 文件变更卡片仍可打开 Workbench 文件。

### Phase 6：清理旧分支

- 删除 `developerContext` 的主要运行时分支。
- 删除跨页面使用 `useChatPageSurface` 的兼容层。
- 文档更新 `architecture-map`、`modules/agent-runtime`、`modules/renderer`、`modules/workbench`。

## 测试策略

### 后端单元测试

- `AgentSurfaceRegistry.test.ts`
  - 每个 profile 的工具、上下文、记忆策略 snapshot。
  - legacy `developerContext` 映射。

- `AgentRunnerSurfacePolicy.test.ts`
  - `memory-manager` 不收集 coding context。
  - `memory-manager` 不恢复 workspace/browser 历史授权。
  - `fast` 下不自动召回/写入记忆。

- `MemoryTools.test.ts`
  - `memory:archive` 调用 soft archive。
  - archived 记忆不从模型工具返回。
  - 不存在 `delete_memory` 模型工具。

### Renderer 测试

- MemoryPage 不 import `useChatPageSurface`。
- WorkbenchChatPanel 不 import `useChatPageSurface`。
- `useMemoryManagerAgentSurface` 发送 `agentSurfaceId='memory-manager'`。
- `useWorkbenchAgentSurface` 发送 `agentSurfaceId='workbench-ai'` 和项目 scope。

### 集成验证

- 普通聊天页仍可正常发送、工具调用、召回记忆。
- Memory 管理台询问“删除这条记忆”时调用 `memory:archive`。
- Memory 管理台询问“改一个文件”时说明当前场景不支持。
- Workbench AI 能读取当前文件并给出修改建议。
- Workbench AI 的文件变更卡片能打开对应文件。

## 架构不变量

- 新 AI 场景必须先定义 profile。
- 专用场景不能默认继承聊天页工具、上下文或历史授权。
- 工具可见性由 `ToolRegistry + AgentSurfaceToolPolicy` 决定。
- 上下文收集由 profile 明确列出的 collector 决定。
- 模型永远不能真删除记忆。
- 归档后的记忆对模型不可见，不参与召回。
- 聊天页可以是聚合体，但不能继续作为所有 AI surface 的运行时母体。
- UI 可以复用展示原子，不能复用跨场景页面 hook。
- `developerContext` 只能作为迁移期兼容字段，不能继续扩展。

## 风险与缓解

| 风险                                               | 缓解                                                              |
| -------------------------------------------------- | ----------------------------------------------------------------- |
| profile 引入后 chat 行为回归                       | 先让 `chat` profile snapshot 等价当前行为，再逐步收口专用 profile |
| 工具分类授权跨场景泄漏                             | approval key 加 surface id                                        |
| Memory 管理台仍能通过 general 工具 enable 其它能力 | profile 禁止 `allowToolCategoryEnablement`，且不暴露 general 分类 |
| Workbench AI 上下文过大                            | collector 输出摘要和引用，不直接塞全量文件树                      |
| 前端抽象过度                                       | 只抽 runtime/composer/conversation 原语，页面布局仍放在各 feature |
| 旧 `developerContext` 长期残留                     | 迁移计划设 Phase 6 清理点，并用 lint/rg 检查阻止新增分支          |

## 实现优先级

1. 后端 profile registry 和 request 字段。
2. Memory soft archive 工具与 Memory 管理台 profile。
3. 前端 agent surface 原语。
4. MemoryPage 接独立 surface。
5. Workbench Chat 接独立 surface。
6. Dev Console 和 Browser Control 后续按同一 pattern 接入。

这个顺序能保证先建立隔离边界，再迁移 UI。即使 UI 迁移分多次完成，后端也不会继续让专用场景泄漏聊天页能力。
