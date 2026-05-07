# 当前交接快照

> 用于上下文耗尽或切换新窗口后的接续。
> 新窗口接手时，先读本文，再读 [readme.md](./readme.md)、[ai-change-protocol.md](./ai-change-protocol.md)、[documentation-sync.md](./documentation-sync.md) 和 [../modules/readme.md](../modules/readme.md)。

## 当前目标

准备进入前后端并行瘦身与架构升级。

主线不是重写架构，而是在保留现有分层的前提下：

- 收口 IPC / Service 边界。
- 拆胖工具和胖 helper。
- 减少冗余适配和转换。
- 建立 renderer 组件库、视觉域和 token 分层。
- 让主窗口与编辑器窗口可以保持两套清晰风格而互不污染。
- 让人和 AI 都能按模块文档恢复上下文。
- 限制 AI 机械新增测试文件。

## 已完成准备

- 建立 AI change harness：`docs/harness/**`。
- 建立模块文档索引和模块说明：`docs/modules/**`。
- 建立后端重构计划：`docs/refactor/backend-refactor-plan.md`。
- 建立前端重构计划：`docs/refactor/frontend-refactor-plan.md`。
- 建立前后端并行线程契约：`docs/refactor/refactor-thread-contract.md`。
- 前端线程已建立 dev-only `/component-library`、业务组件 catalog / fixtures、feature-local 示例层和首批业务组件域；组件库支持无 Electron preload 的普通浏览器预览入口，并已升级为 Ant Design 式文档型结构：左侧分组/组件目录、顶部概览、组件 Contract、Props/API 表、When to use/Avoid、fixture preview 和示例代码块；页面框架文案已接入中英文 i18n，fixture 示例内容仍按开发样例数据管理。
- Settings surface 已按 `components/settings` 渲染壳、`hooks/settings` 状态/副作用、`components/business` 业务展示组件收口，覆盖 system、permission、skill、tool、model 和 memory settings。
- WorkbenchPage 已削薄为 IDE surface 装配层，layout resize/persist、top run command、Git summary 派生、keyboard shortcuts、project window actions、standalone project sync、editor navigation/diff state 和 command status label 已拆到同目录 hooks/model。
- Workbench surface tool-window 激活态已进入 `useWorkbenchSurfaceState`。
- Chat feature surface 使用说明已补 `src/renderer/src/features/chat/readme.md`，约定 ChatPage 只消费 `features/chat/**`，组件库示例必须保持 fixture-only。
- ChatPage 的 browser layout chrome 状态已进入 `hooks/chat/useChatPageChromeState.ts`；browser page stage IPC/view model 已进入 `hooks/chat/useBrowserPageStage.ts`；browser workspace stage/view model 已进入 `hooks/chat/useChatBrowserWorkspaceSurface.ts`；conversation state、scroll key 和 live trace summary 已进入 `hooks/chat/useChatConversationViewModel.ts`；conversation lazy/landing surface 已进入 `features/chat/ChatConversationSurface.tsx`；composer + conversation pane 组合已进入 `features/chat/ChatSessionPaneSurface.tsx`；browser stage/header/linked pane/popout 与 ChatWindow overlay 组合已进入 `features/chat/ChatBrowserWindowSurface.tsx`；composer draft state / selector view model / submit action 已进入 `hooks/chat/useChatComposerDraftState.ts`、`hooks/chat/useChatComposerOptions.ts` 和 `hooks/chat/useChatComposerSubmission.ts`；queued composer draft 已进入 `hooks/chat/useQueuedComposerDrafts.ts`；composer 麦克风系统设置 action 已进入 `hooks/chat/useChatMicrophoneSettingsAction.ts`；preflight toast 已进入 `hooks/chat/useChatPreflightNoticeToast.ts`；widget prompt / prompt feature 事件桥接已进入 `hooks/chat/useWidgetPromptBridge.ts` 和 `hooks/chat/usePromptFeaturesEnabledBridge.ts`；workbench action draft handoff 与 action run 完成回写已进入 `features/workbench/useWorkbenchChatActionBridge.ts`；ChatPage composer 控件协议、队列发送、预检发送和 workbench bridge 接线已进入 `features/chat/useChatPageComposerSurface.ts`；browser linked chat side/popout UI 已进入 `components/chat/browser/BrowserLinkedChatPanels.tsx`。
- Chat runtime 局部说明已补 `src/renderer/src/hooks/chat/runtime/readme.md`，说明 main hooks、`*IpcEffects.ts`、event effects、pure model 和测试锚点边界。
- Chat runtime 已开始按企业级职责拆分：workspace payload hydration / project discovery rescan 在 `chatWorkspaceIpcEffects.ts`，workspace payload persistence 在 `chatPersistenceIpcEffects.ts`，session delete IPC 在 `chatSessionIpcEffects.ts`，stream event reducer bridge 在 `chatStreamingEventEffects.ts`，stream snapshot 恢复在 `hooks/chat/runtime/useChatStreamSnapshotRecovery.ts`，stream abort IPC 在 `chatStreamingIpcEffects.ts`，prompt feature/runtime model 判断在 `chatStreamingEventModel.ts`，pending stream state factory/常量在 `chatStreamingPendingState.ts`，`sendChat` / `provideExecutionInput` / `resolveExecutionConfirmation` 在 `chatExecutionIpcEffects.ts`，rewind 文件变更回滚和记忆清理在 `chatExecutionRewindEffects.ts`。
- Chat runtime 小型测试已补：`src/test/renderer/hooks/chatStreamingEventModel.test.ts` 覆盖 prompt feature、runtime model sync、terminal event 判断；`src/test/renderer/hooks/chatStreamingPendingState.test.ts` 覆盖 pending stream state factory 和 typing buffer 常量。
- MessageBubble 已从胖消息组件拆为角色分发层：assistant/user surface 在 `AssistantMessageBubble.tsx` / `UserMessageBubble.tsx`，assistant segment 分组在 `AssistantMessageSegments.tsx`，assistant footer 在 `AssistantMessageFooter.tsx`，action path/view model 和 open/reveal IPC 接线在 `hooks/chat/useChatMessageActionViewModel.ts`，问答记忆保存/撤销 view model 与 IPC 接线在 `hooks/chat/useChatMessageMemoryActionViewModel.ts`，系统工具安装建议 view model 与 IPC 接线在 `hooks/chat/useSystemToolInstallSuggestionViewModel.ts`，文件变更 preview/open/rollback/restore view model 与 IPC 接线在 `hooks/chat/useMessageFileChangeSummaryViewModel.ts`，markdown/streaming/status marker 在 `MessageMarkdownBlocks.tsx`，内容块分发在 `MessageContentBlock.tsx`，工具活动折叠与合并工具行在 `MessageToolActivity.tsx`，系统工具安装建议展示在 render-only 的 `SystemToolInstallSuggestionCard.tsx`，文件变更摘要展示在 render-only 的 `MessageFileChangeSummary.tsx`，用户附件展示在 `UserAttachmentGallery.tsx`，消息动作在 render-only 的 `MessageBubbleActions.tsx`，纯派生逻辑在 `messageBubbleMarkdownModel.ts`、`messageBubbleRenderModel.ts`、`messageBubbleToolModel.ts`。
- 组件库已新增 `Chat Conversation` section，fixture-only 展示 user / completed assistant / streaming assistant message bubble、runtime notice、side-pane skeleton 和 browser linked chat pane；示例不提供真实 open/reveal 路径、安装动作或 popout window 打开动作。
- RootRuntime 已提供 dev-only no-preload 组件库 browser preview：`http://localhost:<port>/#/component-library` 在普通浏览器中只挂 `AppConfigProvider`、`I18nProvider`、`GlobalMessageProvider` 和组件库页面，不加载 ChatProvider/AppRuntime；`useSystemConfigState` 在无 preload 时使用默认配置并保持本地更新。
- 可用 `bun run component-library:browser` 单独启动组件库浏览器预览；默认打开 `http://127.0.0.1:5201/#/component-library`，不会启动 Electron 主窗口；验证或脚本环境可加 `-- --no-open`。
- `scripts/checkArchitecture.mjs` 已补 renderer 护栏：business 组件禁止直接 preload 和反向依赖上层 surface；active catalog 检查组件文件/domain README/出口/组件库示例；settings 组件保持 render-only；`hooks/settings/**` 不得反向依赖 settings 组件；component-library fixture 禁止直接 `window.api` / `window.open`；component-library no-preload preview 与 system config IPC guard 受检；`components/chat/**` 禁止直接 preload；ChatPage 禁止直接导入 `components/chat/**` 和 browser/window/conversation 低层 surface；ChatInput / MessageBubbleActions / SystemToolInstallSuggestionCard / MessageFileChangeSummary 禁止直接 preload；chat runtime README 必须存在，workspace IPC / persistence IPC / session delete IPC / snapshot / event bridge / execution IPC / stream abort / rewind effect 不回流主流程 hook；`--ui-*` 和 `--workbench-*` token 作用域受检。
- 前端里程碑验证已跑通：`bun run check` 通过，包含 architecture、migrations、node/web typecheck 和全量 `bun test`（532 tests）。
- 前端生产构建验证已跑通：`bun run build` 通过，包含 main、preload 和 renderer 三段 electron-vite production build。
- 前端 dev 启动冒烟已跑通：`bun run dev` 完成 architecture guard、main/preload dev build、renderer dev server 启动，并进入 Electron `app ready`；本次进程在冒烟窗口期后主动停止。
- 组件库 no-preload browser preview 修复后已重新跑通 `bun run build`，确认正式 Electron 打包链路未受影响。
- 组件库 browser preview 已用 Puppeteer fallback 做过无 preload UI 冒烟：初始 31/31 条目、Ant Design 式 docs copy / Contract / Props/API / Public import / Examples / 示例代码 import 均可见，搜索 `chat` 后 9/31、Business 分段 17/31，console errors/warnings 均为空；`src/renderer/index.html` 已补空 data favicon，避免普通浏览器默认 `/favicon.ico` 404 噪音，并已重新跑通 `bun run build`。
- 重写文档总索引：`docs/readme.md`。
- 更新硬规则：`docs/rules.md`、`docs/service-rules.md`、`docs/renderer-rules.md`、`docs/engineering.md`。
- 更新主路径地图：`docs/architecture-map.md`。
- 升级 `scripts/checkArchitecture.mjs`：
  - 分层导入边界。
  - IPC handler 边界。
  - Service `registerHandlers()` 新增限制。
  - renderer style 检查。
  - docs 链接和模块索引检查。
- 清理测试文件：
  - 测试文件数从约 `133` 降到 `113`。
  - 测试代码量降到约 `18847` 行。
  - 删除了一批低价值、碎片化的 workbench renderer 小测试。
- 写入测试新增规则：
  - 测试新增采用风险驱动。
  - 不再默认每次改动都新增测试文件。
  - 优先扩展相邻已有测试。

## 已验证

最近通过的通用验证：

```text
bun run check:architecture
bun run typecheck
bun test src/test/renderer/features/workbench src/test/main/services/workbench
```

前端线程最近通过的里程碑验证：

```text
bun run check
bun run build
bun run dev
```

`bun run check` 已覆盖 architecture、migrations、node/web typecheck 和全量 `bun test`（532 tests）。`bun run dev` 冒烟已确认 Electron 进入 `app ready`，退出是冒烟脚本主动停止进程。后续每轮继续不建议重复跑全量验证，除非进入提交收尾或触碰 shared/preload/IPC 合同。

前端 worktree 最近通过的轻量验证：

```text
bun run typecheck:web
bun run check:architecture
```

前端 worktree 最近通过的 UI 冒烟：

```text
bun run dev
http://localhost:5201/#/component-library
bun run component-library:browser -- --no-open
```

组件库 browser preview 已确认可在无 preload 的普通浏览器中渲染 31/31 条目，可看到 docs overview / Contract / Props/API / Public import / Examples / 示例代码块，可通过搜索 `chat` 过滤到 9/31，可切到 Business 分段 17/31；最近一次 Puppeteer fallback 冒烟无 console errors/warnings。

前端线程按“每轮小步收口、里程碑末尾再跑全量测试”的节奏推进，不建议每次继续都跑完整测试。

## 工作区注意

当前工作区有大量未提交改动，包含用户/前序工作留下的代码、文档、测试和新模块。

新窗口接手时必须先运行：

```text
git status --short
```

并遵守：

- 不要回滚已有改动。
- 不要用 `git reset --hard` 或 `git checkout --`。
- 不要把准备工作和业务重构混成一个无边界改动。
- 只修改当前任务需要的文件。

## 建议切片与提交边界

当前前端 worktree 变更较大，建议按下列顺序审阅或拆提交；如临时不拆提交，也应按这些边界写 PR 描述。

1. 组件库平台与架构护栏：
   - 目标：建立可见的 dev-only 文档型组件库入口、no-preload browser preview、catalog/fixture 规则和架构检查。
   - 核心文件：`src/renderer/src/features/componentLibrary/**`、`src/renderer/src/pages/ComponentLibraryPage.tsx`、`src/renderer/src/RootRuntime.tsx`、`src/renderer/src/hooks/app/useSystemConfigState.ts`、`src/renderer/src/config/pages.config.ts`、`src/renderer/src/components/shell/**`、`src/renderer/src/styles/ComponentLibraryPage.module.css`、`scripts/checkArchitecture.mjs`。
   - 审阅重点：组件库保持 fixture-only；文档结构包含 overview、左侧分组目录、Contract、Props/API 表、Examples 和示例代码块；browser preview 不加载 ChatProvider/AppRuntime；护栏覆盖 active business component、fixture preload 禁止、no-preload preview 和 visual token 作用域。
   - 不混入：真实 IPC 合同、preload API、新业务写入流程。

2. 业务组件库与 Settings 收口：
   - 目标：把跨页面业务 UI 沉淀到 `components/business/**`，Settings 页面只保留 section/render shell，状态和副作用进入 `hooks/settings/**`。
   - 核心文件：`src/renderer/src/components/business/**`、`src/renderer/src/components/settings/**`、`src/renderer/src/hooks/settings/**`、`src/renderer/src/styles/*Settings*.module.css`、`src/renderer/src/styles/*Panel.module.css`、`src/renderer/src/styles/*Card.module.css`。
   - 审阅重点：business 组件不反向依赖 chat/debug/settings/shell；settings 组件不直接调用 preload；catalog、domain README、出口和组件库示例同步。
   - 不混入：chat runtime、workbench editor 行为、shared DTO 改动。

3. Workbench 页面削薄：
   - 目标：让 `WorkbenchPage` 保持 IDE surface 装配层，把 layout、Git、快捷键、独立窗口、导航状态和 command label 拆到 feature-local hooks/model。
   - 核心文件：`src/renderer/src/features/workbench/WorkbenchPage.tsx`、`src/renderer/src/features/workbench/useWorkbench*.ts`、`src/renderer/src/features/workbench/workbenchCommandStatusModel.ts`、`src/renderer/src/hooks/workspace/useWorkspaceGitActions.ts`。
   - 审阅重点：页面读起来是否只负责装配；hooks 是否仍在 renderer 边界内；不触碰 main/workspace IPC 合同。
   - 不混入：chat conversation 组件、settings 组件迁移。

4. Chat 页面 surface 与 composer/browser 收口：
   - 目标：把 `ChatPage` 从胖页面削薄为 `features/chat/**` surface 组合，browser、conversation、composer 状态进入 hooks 和 feature-local surface。
   - 核心文件：`src/renderer/src/pages/ChatPage.tsx`、`src/renderer/src/features/chat/**`、`src/renderer/src/hooks/chat/useChat*`、`src/renderer/src/hooks/chat/useBrowserPageStage.ts`、`src/renderer/src/components/chat/browser/**`、`src/renderer/src/components/chat/composer/**`。
   - 审阅重点：ChatPage 不直接导入 `components/chat/**` 低层组件；ChatInput 不直接调 preload；browser linked chat pane 保持 fixture 示例与真实 surface 分离。
   - 不混入：runtime stream reducer、MessageBubble 深层渲染拆分。

5. Chat conversation/message 组件拆分：
   - 目标：将 `MessageBubble` 从 2000 行级别的胖组件拆为角色 surface、内容块、工具活动、动作区和 render model/view model。
   - 核心文件：`src/renderer/src/components/chat/conversation/**`、`src/renderer/src/hooks/chat/useChatMessage*`、`src/renderer/src/hooks/chat/useSystemToolInstallSuggestionViewModel.ts`、`src/renderer/src/hooks/chat/useMessageFileChangeSummaryViewModel.ts`、`src/renderer/src/features/componentLibrary/componentLibraryChatExamples.tsx`。
   - 审阅重点：展示组件 render-only；open/reveal、memory、install、file-change preview/open/rollback/restore 副作用在 `hooks/chat/**`；组件库示例不触发真实动作。
   - 不混入：chat runtime stream 编排和 workspace payload 持久化。

6. Chat runtime effect/model 拆分与小型测试：
   - 目标：把 runtime IPC/effect/event bridge/pure model 从主流程 hook 中拆出，保留 `useChatStreaming` / `useChatExecutionActions` 等主流程的编排语义。
   - 核心文件：`src/renderer/src/hooks/chat/runtime/**`、`src/test/renderer/hooks/chatStreamingEventModel.test.ts`、`src/test/renderer/hooks/chatStreamingPendingState.test.ts`。
   - 审阅重点：`window.api` 调用只在对应 `*IpcEffects.ts`；event reducer bridge 不回流 `useChatStreaming.ts`；pure model 有小型测试锚点。
   - 不混入：preload channel/shared event 语义改动。

7. 文档同步与验证记录：
   - 目标：把规则、模块地图、前端计划、handoff 和验证状态同步到当前架构。
   - 核心文件：`docs/harness/current-handoff.md`、`docs/modules/renderer.md`、`docs/refactor/frontend-refactor-plan.md`、`docs/renderer-rules.md`。
   - 审阅重点：文档中的边界与 `scripts/checkArchitecture.mjs` 一致；验证记录区分里程碑全量验证、轻量检查和 UI 冒烟。
   - 不混入：新的功能行为或额外测试扩张。

## 前端 PR 描述草稿

标题建议：

```text
Refactor renderer architecture surfaces and business component library
```

摘要：

- 建立 Ant Design 式 dev-only 文档组件库、business component catalog、feature-local fixture 示例、Props/API 表、示例代码块、视觉域/token 示例，以及无 Electron preload 的 browser preview。
- 将 Settings、Workbench、ChatPage、MessageBubble 和 Chat runtime 按 render shell、feature surface、view model、IPC effect、pure model 分层收口。
- 补 `check:architecture` renderer 护栏，覆盖 business 组件、settings render-only、chat render-only/runtime effect、component-library fixture/no-preload preview 和 token 作用域。
- 更新 renderer 规则、模块文档、前端计划和 handoff，记录前后端并行边界与验证状态。

验证：

```text
bun run check
bun run build
bun run dev
bun run typecheck:web
bun run check:architecture
git diff --check
```

UI 冒烟：

```text
http://localhost:5201/#/component-library
```

结果：组件库 browser preview 可在无 preload 的普通浏览器中渲染 31/31 条目，docs overview / Contract / Props/API / Public import / Examples / 示例代码块可见，搜索 `chat` 后过滤到 9/31；Electron dev 启动进入 `app ready`。

补充：最近一次 Puppeteer fallback UI 冒烟还确认 Business 分段为 17/31，且 console errors/warnings 为空。

风险与回归重点：

- Chat stream、execution confirmation、message action、file-change rollback/restore 仍需人工走查真实 Electron 场景。
- Settings 持久化和 business 组件显示状态需人工抽查 system、permissions、model、tool、skill、memory tabs。
- Workbench 独立窗口、Git action 和 editor navigation 需要人工抽查；本轮未改 shared/preload/IPC 合同。

## 并行线程约定

后续前端和后端可以同时推进，但必须遵守 [../refactor/refactor-thread-contract.md](../refactor/refactor-thread-contract.md)：

- 前端线程优先处理 renderer 组件库、视觉域、token、feature state 和页面结构。
- 后端线程优先处理 IPC adapter、Service、Domain、Storage、Tools、Agent runtime 的瘦身。
- `src/shared/**`、`src/preload/**`、IPC channel 和 stream event 语义是共享合同，不能由任一线程静默修改。
- 需要改合同时单独切 shared-contract 改动，并同步 IPC/shared 文档。

## 下一步推荐

正式后端重构第一刀建议：

```text
SystemService / SystemIpcAdapter IPC 边界收口
```

原因：

- 架构收益高。
- 风险比直接拆 agent/tool 低。
- 当前 `SystemIpcAdapter` 仍桥接到 `SystemService.registerHandlers()`，是明确历史例外。
- `checkArchitecture` 已经把它标成允许但不应继续扩大的历史包袱。

推荐阅读顺序：

1. `docs/readme.md`
2. `docs/harness/ai-change-protocol.md`
3. `docs/modules/ipc.md`
4. `docs/modules/services.md`
5. `docs/modules/domain-system.md`
6. `docs/refactor/backend-refactor-plan.md`
7. `src/main/ipc/SystemIpcAdapter.ts`
8. `src/main/services/system/SystemService.ts`
9. `src/main/ipc/WorkbenchIpcAdapter.ts` 作为 adapter 迁移参考

正式前端重构下一刀建议：

```text
继续削薄 chat/workbench 页面与 feature state，同时补齐业务组件库说明和视觉域示例
```

原因：

- 当前组件库、settings 收口、WorkbenchPage 状态拆分、ChatPage browser/conversation/composer surface 接线、browser page stage 副作用收口、ChatInput 系统设置副作用收口、MessageBubble 展示拆分、MessageBubbleActions 记忆副作用收口、系统工具安装副作用收口、文件变更摘要副作用收口、chat runtime README、chat runtime IPC/effect/event bridge 拆分、runtime 小型单测和 Chat Conversation / browser linked chat 组件库示例已经落地，并已通过 `bun run check`、`bun run build`、`bun run dev` 启动冒烟和组件库 browser preview 冒烟；下一步可做人工 UI 走查或准备整理提交。
- 继续避开 shared/preload/IPC 合同，保证后端 IPC/Service 瘦身线程可独立推进。
- 每次新增长期业务组件时同步 catalog、fixture 和 domain README，避免组件重新变成黑盒。

推荐阅读顺序：

1. `docs/readme.md`
2. `docs/renderer-rules.md`
3. `docs/modules/renderer.md`
4. `docs/refactor/frontend-refactor-plan.md`
5. `docs/refactor/refactor-thread-contract.md`
6. `src/renderer/src/components/business/readme.md`
7. `src/renderer/src/components/business/businessComponentCatalog.ts`
8. `src/renderer/src/features/componentLibrary/componentLibraryBusinessExamples.tsx`
9. `src/renderer/src/hooks/settings/**`
10. `src/renderer/src/hooks/chat/useBrowserPageStage.ts`
11. `src/renderer/src/hooks/chat/useChatBrowserWorkspaceSurface.ts`
12. `src/renderer/src/hooks/chat/useChatConversationViewModel.ts`
13. `src/renderer/src/hooks/chat/useChatComposerDraftState.ts`
14. `src/renderer/src/hooks/chat/useChatComposerOptions.ts`
15. `src/renderer/src/hooks/chat/useChatComposerSubmission.ts`
16. `src/renderer/src/hooks/chat/useQueuedComposerDrafts.ts`
17. `src/renderer/src/hooks/chat/useChatMicrophoneSettingsAction.ts`
18. `src/renderer/src/hooks/chat/useWidgetPromptBridge.ts`
19. `src/renderer/src/hooks/chat/runtime/useChatStreaming.ts`
20. `src/renderer/src/hooks/chat/runtime/readme.md`
21. `src/renderer/src/hooks/chat/runtime/useChatStreamSnapshotRecovery.ts`
22. `src/renderer/src/hooks/chat/runtime/chatStreamingEventModel.ts`
23. `src/renderer/src/hooks/chat/runtime/chatStreamingPendingState.ts`
24. `src/renderer/src/hooks/chat/runtime/chatStreamingIpcEffects.ts`
25. `src/renderer/src/hooks/chat/runtime/chatStreamingEventEffects.ts`
26. `src/renderer/src/hooks/chat/runtime/useChatExecutionActions.ts`
27. `src/renderer/src/hooks/chat/runtime/chatExecutionIpcEffects.ts`
28. `src/renderer/src/hooks/chat/runtime/chatExecutionRewindEffects.ts`
29. `src/renderer/src/hooks/chat/runtime/chatWorkspaceIpcEffects.ts`
30. `src/renderer/src/hooks/chat/runtime/chatPersistenceIpcEffects.ts`
31. `src/renderer/src/hooks/chat/runtime/chatSessionIpcEffects.ts`
32. `src/test/renderer/hooks/chatStreamingEventModel.test.ts`
33. `src/test/renderer/hooks/chatStreamingPendingState.test.ts`
34. `src/renderer/src/features/chat/ChatConversationSurface.tsx`
35. `src/renderer/src/features/chat/ChatBrowserWindowSurface.tsx`
36. `src/renderer/src/features/chat/ChatSessionPaneSurface.tsx`
37. `src/renderer/src/features/chat/useChatPageComposerSurface.ts`
38. `src/renderer/src/features/chat/readme.md`
39. `src/renderer/src/features/workbench/useWorkbenchChatActionBridge.ts`
40. `src/renderer/src/components/chat/conversation/MessageBubble.tsx`
41. `src/renderer/src/components/chat/conversation/AssistantMessageBubble.tsx`
42. `src/renderer/src/components/chat/conversation/AssistantMessageSegments.tsx`
43. `src/renderer/src/components/chat/conversation/AssistantMessageFooter.tsx`
44. `src/renderer/src/components/chat/conversation/UserMessageBubble.tsx`
45. `src/renderer/src/components/chat/conversation/MessageContentBlock.tsx`
46. `src/renderer/src/components/chat/conversation/MessageMarkdownBlocks.tsx`
47. `src/renderer/src/components/chat/conversation/MessageToolActivity.tsx`
48. `src/renderer/src/components/chat/conversation/MessageBubbleActions.tsx`
49. `src/renderer/src/hooks/chat/useChatMessageActionViewModel.ts`
50. `src/renderer/src/hooks/chat/useChatMessageMemoryActionViewModel.ts`
51. `src/renderer/src/hooks/chat/useSystemToolInstallSuggestionViewModel.ts`
52. `src/renderer/src/hooks/chat/useMessageFileChangeSummaryViewModel.ts`
53. `src/renderer/src/components/chat/conversation/MessageFileChangeSummary.tsx`
54. `src/renderer/src/features/componentLibrary/componentLibraryChatExamples.tsx`
55. `src/renderer/src/features/workbench/WorkbenchPage.tsx`
56. `src/renderer/src/styles/WorkbenchPage.module.css`

## 新窗口可直接发送的接续提示

```text
请先阅读 docs/harness/current-handoff.md，并按里面的接续说明继续。
不要回滚现有未提交改动。
当前主线是前后端并行瘦身与架构升级；后端第一步优先考虑 SystemService / SystemIpcAdapter 的 IPC 边界收口，前端继续沿组件库、settings shell、chat runtime、feature state 和视觉域 token 收口推进。
开始前先运行 git status --short、bun run check:architecture，确认当前状态。
```
