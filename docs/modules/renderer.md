# Renderer

## 模块范围

- 代码目录：`src/renderer/src/**`
- 上游：renderer IPC contract、shared contracts
- 下游：用户界面、hooks、feature state
- 规则文档：[../renderer-rules.md](../renderer-rules.md)
- 前端开发速查（命令、别名、CI 范围）：[../frontend-development.md](../frontend-development.md)
- 相关测试：`src/test/renderer/**`

## 职责

- 展示桌面产品 UI。
- 管理 chat、workbench、dev console、settings 等页面状态。
- 消费 main 进程 stream event 和 IPC result。
- 维护 renderer-only UI 状态、组件和 hooks。

## 不负责

- 不直接依赖 `src/main/**`。
- 不推导 execution 业务状态。
- 不绕过 preload 调 IPC。
- 不把业务规则写进展示组件。

## 入口文件

- `src/renderer/src/main.tsx`
- `src/renderer/src/App.tsx`
- `src/renderer/src/pages/**`
- `src/renderer/src/hooks/**`
- `src/renderer/src/features/**`
- `src/renderer/src/components/**`
- `src/renderer/src/styles/**`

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
- `utils/**`：renderer-only 纯 helper，按 `chat`、`tool`、`browser`、`workspace`、`model`、`markdown`、`style`、`app`、`devWorkbench` 等职责分目录。
- `styles/**`：CSS Module，按 `ui`、`components/<layer>/<domain>`、`features/<feature>`、`pages` 归档；全局 token 来自 `index.css`，视觉域 token 来自对应 scope。跨页面业务组件样式留在 `styles/components/business/<domain>/**`，不从 shell/debug/chat 上层样式复用。
- `features/devWorkbench/**` 当前根目录保留页面 presentation/model context 和运行/验证账本装配 helper；hooks 在 `hooks/**`，dev-workbench prompt/model helper 在 `devWorkbench/**`，页面辅助模型在 `models/**`。运行/验证账本侧栏由 `components/RunVerificationSidePane.tsx` 渲染，账本数据由 `hooks/useDevWorkbenchLedger.ts` 与 `devWorkbench/devWorkbenchVerification.ts` 派生；外部 supervisor / AI Manager 控制面已整体清退，renderer 仅保留聊天全能力加上轻量运行/验证账本，外部 Agent 控制改走 `velaros agent/quality` CLI 与 `.velaros/` 制品。跨 Workbench 与 Dev Workbench 共用的项目路线、文档同步和验证基线提示放在 `utils/devWorkbench/**`。
- `features/workbench/WorkbenchPage.tsx` 保持 IDE surface 装配层；feature 内部按 `components/**`、`hooks/**`、`models/**`、`types/**` 归档，layout、Git 派生、顶部 run command、快捷键、独立窗口、locked project sync、editor navigation 等状态在对应 hook/model 中维护。Git diff preview IPC 接线在 `hooks/useWorkbenchGitDiffPreview.ts`，CodeMirror language service IPC 接线在 `models/editor/workbenchLanguageServiceIpc.ts`，展示组件不直接 import `@/ipc`。
- `features/chat/**` 根目录只保留 `index.ts` 和说明文档，surface 在 `surfaces/**`，页面级 composer 接线在 `hooks/**`；Chat debug pane 的 context diagnostics / governance IPC 接线在 `hooks/useChatDebugPaneModel.ts`；`features/componentLibrary/**` 根目录只保留页面入口和出口，示例、注册表、模型分别在 `examples/**`、`registry/**`、`models/**`。
- `hooks/app/**`、`hooks/settings/**`、`hooks/chat/**` 根目录不放具体实现，按 provider/navigation/preferences/result、settings domain、chat browser/composer/conversation/messages/bridges/runtime 等职责分组。
- `pages/ChatPage.tsx` 继续削薄为 chat/browser surface 装配层，并通过 `features/chat` 公开出口消费长期 surface；browser layout chrome 状态已进入 `hooks/chat/browser/useChatPageChromeState.ts`；browser page stage IPC/view model 已进入 `hooks/chat/browser/useBrowserPageStage.ts`；browser workspace stage/view model 已进入 `hooks/chat/browser/useChatBrowserWorkspaceSurface.ts`；conversation state、scroll key 和 live trace summary 已进入 `hooks/chat/conversation/useChatConversationViewModel.ts`；conversation lazy/landing surface 已进入 `features/chat/surfaces/ChatConversationSurface.tsx`；composer + conversation pane 组合已进入 `features/chat/surfaces/ChatSessionPaneSurface.tsx`；browser stage/header/linked pane/popout 与 ChatWindow overlay 组合已进入 `features/chat/surfaces/ChatBrowserWindowSurface.tsx`；composer draft state / selector view model / submit action 已进入 `hooks/chat/composer/useChatComposerDraftState.ts`、`useChatComposerOptions.ts` 和 `useChatComposerSubmission.ts`；composer queue 已进入 `hooks/chat/composer/useQueuedComposerDrafts.ts`；composer 麦克风系统设置 action 已进入 `hooks/chat/composer/useChatMicrophoneSettingsAction.ts`；preflight toast 已进入 `useChatPreflightNoticeToast.ts`；widget prompt / prompt feature 事件桥接已进入 `hooks/chat/bridges/useWidgetPromptBridge.ts` 和 `hooks/chat/bridges/usePromptFeaturesEnabledBridge.ts`；workbench action draft handoff 与 action run 完成回写已进入 `features/workbench/hooks/useWorkbenchChatActionBridge.ts`；ChatPage composer 控件协议、队列发送、预检发送和 workbench bridge 接线已进入 `features/chat/hooks/useChatPageComposerSurface.ts`；browser linked chat side/popout UI 已进入 `components/chat/browser/panels/BrowserLinkedChatPanels.tsx`。
- Chat runtime 继续按 action/effect/model 拆分，局部说明在 `hooks/chat/runtime/readme.md`：`useChatStreaming.ts` 保留流式编排，stream event reducer bridge 进入 `runtime/effects/chatStreamingEventEffects.ts`，stream snapshot 恢复进入 `runtime/hooks/useChatStreamSnapshotRecovery.ts`，stream abort IPC 进入 `runtime/ipc/chatStreamingIpcEffects.ts`，prompt feature/runtime model 判断进入 `runtime/models/chatStreamingEventModel.ts`，pending stream state factory/常量进入 `runtime/models/chatStreamingPendingState.ts`，`sendChat` / `provideExecutionInput` / `resolveExecutionConfirmation` 进入 `runtime/ipc/chatExecutionIpcEffects.ts`，rewind 文件变更回滚和记忆清理进入 `runtime/effects/chatExecutionRewindEffects.ts`，workspace payload hydration / project discovery rescan 进入 `runtime/ipc/chatWorkspaceIpcEffects.ts`，workspace payload persistence 进入 `runtime/ipc/chatPersistenceIpcEffects.ts`，session delete IPC 进入 `runtime/ipc/chatSessionIpcEffects.ts`。
- `components/chat/conversation/**` 根目录不放实现文件；layout、cards、bubbles、actions、files、markdown、tools 和 models 分目录维护。`components/chat/conversation/bubbles/MessageBubble.tsx` 保持角色分发层；action path/view model 与 open/reveal IPC 接线在 `hooks/chat/messages/useChatMessageActionViewModel.ts`，问答记忆保存/撤销 view model 与 IPC 接线在 `hooks/chat/messages/useChatMessageMemoryActionViewModel.ts`，系统工具安装建议 view model 与 IPC 接线在 `hooks/chat/messages/useSystemToolInstallSuggestionViewModel.ts`，文件变更 preview/open/rollback/restore view model 与 IPC 接线在 `hooks/chat/messages/useMessageFileChangeSummaryViewModel.ts`。

## 视觉域

- 主窗口域覆盖 Chat、Settings、Dev Console 和 shell，使用 `--ui-*` token。
- 编辑器域覆盖 Workbench，使用 workbench 根节点下的 `--workbench-*` token。
- 两个视觉域可以在密度、圆角、选中态和工具栏高度上不同，但不得互相引用对方的专属 token。
- Workbench 复用基础 UI 组件时，通过 scope、density 或 tone 适配，不复制一套行为不一致的控件。

## 组件库方向

- 当前 dev-only 组件库页面为 `/component-library`，单组件文档的阅读顺序为：**导入方式** → **适用场景** → **推荐用法**（与仓库内真实文件一致的路径化代码片段 + 实时预览；业务夹具同列）→ **通用用法**（仅在与推荐**不重复**时展示；可缺省）→ **Props / API**。
- 设置页 Tabs 外壳抽至 `components/settings/layout/SettingsTabsFrame.tsx`（`styles/components/settings/SettingsTabsFrame.module.css`），`SettingsPage` 只做分区数据与 `TabsContent` 装配；组件库 Tabs 条目引用同一实现，避免平行维护一套「演示用」布局。
- 单独浏览组件库时运行 `bun run scripts:run component-library:browser`；默认启动 browser-only renderer server 并打开 `http://127.0.0.1:5201/#/component-library`，不会拉起 Electron，自动化验证可使用 `bun run scripts:run component-library:browser -- --no-open`。
- 组件库当前包含 `Chat Conversation` feature-local section，用 fixture 展示消息气泡、runtime notice、加载骨架和 browser linked chat pane；示例不得接真实 session、open/reveal 路径、popout window 或系统安装动作。
- 组件库示例使用 fixtures，不接真实 IPC。
- 组件库 `Business` 层只放跨页面公开业务组件；`Feature` 层用于展示仍归属单一 feature 的稳定 surface / 状态 contract。
- 新增长期组件需要提供公开出口、示例状态和使用说明。
- 登记为 active 的业务组件必须有组件文件、domain README、domain 出口、根业务组件出口和组件库示例。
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
- 新 workbench 页面状态：优先放 `features/workbench/hooks/useWorkbench*` hook 或 `features/workbench/models/**/workbench*Model.ts`，页面只组合 tool pane / editor / status bar。
- 新 chat 页面 chrome / browser surface / conversation view model / composer surface / 发送链 / custom event bridge 状态：优先放 `hooks/chat/**` 或 `features/chat/**` 等对应 feature helper，页面只组合 composer、conversation、browser stage 和 popout。
- 新 chat composer 里的系统设置、权限跳转、跨窗口动作和持久化副作用必须进 `hooks/chat/**` 或 feature action helper，`ChatInput` 只保留输入、附件、语音识别 UI 状态和回调分发。
- 新 chat conversation 展示能力：优先按纯 render model、内容块组件、动作组件、feature-local 展示组件和 `hooks/chat/**` view model 拆分；不要把 markdown 解析、工具调用聚合、附件预览、系统建议卡片、文件变更 preview/open/rollback、路径 action view model 和副作用动作重新堆回 `MessageBubble.tsx` 或 render-only 子组件。
- `components/chat/**` 作为展示组件目录，不直接调用 preload；browser stage、composer 系统设置、message actions 等接线统一落到 `hooks/chat/**` 或 `features/chat/**`。
- 新 chat runtime 能力按职责落到 `runtime/models/**`、`runtime/effects/**`、`runtime/ipc/**` 或 `runtime/hooks/**`；`useChat.tsx` / `useChatStreaming.ts` / `useChatExecutionActions.ts` / session/persistence hooks 保持流程编排，不直接吸收 workspace IPC、persistence IPC、session delete IPC、snapshot recovery、stream event reducer bridge、execution IPC、stream abort、rewind cleanup 和纯判断表。
- 新增 renderer 生命周期计时任务时，React 组件 / hook 使用 `useTimerScope`，模块级调度使用 `TimerScope`；不要把原生 timeout / RAF handle 散落在组件状态或 ref 中。
- 新开发工作台 UI 状态优先放 `features/devWorkbench/**`（hooks / models / components / `devWorkbench/**` helper）或对应 hook；运行/验证账本展示统一走 `components/RunVerificationSidePane.tsx` 与 `hooks/useDevWorkbenchLedger.ts`，不要散落成页面内 ad hoc 字符串。

## 测试锚点

- `src/test/renderer/hooks/**`
- `src/test/renderer/features/**`
- `src/test/renderer/utils/**`
- Chat runtime 小型测试已覆盖 `src/test/renderer/hooks/chatStreamingEventModel.test.ts` 和 `src/test/renderer/hooks/chatStreamingPendingState.test.ts`，分别锚定 prompt feature / terminal event / runtime model 同步判断，以及 pending stream state factory 和 typing buffer 常量。
- `src/test/renderer/features/rendererTimerScopeBoundary.test.ts` 锚定长期 renderer 组件 / hook 的 timer 生命周期边界，避免 raw timeout / RAF 回流。
- `src/test/renderer/features/rendererCodeGraphStyleBoundary.test.ts`、`rendererOptionalValueStyleBoundary.test.ts`、`rendererBooleanCoercionStyleBoundary.test.ts`、`rendererTypeGuardStyleBoundary.test.ts`、`rendererNullishNormalizationStyleBoundary.test.ts`、`rendererLiteralGuardStyleBoundary.test.ts`、`rendererNullishTypeContractBoundary.test.ts`、`rendererPrototypeExtensionStyleBoundary.test.ts`、`rendererObjectAssemblyStyleBoundary.test.ts`、`rendererControlFlowStyleBoundary.test.ts`、`rendererMemoStyleBoundary.test.ts` 和 `rendererTrivialWrapperStyleBoundary.test.ts` 锚定 renderer 样式护栏，避免 code graph / 可选 prop / boolean 归一 / 类型判断 / 缺席值归一 / 三值 guard / 对象装配 / 控制流 / 轻量 memo 等局部反模式回流。
- `bun run scripts:run check:architecture` 覆盖 `styles/`、`utils/`、关键 feature / component / hook 根目录扁平文件护栏、`components/business/**` preload / 上层组件导入边界、settings render-only 边界、`components/chat/**` preload 边界、ChatPage 到 `features/chat/**` 的 surface 组合边界、ChatInput composer 副作用边界、chat conversation action / install / file-change 组件 render-only 边界、chat runtime README / workspace IPC / persistence IPC / session delete IPC / snapshot / event bridge / execution IPC / stream abort / rewind effect 边界、业务组件 catalog 可见性和 active 组件出口、component-library no-preload preview、settings route guard 纯合同出口、`--ui-*` token 声明和 `--workbench-*` 视觉域作用域。

## 常见风险

- 组件承担过多状态转换。
- renderer 自己猜 execution 生命周期。
- 样式文件重名或 UI 文案覆盖布局。

## 文档同步触发点

修改页面结构、核心 hook、stream state、workbench/dev console/chat 交互或 renderer 架构时，同步本文档、[../renderer-rules.md](../renderer-rules.md) 和对应专题文档。
修改组件库、视觉域、token 分层或前后端并行边界时，同时同步 [../refactor/frontend-refactor-plan.md](../refactor/frontend-refactor-plan.md) 和 [../refactor/refactor-thread-contract.md](../refactor/refactor-thread-contract.md)。
