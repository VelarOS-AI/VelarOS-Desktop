# Chat Runtime

`hooks/chat/runtime/**` owns renderer-side chat execution state. It coordinates
sessions, stream recovery, execution actions and persistence, but it does not
define shared DTOs, preload channels or main-process behavior.

## State Store（唯一状态持有者）

- `models/chatStore.ts`：zustand vanilla store，持有 `ChatState`（folders/sessions/
  activeFolderId）、会话版本、磁盘水合标记、排队投递与占位会话。模块级、跨 HMR 保留。
  副作用与流式路径直接调 `getChatState()` / `updateChatSession()` / `setChatState()`，
  不再经 Provider 透传 `stateRef`；React 组件经 `useChatStore(selector)` 订阅。
  占位会话不变式（folders 为空 ⇔ placeholder 存在）由 store 内部维护。

## Main Hooks

- `useChat/index.tsx`：瘦 Provider —— 装配动作集合（单一 `ChatRuntimeActionsContext`）
  并挂接副作用；对外门面 `useChat()` / `useChatSessionList()`（后者经值比较 selector
  订阅低频列表切片，流式 delta 不触发侧边栏重渲染）。
- `useChat/useChatContextCompaction.ts`：上下文压缩控制器（执行主流程 + 两个看门 effect）。
- `useChat/useChatGatewayBridges.ts`：velar-hooks send_task 与 dev gateway 会话桥接。
- `useChat/useChatThinkingTranslation.ts`：思考过程翻译动作。
- `useChat/useChatMemoryBridge.ts`：记忆保存卡片 + 自动记忆后台任务。
- `useChatStreaming.ts`: coordinates stream state, sequence acceptance,
  background-session event cache, display-queue scheduling, text flush scheduling
  and local abort state.
- `useChatExecutionActions.ts`: coordinates send, awaiting-input replies,
  confirmation resolution, clearing and rewind.
- `useChatSessionActions.ts`: coordinates session selection, mutation and delete
  flow.
- `useChatPersistence.ts`：会话持久化控制器 —— renderer 侧唯一写盘路径（store 订阅驱动：
  结构变化即时写、流结束写、unmount/beforeunload 兜底；局部更新经
  `persistChatSessionToDiskNow` 显式写）。`saveSessionToDisk` 只允许在该模块出现。

## Effect Boundaries

- `*IpcEffects.ts` files are the only place for direct preload calls inside this
  runtime slice.
- `ChatStreamEventApplicator.ts` applies stream events to session reducers.
- `chatExecutionRewindEffects.ts` owns rewind cleanup side effects.
- `useChatStreamSnapshotRecovery.ts` owns stream snapshot recovery.

## Pure Models

- `chatRuntimeLifecycle.ts` owns active/stale run status helpers。其中
  `resolveChatInteractionState(isStreaming, status)` 是 isStreaming 与 runtime.status 的
  **唯一合并读法**（等待交互优先于流式标记）：消费方读 `interactionState` 或
  `isChatSessionBusy` / `isChatInteractionRunActive` / `isChatInteractionAwaiting`，
  禁止再自行组合两个原始信号（`useChat()` 已直接返回 `interactionState`）。
- `chatStreamingEventModel.ts` owns prompt feature extraction and snapshot recovery
  decisions (delegates terminal predicates to `ChatStreamProtocol`).
- `chatStreamPacer.ts` owns the single-clock streaming pace: one rAF chain per
  session drains pending text (by char budget) and structural events (by event
  budget) in sequence order, finishing each block before the next; backlog scales
  the per-tick budget and over the hard cap force-drains (bounded lag); terminal/
  user-blocking events force a final text flush before applying. Budget math lives
  in `streamPaceBudget.ts`.
- `chatStreamingPendingState.ts` owns stream typing-buffer constants and pending
  state factory.
- `chatStreamingStore.ts` owns the HMR-safe mutable stream store and per-session
  `ChatStreamConsumer` instances; `isChatStreamActive()` is the IPC stream SSOT.
- `chatTypes.ts` owns renderer-local chat runtime types.

## Rules

- 状态只放 `models/chatStore.ts`；不要在 Provider 里新增 `useState` 持有会话级状态，
  也不要新开 Context 传状态（Context 只传动作）。
- 会话写盘只走 `useChatPersistence.ts`（含 `persistChatSessionToDiskNow`）；其它模块
  不得直接 import `chatSessionDiskIO` 的 `saveSessionToDisk*`。
- Keep main hooks as orchestration layers. Do not add direct preload IPC calls
  to `useChat/index.tsx`, `useChatStreaming.ts`, `useChatExecutionActions.ts`,
  `useChatSessionActions.ts` or `useChatPersistence.ts`.
- Keep stream reducer bridge logic in `ChatStreamEventApplicator.ts`; main hooks
  decide when to flush/cache/recover, not how each event mutates a session.
- Route active live stream events and text deltas through the stream pacer unless
  they are cached/replayed events or background-session log entries.
- Keep pure runtime decisions in `*Model.ts` files and cover them with small
  renderer tests before relying on them from orchestration hooks.
- If a backend/preload contract changes, adapt it in the matching `*IpcEffects.ts`
  file before changing hook call sites.

## Test Anchors

- `src/test/renderer/hooks/chatStore.test.ts`
- `src/test/renderer/hooks/chatRuntimeLifecycle.test.ts`
- `src/test/renderer/hooks/chatStreamPacer.test.ts`
- `src/test/renderer/features/streamPaceBudget.test.ts`
- `src/test/renderer/hooks/ChatStreamEventApplicator.test.ts`
- `src/test/renderer/hooks/chatStreamingEventModel.test.ts`
- `src/test/renderer/hooks/chatStreamingPendingState.test.ts`
- `src/test/shared/chatStream.test.ts`
