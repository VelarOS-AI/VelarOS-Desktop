# Chat Runtime

`hooks/chat/runtime/**` owns renderer-side chat execution state. It coordinates
sessions, stream recovery, execution actions and persistence, but it does not
define shared DTOs, preload channels or main-process behavior.

## Main Hooks

- `useChat.tsx`: provides the chat context, active session selection, queue
  wiring, runtime model fallback sync and workspace hydration orchestration.
- `useChatStreaming.ts`: coordinates stream state, sequence acceptance,
  background-session event cache, display-queue scheduling, text flush scheduling
  and local abort state.
- `useChatExecutionActions.ts`: coordinates send, awaiting-input replies,
  confirmation resolution, clearing and rewind.
- `useChatSessionActions.ts`: coordinates session selection, mutation and delete
  flow.
- `useChatPersistence.ts`: coordinates renderer hot-state persistence and
  debounced workspace payload persistence.

## Effect Boundaries

- `*IpcEffects.ts` files are the only place for direct preload calls inside this
  runtime slice.
- `ChatStreamEventApplicator.ts` applies stream events to session reducers.
- `chatExecutionRewindEffects.ts` owns rewind cleanup side effects.
- `useChatStreamSnapshotRecovery.ts` owns stream snapshot recovery.

## Pure Models

- `chatRuntimeLifecycle.ts` owns active/stale run status helpers.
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

- Keep main hooks as orchestration layers. Do not add direct preload IPC calls
  to `useChat.tsx`, `useChatStreaming.ts`, `useChatExecutionActions.ts`,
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

- `src/test/renderer/hooks/chatRuntimeLifecycle.test.ts`
- `src/test/renderer/hooks/chatStreamPacer.test.ts`
- `src/test/renderer/features/streamPaceBudget.test.ts`
- `src/test/renderer/hooks/ChatStreamEventApplicator.test.ts`
- `src/test/renderer/hooks/chatStreamingEventModel.test.ts`
- `src/test/renderer/hooks/chatStreamingPendingState.test.ts`
- `src/test/shared/chatStream.test.ts`
