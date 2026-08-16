# Renderer

## 模块范围

- 代码目录：`apps/desktop/src/renderer/src/**`
- 上游：renderer IPC contract、shared contracts
- 下游：用户界面、hooks、feature state
- 规则文档：[../renderer-rules.md](../renderer-rules.md)
- 前端开发速查（命令、别名、CI 范围）：[../frontend-development.md](../frontend-development.md)

## 职责

- 展示桌面产品 UI。
- 管理 chat、settings、tasks、archive、profile 等页面状态。
- 展示账户、设备、永久免费状态与本地 Token 用量；普通用户只使用自带密钥或本地模型，Velar Auto 仅对官方人员开放。
- 消费 main 进程 stream event 和 IPC result。
- 维护 renderer-only UI 状态、组件和 hooks。

## 不负责

- 不直接依赖 `apps/desktop/src/main/**`。
- 不推导 execution 业务状态。
- 不绕过 preload 调 IPC。
- 不把业务规则写进展示组件。
- 不包含支付、订阅、充值、兑换码或商业权益逻辑。

## 入口文件

- `apps/desktop/src/renderer/src/main.tsx`
- `apps/desktop/src/renderer/src/App.tsx`
- `apps/desktop/src/renderer/src/pages/**`
- `apps/desktop/src/renderer/src/hooks/**`
- `apps/desktop/src/renderer/src/features/**`
- `apps/desktop/src/renderer/src/components/**`
- `apps/desktop/src/renderer/src/styles/**`

## 目标分层

```text
pages
  -> features/<feature>
  -> components/business/<domain>
  -> components/ui
  -> styles/tokens
```

- `pages/**`：路由入口和页面组合，不承载长期业务编排。
- `features/**`：单一业务体验的状态模型、action helper、view model 和局部复杂交互。
- `components/business/**`：跨页面复用的业务组件库，接受 view model 或 shared DTO，不直接调用 preload。
- `components/ui/**`：无业务语义的基础控件和布局原语；根目录只保留 `index.ts`，实现按 `buttons`、`forms`、`layout`、`overlays`、`display` 分组。
- `components/settings/**`：settings 页面壳、section 排版和表单/dialog 渲染；状态和 IPC 通过 `hooks/settings/**` 注入。
- `hooks/**`：跨 feature 复用的 renderer-only 状态和副作用。
- `utils/**`：renderer-only 纯 helper，按 `app`、`chat`、`tool`、`browser`、`workspace`、`model`、`memory`、`settings`、`shell`、`storage`、`style`、`debug`、`dom`、`format`、`onboarding`、`async` 等职责分目录。
- `styles/**`：CSS Module，按 `ui`、`components/<layer>/<domain>`、`features/<feature>`、`pages` 归档；全局 token 来自 `index.css`，视觉域 token 来自对应 scope。跨页面业务组件样式留在 `styles/components/business/<domain>/**`，不从 shell/debug/chat 上层样式复用。
- 开发工作台（`features/devWorkbench/**`、运行/验证账本侧栏、`utils/devWorkbench/**`）已整体移除，Desktop renderer 不再有 dev 版聊天页；外部 Agent 通过 `velaros agent ...` 读取 `.velaros/agent-runs` 制品，质量评测仍走仓库自己的 `agent-lab`，不是 CLI 命名空间。
- `features/codeViewer/**`：聊天页轻量代码查看侧边栏——文件树 + 只读 CodeMirror 代码视图 + 轻量 diff 面 + 选项卡条 + **预览渲染器拓展面**；只消费 `Project_ListDirectory/ReadFile/SearchEntries/SearchContent` 与 workspace git 摘要，禁止 import `@velaros-ai/workbench`。完整 IDE 位于 sibling 仓 `../VelarOS-Workbench`。预览拓展面 = `codeViewerPreviewRegistry.ts` 静态注册表（ToolRenderRegistry 同款先例,按扩展名/mediaType 匹配注册 pane 渲染器）+ `CodeViewerPreviewPane.tsx` 托管（Suspense + 错误边界 + maxBytes 门）；查看器内核只认注册表不认具体格式,未命中走既有降级链（文本 → 二进制提示）,命中后失败/超大降级「系统默认应用打开」（System_OpenPath）。首个注册器 = **office 内嵌预览**（`renderers/officePreviewRenderer.tsx`,docx/xlsx/pptx,lazy 引 `@file-viewer/*` 中立包独立分 chunk;字节走 System_ReadLocalAttachmentFile,desktop 装配点 = 两个 workspace stage 模块顶层 `registerDesktopCodeViewerPreviewRenderers()`）;未来 pdf/notebook 等预览器同面追加,其他宿主可不装或另装。
- `features/chat/**` 根目录只保留 `index.ts` 和说明文档，surface 在 `surfaces/**`，页面级 composer 接线在 `hooks/**`；Chat debug pane 的 context diagnostics / governance IPC 接线在 `hooks/useChatDebugPaneModel.ts`。
- `features/game/**` 是默认关闭的官方 game mod 在 Desktop 的可拆薄壳：只持有激活投影、共享 BrowserRuntime webview 舞台和六张 CardKit 工具卡；renderer 只从 `@velaros-ai/game/contracts` 读取安全身份，游戏清单、运行时和工具实现由 main 侧从 `composition` 职责子路径注入，不得在 renderer 复制。**布局形态与浏览器空间同一条路径**（2026-08 起）：游戏空间由 `features/game/ChatGameStageSurface.tsx` 承载——舞台进 `ChatWindow` 的 `mainPane`（左，`flex-1`）、聊天进 `sidePane`（右，定宽可拖），侧栏宽度机制与浏览器空间共用 `features/chat/surfaces/useStageSideChatWidth.ts` 与 `ChatWindow.module.css` 的 `stageResizableSidePane`。它**不再**由 `ChatWorkspaceStageChrome` 承载（那是「聊天在左、舞台在右」的另一形态，套上就是双层舞台）。**承载布局的外壳同时负责投顶栏**：顶栏按钮区是 `App` 里的一个 portal 宿主，`ChatGameStageSurface` 因此按注册表直渲（调试面板开关 + mod 的 `ui.actions`，与 `ChatWorkspaceStageChrome` 同源同序）；漏投的后果是 mod 顶栏按钮整条消失，且带着「调试面板开着」切进游戏会话时侧区被面板占满、聊天不渲染而面板自己没有关闭按钮。工具卡渲染器（mod 的 T1 卡与 game 卡）的注册已上提到 `pages/ChatPage.tsx`——它注册的是全局 ToolRenderRegistry，与「本会话用哪套布局」无关，挂在某一种外壳里会让浏览器与游戏空间（两者都不套 `ChatWorkspaceStageChrome`）拿不到自定义工具卡。
- 账号入口由 `components/shell/sidebar/SidebarAccountMenu.tsx` 提供；账户资料集中在 `pages/ProfilePage.tsx`，Token 用量与服务商费用估算集中在 `pages/TokenUsagePage.tsx`，问题反馈由 `components/account/FeedbackDialog.tsx` 提交到 Cloud 管理后台。`runtime/account/CloudAccountContext.tsx` 是 main/preload 账号桥的 renderer 边界；开发预览仅在 `?accountPreview=active` 且 `import.meta.env.DEV` 时启用。
- `hooks/app/**`、`hooks/settings/**`、`hooks/chat/**` 根目录不放具体实现，按 provider/navigation/preferences/result、settings domain、chat browser/composer/conversation/messages/bridges/runtime 等职责分组。
- `pages/ChatPage.tsx` 继续削薄为 chat/browser surface 装配层，并通过 `features/chat` 公开出口消费长期 surface；browser layout chrome 状态已进入 `hooks/chat/browser/useChatPageChromeState.ts`；browser page stage IPC/view model 已进入 `hooks/chat/browser/useBrowserPageStage.ts`；browser workspace stage/view model 已进入 `hooks/chat/browser/useChatBrowserWorkspaceSurface.ts`；conversation state、scroll key 和 live trace summary 已进入 `hooks/chat/conversation/useChatConversationViewModel.ts`；conversation lazy/landing surface 已进入 `features/chat/surfaces/ChatConversationSurface.tsx`；composer + conversation pane 组合已进入 `features/chat/surfaces/ChatSessionPaneSurface.tsx`；browser stage/header/linked pane/popout 与 ChatWindow overlay 组合已进入 `features/chat/surfaces/ChatBrowserStageSurface.tsx`；composer draft state / selector view model / submit action 已进入 `hooks/chat/composer/useChatComposerDraftState.ts`、`useChatComposerOptions.ts` 和 `useChatComposerSubmission.ts`；composer queue 已进入 `hooks/chat/composer/useQueuedComposerDrafts.ts`；composer 麦克风系统设置 action 已进入 `hooks/chat/composer/useChatMicrophoneSettingsAction.ts`；preflight toast 已进入 `useChatPreflightNoticeToast.ts`；widget prompt / prompt feature 事件桥接已进入 `hooks/chat/bridges/useWidgetPromptBridge.ts` 和 `hooks/chat/bridges/usePromptFeaturesEnabledBridge.ts`；受控浏览器通过 `@velaros-ai/browser/composition`（`runtime/browser/DesktopBrowserProductRuntimeProvider`）接入 Desktop（workbench 草稿移交桥已随内嵌 workbench 摘除退场）；ChatPage composer 控件协议、队列发送、预检发送接线已进入 `features/chat/hooks/useChatPageComposerSurface.ts`；browser linked chat side/popout UI 已进入 `components/chat/browser/panels/BrowserLinkedChatPanels.tsx`。
- Chat runtime 继续按 action/effect/model 拆分，局部说明在 `hooks/chat/runtime/readme.md`：`useChatStreaming.ts` 保留流式编排，stream event reducer bridge 进入 `runtime/effects/chatStreamingEventEffects.ts`，stream snapshot 恢复进入 `runtime/hooks/useChatStreamSnapshotRecovery.ts`，stream abort IPC 进入 `runtime/ipc/chatStreamingIpcEffects.ts`，prompt feature/runtime model 判断进入 `runtime/models/chatStreamingEventModel.ts`，pending stream state factory/常量进入 `runtime/models/chatStreamingPendingState.ts`，`sendChat` / `provideExecutionInput` / `resolveExecutionConfirmation` 进入 `runtime/ipc/chatExecutionIpcEffects.ts`，rewind 文件变更回滚和记忆清理进入 `runtime/effects/chatExecutionRewindEffects.ts`，workspace payload hydration / project discovery rescan 进入 `runtime/ipc/chatWorkspaceIpcEffects.ts`，workspace payload persistence 进入 `runtime/ipc/chatPersistenceIpcEffects.ts`，session delete IPC 进入 `runtime/ipc/chatSessionIpcEffects.ts`。
- `components/chat/conversation/**` 根目录不放实现文件；layout、cards、bubbles、actions、files、markdown、tools 和 models 分目录维护。`components/chat/conversation/bubbles/MessageBubble.tsx` 保持角色分发层；action path/view model 与 open/reveal IPC 接线在 `hooks/chat/messages/useChatMessageActionViewModel.ts`，问答记忆保存/撤销 view model 与 IPC 接线在 `hooks/chat/messages/useChatMessageMemoryActionViewModel.ts`，系统工具安装建议 view model 与 IPC 接线在 `hooks/chat/messages/useSystemToolInstallSuggestionViewModel.ts`，文件变更 preview/open/rollback/restore view model 与 IPC 接线在 `hooks/chat/messages/useMessageFileChangeSummaryViewModel.ts`。

## 视觉域

- 主窗口域覆盖 Chat、Settings、Tasks 和 shell，使用 `--ui-*` token。
- 编辑器视觉域只存在于 sibling Workbench 产品，不属于 Desktop renderer。
- 两个视觉域可以在密度、圆角、选中态和工具栏高度上不同，但不得互相引用对方的专属 token。
- sibling Workbench 复用基础 UI 组件时，通过 scope、density 或 tone 适配，不复制一套行为不一致的控件。

## 组件目录边界

- 完整组件目录、registry、fixtures、Props/API 生成与文档同步门由 **VelarOS-Platform 单仓**唯一维护（`../VelarOS-Platform/component-library/`，配套 `bun run --cwd ../VelarOS-Platform build:component-library` 与 `check:ui-component-library`），不会拉起 Electron。
- Desktop 不包含组件目录路由或预览 runtime，只负责消费 `@velaros-ai/ui` 并装配宿主能力。
- 新增长期共享组件需要在 Platform 的 `packages/ui` 里提供公开出口、示例状态和使用说明。
- 登记为 active 的 Desktop 业务组件必须有组件文件、domain README、domain 出口和根业务组件出口。
- 业务组件不得依赖 chat/debug/settings/shell 上层组件；上层 surface 消费业务组件，而不是业务库反向消费上层 surface。
- 业务组件优先沉淀 session、workspace、git、system settings、tool settings、tool result、model settings、skill settings、memory、editor 等跨页面语义。
- Settings surface 当前按 `components/settings/** -> hooks/settings/** -> components/business/**` 收口；settings 组件不直接读 app/chat context，也不直接调用 preload。

## 主流程

```text
page/component
  -> hook / feature model
  -> rendererIpc.<domain>
  -> IPC
  -> stream/result
  -> renderer state reducer
  -> component render
```

## 扩展点

- 新页面：走 pages/config/router，再按 feature 收敛状态。
- 新业务状态：优先放 feature model 或 hook，不逐层散落 props。
- 新 stream 展示：同步 shared event、renderer state reducer、组件。
- 新业务组件：先确认是否跨页面复用；跨页面放 `components/business/**`，单 feature 留在 feature 内。
- 新视觉域：先写 token scope 和文档，再落组件。
- 新跨端数据：先更新 shared/preload/IPC 合同，再接 renderer view model。
- 新代码查看能力：落 `features/codeViewer/**`（纯读；编辑能力只留 editable 开关不接线）；IDE 级能力一律进 sibling 仓 `../VelarOS-Workbench`,不回流 Desktop。
- 新 chat 页面 chrome / browser surface / conversation view model / composer surface / 发送链 / custom event bridge 状态：优先放 `hooks/chat/**` 或 `features/chat/**` 等对应 feature helper，页面只组合 composer、conversation、browser stage 和 popout。
- 新 chat composer 里的系统设置、权限跳转、跨窗口动作和持久化副作用必须进 `hooks/chat/**` 或 feature action helper，`ChatInput` 只保留输入、附件、语音识别 UI 状态和回调分发。
- 新 chat conversation 展示能力：优先按纯 render model、内容块组件、动作组件、feature-local 展示组件和 `hooks/chat/**` view model 拆分；不要把 markdown 解析、工具调用聚合、附件预览、系统建议卡片、文件变更 preview/open/rollback、路径 action view model 和副作用动作重新堆回 `MessageBubble.tsx` 或 render-only 子组件。
- `components/chat/**` 作为展示组件目录，不直接调用 preload；browser stage、composer 系统设置、message actions 等接线统一落到 `hooks/chat/**` 或 `features/chat/**`。
- 新 chat runtime 能力按职责落到 `runtime/models/**`、`runtime/effects/**`、`runtime/ipc/**` 或 `runtime/hooks/**`；`useChat.tsx` / `useChatStreaming.ts` / `useChatExecutionActions.ts` / session/persistence hooks 保持流程编排，不直接吸收 workspace IPC、persistence IPC、session delete IPC、snapshot recovery、stream event reducer bridge、execution IPC、stream abort、rewind cleanup 和纯判断表。
- 新增 renderer 生命周期计时任务时，React 组件 / hook 使用 `useTimerScope`，模块级调度使用 `TimerScope`；不要把原生 timeout / RAF handle 散落在组件状态或 ref 中。

## 验证锚点

- `bun run scripts:run check:architecture`
- `bun run typecheck`

## 常见风险

- 组件承担过多状态转换。
- renderer 自己猜 execution 生命周期。
- 样式文件重名或 UI 文案覆盖布局。

## 文档同步触发点

修改页面结构、核心 hook、stream state、chat 交互或 renderer 架构时，同步本文档、[../renderer-rules.md](../renderer-rules.md) 和对应专题文档。
修改组件库、视觉域、token 分层或前后端并行边界时，同时同步 [../refactor/frontend-refactor-plan.md](../refactor/frontend-refactor-plan.md) 和 [../refactor/refactor-thread-contract.md](../refactor/refactor-thread-contract.md)。
