# Chat Feature Surfaces

`features/chat/**` owns page-adjacent chat composition. It is the stable place for
surfaces that are too specific for `components/business/**`, but too large or too
stateful to live in `pages/ChatPage.tsx`.

## Public Surface

- `ChatBrowserStageSurface`: composes `ChatWindow`, browser stage, browser header
  toolbar, linked chat side pane and linked chat popout.
- `ChatSessionPaneSurface`: composes the composer with the conversation surface.
- `ChatConversationSurface`: switches between landing state, lazy conversation pane
  and loading skeleton.
- `ChatDebugPaneSurface`: renders the developer-only context diagnostics and
  active-context governance surface; `useChatDebugPaneModel` owns the IPC wiring.
- `BrowserElementPickerButton`: exposes the browser element picker affordance
  through the feature barrel so `ChatPage` does not deep-import chat chrome.
- `useChatPageComposerSurface`: owns the ChatPage composer control contract,
  queued draft submission, preflight send path and workbench action bridge wiring.
- `ChatManualSmokeTestConfig`: debug-only manual smoke prompt registry consumed by
  the composer test menu.

## Manual Smoke Prompts

`src/renderer/src/features/chat/models/chatManualTestPrompts.ts` is the registry
for manual model-in-the-loop smoke checks. The Settings debug switch controls
whether these prompts appear in the chat composer `+ -> Tests` menu.

When a model change needs a real chat run to verify tool selection, permission
cards, stream behavior or other effects that static tests do not exercise, add
or update one entry in `ChatManualSmokeTestConfig`.

- Keep `prompt` minimal and deterministic; prefer stable local paths and avoid
  destructive writes.
- Fill `scope`, `useWhen` and `expectedResult` so future models can decide when
  the smoke applies.
- `ChatManualTestPrompts` is derived from the config table and is the only shape
  passed into the UI.
- In the final response, tell the user which menu item to click, for example:
  `打开 debug 开关后，点聊天框 + -> 测试 -> 切换建议卡片。`

## Rules

- `ChatPage` consumes long-lived surfaces through the feature barrel, but must
  not import `components/chat/**` directly. Startup-sensitive hooks such as
  `useChatPageSurface` keep the canonical path required by `check:architecture`
  to avoid barrel chunk cycles.
- `components/chat/**` stays focused on rendering local chat primitives and must
  not know page-level browser/window composition or call preload APIs directly.
- Renderer-only side effects for chat message actions, system tool installs and
  file change preview/open/rollback actions belong in `hooks/chat/**` view
  models, not in render-only conversation components.
- Component-library examples must stay fixture-only: no real sessions, open/reveal
  paths, popout windows, memory writes or install actions.

## Backend Boundary

These surfaces do not define shared DTOs, preload APIs, IPC channels or stream
events. When a backend contract changes, coordinate the hook or adapter boundary before changing
the surface props.
