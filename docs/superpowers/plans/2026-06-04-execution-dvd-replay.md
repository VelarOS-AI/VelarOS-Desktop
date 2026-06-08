# Execution DVD Replay Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build developer-workbench-only DVD recording and replay for canonical chat stream delta/event flows.

**Architecture:** Main records canonical stream entries beside `ChatStreamBridge` into session-local DVD files, plus user interaction decisions from execution input/confirmation IPC. Renderer loads a DVD into isolated replay state and plays it through a read-only chat surface with pause/resume controls.

**Tech Stack:** TypeScript, Electron IPC, existing `ChatStreamEvent` protocol, existing chat renderer components, Bun test.

---

### Task 1: DVD Types And Recorder

**Files:**

- Create: `packages/core/src/chat-stream/ChatExecutionDvd.ts`
- Modify: `packages/core/src/chat-stream/index.ts`
- Test: `src/test/shared/chatExecutionDvd.test.ts`

- [x] Write failing tests for schema validation, append ordering, interaction entries, and trigger-message capture.
- [x] Implement `ChatExecutionDvdRecording`, validator helpers, and an in-memory recorder.
- [x] Export the model from `@velaros/core/chat-stream` and `@velaros/core/chat-stream`.
- [x] Run `bun test src/test/shared/chatExecutionDvd.test.ts`.

### Task 2: Main Storage And Bridge Recording

**Files:**

- Create: `src/main/storage/chat/ExecutionDvdStore.ts`
- Modify: `src/main/chat/StreamBridge.ts`
- Modify: `src/main/chat/ExecutionCoordinator.ts`
- Modify: `src/main/chat/Ipc.ts`
- Test: `src/test/main/chat/ExecutionDvdStore.test.ts`
- Test: `src/test/main/chat/ExecutionCoordinatorDvd.test.ts`

- [x] Write failing tests for writing/reading/listing DVD files under the session workspace.
- [x] Write focused coordinator test proving the latest user serialized message is used as the DVD trigger.
- [x] Write store test proving confirmation and input decisions append interaction entries.
- [x] Add a `triggerMessageId` to `ChatStreamBridgeOptions` and pass it from `ChatExecutionCoordinator.run`.
- [x] Add IPC handlers to list and load DVD recordings without starting execution.
- [x] Run the focused main tests.

### Task 3: Renderer Replay State

**Files:**

- Create: `src/renderer/src/hooks/chat/replay/chatExecutionDvdReplayState.ts`
- Create: `src/renderer/src/hooks/chat/replay/useChatExecutionDvdReplay.ts`
- Test: `src/test/renderer/hooks/chatExecutionDvdReplayState.test.ts`

- [x] Write failing tests for isolated playback, delta application, interaction auto-application, and completion.
- [x] Implement the pure replay reducer and hook timer wrapper.
- [x] Keep replay state separate from normal `ChatSession`.
- [x] Run the focused renderer hook test.

### Task 4: Developer Workbench UI

**Files:**

- Modify: `src/renderer/src/components/chat/conversation/layout/ChatTranscript.tsx`
- Modify: `src/renderer/src/components/chat/conversation/bubbles/MessageBubble.tsx`
- Modify: `src/renderer/src/components/chat/conversation/bubbles/UserMessageBubble.tsx`
- Modify: `src/renderer/src/features/devWorkbench/DevWorkbenchPagePresentation.tsx`
- Modify: `src/renderer/src/features/devWorkbench/hooks/useDevWorkbenchPageModel.tsx`
- Test: `src/test/renderer/hooks/chatExecutionDvdReplayState.test.ts`

- [x] Add optional DVD action props through transcript and bubbles.
- [x] Show the DVD play button only from developer workbench page model.
- [x] During active replay, replace the developer workbench lower-right closed-loop button with an identical pause/resume control and restore send/stop after replay exits.
- [x] Add a playback-only exit button in the chat lower-right control area.
- [x] Add import/export controls for `.velaros-dvd.json`.
- [x] Render replay messages through existing chat transcript components in read-only mode.
- [x] Run focused replay and chat view model tests.

### Task 5: Verification

**Files:**

- Modify docs if implementation details differ from the design.

- [x] Run focused DVD tests.
- [x] Run relevant renderer chat tests.
- [x] Run `bun run scripts:run typecheck:node`.
- [x] Run `bun run scripts:run typecheck:web`.
- [x] Run local ESLint on touched TypeScript/TSX files.
- [x] Run `git diff --check`.
