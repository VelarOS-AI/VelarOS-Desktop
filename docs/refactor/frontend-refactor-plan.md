# 前端架构升级与组件库准备计划

> 本文件记录 renderer 重构主线。它不是一次性重写计划，而是约束后续每次小步改动朝同一方向推进。
> **日常落地规范与命令**见 [../frontend-development.md](../frontend-development.md)；细则仍见 [../renderer-rules.md](../renderer-rules.md)。
> 并行协作规则见 [refactor-thread-contract.md](./refactor-thread-contract.md)，后端主线见 [backend-refactor-plan.md](./backend-refactor-plan.md)。

## 2026-06 组件库合并与前端规范化（已完成）

- `@velaros/ui-foundation` + `@velaros/ui-velar` 合并为 **`@velaros/ui`**（`packages/ui/`：`primitives/` + `product/`）。
- 组件库 CSS 已脱离 Tailwind `@apply`（纯 CSS + `.velar-*` + token）；`index.css` 拆为 **`primitives/*.css` + `@import` 聚合器**，历史迁移脚本已删除。
- Token 入口：`packages/ui/src/styles/tokens/design-tokens.css`；主题骨架：`theme-light.css` / `theme-dark.css`（`data-theme` on `<html>`）；新增 `--status-emerald`（goal-mode chip）。
- **Renderer import**：全 `src/renderer` **`@velaros/ui` root barrel 清零**，统一 subpath；历史迁移脚本已删除，启动关键路径测试通过。
- **Renderer CSS token 化**：除 `WorkbenchPage.module.css` 内 classic/graphite/darcula **主题调色板定义块**外，所有 `*.module.css` 硬编码 rgba/hex 已映射到 semantic / `--status-*` / `--ui-*` token。
- **Business 抽取**：对话区 notice / 建议卡壳层（`ChatInteractionNotice`、`InteractionSuggestionCard`、`PermissionsSettingsActionButton`）归入 `components/business/chat/`。

## 现状判断

当前 renderer 已经具备基础工程骨架：

- `components/ui/**` 已按 `buttons`、`forms`、`layout`、`overlays`、`display` 分组，已有 Button、Dialog、Select、Tabs、Panel 等基础组件。
- `components/shell/**` 承载主窗口壳层。
- `components/chat/**`、`components/settings/**`、`features/workbench/**` 承载业务体验。
- `index.css` 已经沉淀一批 `--ui-*` 全局 token。
- `WorkbenchPage.module.css` 已经开始形成独立的 `--workbench-*` 编辑器视觉域。

主要问题不在于缺少组件，而在于组件、变量、窗口视觉域和使用说明还没有形成公开契约：

- 业务组件散在 feature 和 page 附近，复用入口不够明确。
- 组件能力主要靠读源码发现，缺少可视化目录和使用说明，容易产生黑盒感。
- 全局 token、组件局部 token、工作台 token 的边界还不够稳定。
- 主窗口和编辑器窗口已经出现两种界面气质，但隔离规则没有写成硬约束。
- 部分页面仍容易把视图、状态、IPC 结果归一化和业务动作混在一起。
- 前端重构将和后端重构并行，需要提前约定 shared / preload / IPC 的变更节奏。

## 目标形态

renderer 升级为企业级可接管架构：

```text
pages
  -> features/<feature>
  -> components/business/<domain>
  -> components/ui
  -> styles/tokens

features
  -> hooks / feature model
  -> rendererIpc.<domain>
  -> shared contracts
```

分层职责：

- `pages/**`：路由入口和页面组合，只做页面级装配。
- `features/**`：具体业务体验、状态模型、业务 hook 和局部复杂交互。
- `components/business/**`：跨页面复用的业务组件库，例如 session、workspace、tool result、git、model settings。
- `components/ui/**`：无业务语义的基础原语，只表达控件、布局、弹层、列表、表单。
- `components/shell/**`：主窗口导航、顶部栏和全局壳层。
- `styles/**`：CSS Module；全局 token 只在 `index.css`，视觉域 token 只在对应 scope 根节点。
- `hooks/**`：跨 feature 复用的 renderer-only 状态和副作用。
- `shared/**`：跨端 DTO、事件、常量和纯工具，不承载 UI 语义。

## 视觉域设计

主窗口和编辑器窗口可以是两套界面风格，但必须是两套明确的视觉域，而不是组件随处特判。

### 主窗口域

适用范围：

- Chat
- Settings
- Dev Console
- 常规 shell
- 普通业务面板

视觉基线：

- 低饱和、浅色、安静、偏产品化。
- 使用 `--ui-*` token 控制字号、圆角、控件高度、间距。
- 组件默认复用 `components/ui/**`。
- 页面不声明新的大范围主题变量，除非形成稳定业务域。

### 编辑器域

适用范围：

- Workbench 工程管理页。
- 独立 workbench 编辑器窗口。
- CodeMirror、文件树、Git diff、运行和终端工具窗口。

视觉基线：

- 类 IDE 的紧凑密度，参考 IntelliJ IDEA 浅色主题。
- 使用 `.workbenchRoot` 或等价根节点承载 `--workbench-*` token。
- 圆角、行高、工具栏高度、选中态要比主窗口更紧凑。
- 允许在编辑器域内覆盖基础 UI 组件的尺寸和色彩，但必须通过父级 scope 或组件 variant，不在 TSX 中散写 inline style。

### 隔离原则

- `--ui-*` 是跨 renderer 的基础设计 token，不直接塞入 workbench 专属颜色。
- `--workbench-*` 只在 workbench 根节点下生效，不污染 chat/settings。
- 主窗口组件不得直接依赖 `--workbench-*`。
- workbench 可以复用 `components/ui/**`，但通过 `density="compact"`、`tone="editor"` 或父级 scope 适配，不复制一套行为不一致的控件。
- 新视觉域必须先写文档、命名 token，再改组件。

## Token 分层

token 分三层管理：

| 层级     | 命名                                           | 位置              | 用途                       |
| -------- | ---------------------------------------------- | ----------------- | -------------------------- |
| 全局语义 | `--background`、`--foreground`、`--border`     | `index.css :root` | Tailwind theme 和基础语义  |
| UI 基础  | `--ui-font-*`、`--ui-radius-*`、`--ui-space-*` | `index.css :root` | 主窗口和基础组件通用尺寸   |
| 视觉域   | `--workbench-*`、后续 `--dev-workbench-*`      | scope 根节点      | 特定产品域颜色、密度、状态 |

迁移规则：

- 新增 token 先确认是否已有同义 token。
- 组件内不新增一次性 token；只有跨同域多个组件复用时才抽 token。
- 颜色 token 用语义命名，不用 `--blue-1`、`--gray-2` 这类无上下文名称。
- 尺寸 token 用用途命名，不用 `--size-a`。
- 废弃 token 必须先查引用，再小步替换。

## 业务组件库

需要在应用内提供一套可见的业务组件库页面，解决“组件隐藏、只能读源码猜用法”的问题。

### 组件层级

```text
components/ui
  Button / IconButton / Input / Select / Dialog / Tabs / List / Panel

components/business
  session / workspace / git / tool-result / model / memory / editor

features
  chat / settings / devWorkbench / workbench
```

规则：

- `components/ui` 不引用 feature、preload、shared 业务 DTO。
- `components/ui` 根目录只保留 `index.ts`，实现进入 buttons/forms/layout/overlays/display 子目录。
- `components/business` 可以接受 shared DTO 或业务 view model，但不直接调 preload。
- `components/business` 不反向依赖 chat/debug/settings/shell 上层组件。
- `features` 负责取数、发起动作和拼装业务组件。
- 组件必须从目录 `index.ts` 暴露稳定入口。
- 组件 props 必须表达用户意图，不暴露内部 class 组合、IPC 字段或临时后端字段。
- `active` 业务组件必须有 domain README、domain 出口、根业务组件出口和组件库示例。

### 组件库页面

建议新增一个 dev-only 页面：

```text
/component-library
  基础组件
  业务组件
  Feature 组件
  视觉域
  Token
  交互状态
```

页面要求：

- 只在 `import.meta.env.DEV` 或 debug feature 开启时可见。
- 每个组件至少展示默认态、禁用态、加载态、错误态、空态、长文本态。
- 每个业务组件展示 props 示例、适用场景、禁止用法。
- Feature-local 展示 contract 可以进入 `Feature` 层示例，但不因此晋升为 `components/business`；跨页面复用明确后再进入 business catalog。
- 主窗口域和编辑器域必须分开展示，同一控件在两个域内的差异要可见。
- 不把组件库页面接入真实服务调用；示例数据用 fixtures。
- 组件库 fixture 文件不得直接调用 preload IPC 或 `window.open`。
- 组件库页面本身不成为业务组件依赖源。

### 使用说明

每个长期组件目录至少包含：

- `index.ts`：公开出口。
- `Component.tsx`：组件实现。
- `Component.module.css`：样式。
- `Component.examples.tsx` 或集中 fixture：组件库页面示例。
- 简短说明写在组件库注册表或同目录 README 中。

使用说明必须回答：

- 组件解决什么业务问题。
- 什么时候用它，什么时候不用它。
- 必填 props 和状态含义。
- 是否依赖主窗口域或编辑器域。
- 与后端/shared DTO 的关系。

## 状态与数据边界

renderer 重构时按下面顺序放置逻辑：

- 纯展示：`components/ui` 或 `components/business`。
- 单 feature 状态：`features/<feature>`。
- 跨 feature renderer 状态：`hooks/**` 或 context。
- 跨端协议：`shared/**`。
- 业务规则、权限、生命周期：main domain/service，不搬到 renderer。

页面组件不直接处理：

- IPC error 细节。
- 后端状态机推导。
- 文件路径安全规则。
- 工具权限决策。
- agent execution 生命周期。

## 与后端并行重构的契约

前端线程可以独立推进：

- 组件库、视觉域、token、页面结构。
- renderer-only hook 和 feature model 拆分。
- 组件 props 和 view model 收口。
- 组件库页面与 fixtures。

前端线程必须和后端线程同步：

- `src/shared/**` DTO、事件和常量变更。
- `src/preload/**` API 形状变更。
- IPC channel 新增、删除、改名。
- stream event 生命周期语义变更。
- workbench 文件、终端、搜索、Git 协议变更。

默认策略：

- 后端先提供稳定 DTO 或 adapter 兼容层，前端再接入。
- 前端先用 view model 包一层，不让页面直接绑定后端临时字段。
- shared 改动必须小步提交，同步更新 [../modules/shared-contracts.md](../modules/shared-contracts.md) 和 [../modules/ipc.md](../modules/ipc.md)。
- 不在同一 PR 同时做大规模视觉重构和 IPC 协议重构。

## 分阶段路线

### 阶段 0：准备与盘点

- 建立本文档和并行线程契约。
- 盘点 `components/ui/**`、`components/chat/**`、`components/settings/**`、`features/workbench/**` 中可沉淀的业务组件。
- 盘点 `index.css` 和 workbench 局部 token。
- 标记主窗口域与编辑器域的现有边界。

验收：

- 前端、后端线程都能从 refactor 文档找到彼此边界。
- 后续每个重构 PR 都能声明所属阶段和不触碰范围。

### 阶段 1：组件库骨架

- 新增 dev-only 组件库页面。
- 新增组件库 registry 和 fixtures。
- 先纳入 `components/ui` 的基础组件。
- 建立示例状态规范。
- 当前已落地 `/component-library` dev-only 页面、registry、基础 UI 示例、Chat Conversation feature-local 示例和 layer/search 过滤；组件库已升级为 Ant Design 式单组件文档结构，包含左侧分组/组件目录、中间全宽单组件文档、Examples demo card、Props/API 表和导入方式；可通过普通浏览器访问 `/#/component-library` 做 no-preload preview，避免业务组件库只能在 Electron 黑盒里检查。
- 当前组件库层级已区分 `Business` 与 `Feature`：前者是跨页面公开业务组件，后者是 feature 内可见 contract 示例。

验收：

- 开发者不用读源码就能看到基础组件能力。
- 组件库页面不调用真实 IPC。

### 阶段 2：业务组件显性化

- 从 chat/settings/workbench 中提取跨页面复用组件到 `components/business/**`。
- 每个业务组件提供示例和使用说明。
- 页面改为组合业务组件和 feature hook。
- 当前首批已显性化 workspace session、workspace git、model selection、model provider config、model settings status、team model matrix、skill management、tool catalog、default editor select、project discovery roots、system prompt append、permission toggles、memory overview/list/detail、tool result summary 和 tool result live renderer 候选；model/system/permission/skill/tool/memory settings 已收口为 `components/settings` 渲染壳 + `hooks/settings` view model/副作用 + `components/business` 展示组件，并通过组件库 fixtures 展示状态；active catalog 已由架构脚本校验组件文件、domain 出口、README、根出口和示例。

验收：

- 页面不再直接堆大量原生布局和重复控件。
- 业务组件 props 不暴露后端临时字段。

### 阶段 3：Token 与视觉域收口

- 梳理 `--ui-*` 全局 token。
- 将 workbench 专属 token 收到稳定根 scope。
- 给基础 UI 组件补必要的 density / tone 变体。
- 消除组件内大面积硬编码尺寸和颜色。
- 当前组件库已新增 Token 分层，展示主窗口 `--ui-*` / semantic token 和 workbench scoped token。

验收：

- 主窗口和编辑器窗口风格可并存，但变量互不污染。
- 新增 UI 能明确选择视觉域。

### 阶段 4：Feature 状态拆分

- 大型页面按 feature model、action helper、view model 拆分。
- chat stream、workbench editor、settings data 等逻辑保持测试锚点。
- 页面只做路由、布局和状态注入。
- 当前 `WorkbenchPage` 已将 layout resize/persist、顶部 run command、Git summary 派生、快捷键注册、独立窗口打开、locked project sync、editor navigation/diff 状态、surface tool-window 激活态和 command status label 拆到 feature hook / model；页面继续保留 panel 装配，并通过 `features/workbench` 公开出口消费 presentation/model provider。Git diff preview IPC 已进入 `useWorkbenchGitDiffPreview`，CodeMirror language service IPC 已进入 `models/editor/workbenchLanguageServiceIpc`。
- 当前 `ChatPage` 已将 browser layout chrome 状态（session transition、browser topbar portal host、linked chat popout、browser-layout active 通知）拆到 `useChatPageChromeState`；browser page stage IPC/view model 拆到 `useBrowserPageStage`；browser workspace stage/view model 拆到 `useChatBrowserWorkspaceSurface`；conversation state、scroll key 和 live trace summary 拆到 `useChatConversationViewModel`；conversation lazy/landing surface 拆到 `features/chat/surfaces/ChatConversationSurface`；composer + conversation pane 组合拆到 `features/chat/surfaces/ChatSessionPaneSurface`；browser stage/header/linked pane/popout 与 ChatWindow overlay 组合拆到 `features/chat/surfaces/ChatBrowserStageSurface`；composer draft state / submit action / selector view model 拆到 `useChatComposerDraftState`、`useChatComposerSubmission` 和 `useChatComposerOptions`；queued composer draft 拆到 `useQueuedComposerDrafts`；composer 麦克风系统设置 action 拆到 `useChatMicrophoneSettingsAction`；preflight toast 拆到 `useChatPreflightNoticeToast`；widget prompt / prompt feature 自定义事件桥接拆到 `useWidgetPromptBridge` / `usePromptFeaturesEnabledBridge`；workbench action draft handoff 和 action run 完成回写已迁入 `@velaros/workbench/hooks/useWorkbenchChatActionBridge`；Workbench Chat runtime 通过 `WorkbenchChatProvider` 注入，受控浏览器通过 `@velaros/browser-composition` 注入；ChatPage composer 控件协议、队列发送、预检发送和 workbench bridge 接线拆到 `features/chat/hooks/useChatPageComposerSurface`；debug pane context diagnostics / governance IPC 拆到 `features/chat/hooks/useChatDebugPaneModel`；browser linked chat side/popout UI 拆到 `BrowserLinkedChatPanels`；`check:architecture` 已阻止 ChatPage 直接导入 `components/chat/**` 或 window/browser/conversation 低层 surface。页面仍保留 chat/browser surface 选择和少量组件接线，后续继续小步收口。
- 当前 Chat runtime 已补局部说明 `hooks/chat/runtime/readme.md`，并将 workspace payload hydration / project discovery rescan 拆到 `chatWorkspaceIpcEffects`，workspace payload persistence 拆到 `chatPersistenceIpcEffects`，session delete IPC 拆到 `chatSessionIpcEffects`，stream event reducer bridge 拆到 `chatStreamingEventEffects`，stream snapshot 恢复拆到 `useChatStreamSnapshotRecovery`，stream abort IPC 拆到 `chatStreamingIpcEffects`，prompt feature/runtime model 判断拆到 `chatStreamingEventModel`，pending stream state factory/常量拆到 `chatStreamingPendingState`，`sendChat` / `provideExecutionInput` / `resolveExecutionConfirmation` 拆到 `chatExecutionIpcEffects`，rewind 文件变更回滚和记忆清理拆到 `chatExecutionRewindEffects`；`chatStreamingEventModel` 与 `chatStreamingPendingState` 已补小型单测，并已通过 `bun run check`、`bun run build`、`bun run dev` 启动冒烟和组件库 browser preview 冒烟。
- 当前 `MessageBubble` 已拆为角色分发层，assistant/user surface、assistant segment 分组、assistant footer、markdown 流式渲染、内容块分发、工具活动折叠、用户附件图库、系统工具安装建议卡片、文件变更摘要、消息动作区、action path view model、问答记忆保存/撤销 view model、系统工具安装 view model、文件变更 preview/open/rollback/restore view model 和纯 render model/tool model 已分别收口到独立组件或 `hooks/chat/**`；Chat Conversation 关键状态和 browser linked chat pane 已进入组件库 fixture 示例。后续可继续补齐 chat feature surface 说明或拆分其他 chat conversation 副作用组件。
- 当前 renderer 扁平辅助目录已收口：CSS Modules 按 `styles/ui`、`styles/components/**`、`styles/features/**`、`styles/pages/**` 归档，renderer helpers 按 `utils/chat`、`utils/tool`、`utils/browser`、`utils/workspace`、`utils/model` 等职责分目录，后续新增文件不得继续堆回根目录。
- 当前 `devWorkbench` 与 `workbench` feature 根目录已收口：Dev Console 内部文件进入 `hooks/**`、`models/**`、`devWorkbench/**`；Workbench 内部文件进入 `components/**`、`hooks/**`、`models/**`、`types/**`，根目录只保留页面入口和 `index.ts`。

验收：

- 一个 feature 的主流程能在少数入口文件内读完。
- 组件不直接承载 IPC 协议细节。

### 阶段 5：护栏自动化

逐步加强 `@velaros/arch-guard`（配置入口 `arch-guard.config.mjs`，跑 `bun run scripts:run check:architecture`）：

- 禁止 page 直接深层导入 feature 私有文件。
- 已检查 `components/business/**` 不直接调用 preload，且不反向依赖 chat/debug/settings/shell 上层组件。
- 已检查业务组件 catalog 条目必须有组件库示例，`active` 条目必须具备组件文件、domain 出口、根公开出口和 README。
- 已检查 renderer 使用的 `--ui-*` 必须先在 `index.css` 声明。
- 已检查 workbench token 不在非 workbench / component-library 文件中使用。
- 已检查 settings 组件保持 render-only：不直接调用 preload、不直接读 app/chat context、不承载 React 状态/effect/view model 组装；`hooks/settings/**` 不得反向依赖 `components/settings/**`。
- 已检查 component-library fixture 文件不得直接调用 preload IPC 或 `window.open`。
- 已检查 `components/chat/**` 不直接调用 preload，chat side effects 进入 `hooks/chat/**` 或 `features/chat/**`。
- 已检查 ChatPage / WorkbenchPage 优先从 feature 公开出口导入，避免页面重新深层绑定 feature 私有组件和 hooks。
- 已检查 ChatPage 不直接导入 `components/chat/**` 或 browser/window/conversation 低层 surface，避免页面重新变胖。
- 已检查 ChatDebugPaneSurface、CodeMirrorEditor、GitDiffEditorPanel 不直接 import `@/ipc`，IPC 细节进入对应 hook/model adapter。
- 已检查 business Git 组件不再复用 `TopBar.module.css`，长期样式归档到 `styles/components/business/git/**`。
- 已检查 settings route guard 可以从纯 `settingsRouteContract` 转出，避免为路由守卫加载 settings tab 渲染注册表。
- 已检查 ChatConversationPane、useChatConversationPaneLazyLoad、useScrollToBottom、SidebarSessionRow、CodeGraphCanvas 不直接调用原生 timeout / RAF，计时任务经 TimerScope / useTimerScope 跟随生命周期释放。
- 已检查 CodeGraphDialog / CodeGraphCanvas 不回流 inline nullish churn、conditional undefined 或 loose nullish comparison；可选 prop、boolean 归一和简单 raw type guard 的 renderer 反模式已补静态边界测试。
- 已检查 renderer 缺席值归一、三值 guard、nullish 类型契约、原型扩展空判断、对象装配、重复枚举分支、轻量 `useMemo` 和 trivial wrapper 反模式；当前验证以 `check:architecture` 与 `typecheck` 为准。
- 已检查 ChatInput 不直接调用 preload，composer 系统设置副作用留在 `hooks/chat/**` action。
- 已检查 MessageBubbleActions 不直接调用 preload，问答记忆保存/撤销留在 `hooks/chat/**` view model。
- 已检查 SystemToolInstallSuggestionCard 不直接调用 preload，系统工具安装留在 `hooks/chat/**` view model。
- 已检查 MessageFileChangeSummary 不直接调用 preload，文件变更 preview/open/rollback/restore 留在 `hooks/chat/**` view model。
- 已检查 Chat runtime 中 workspace IPC 不回流 `useChat.tsx`，persistence IPC 不回流 `useChatPersistence`，session delete IPC 不回流 `useChatSessionActions`，stream snapshot recovery / stream event reducer bridge / stream abort IPC 不回流 `useChatStreaming`，execution IPC 和 rewind file-change / memory cleanup 不回流 `useChatExecutionActions`。
- 已检查 Chat runtime README 存在，避免 runtime 局部边界重新变成黑盒。
- 检查组件库 registry 覆盖新增长期 UI / business 组件。

## 第一批推荐改动

1. 新增 dev-only 组件库页面和 registry，只接入基础 UI 组件。
2. 将 session、workspace、git、tool result 这几类跨页面组件列为首批 `components/business` 候选。
3. 给 workbench 根节点和主窗口 shell 明确视觉域命名。
4. 梳理 `index.css` 中 `--ui-*` token，补充缺失的密度、状态和表单 token。
5. 为组件库页面准备主窗口域与编辑器域两套 fixtures。

每一步都必须保持行为不变，并同步 [../renderer-rules.md](../renderer-rules.md)、[../modules/renderer.md](../modules/renderer.md) 或对应专题文档。
