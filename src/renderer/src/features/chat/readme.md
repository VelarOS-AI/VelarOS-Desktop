# Chat Feature Surfaces

`features/chat/**` owns page-adjacent chat composition. It is the stable place for
surfaces that are too specific for `components/business/**`, but too large or too
stateful to live in `pages/ChatPage.tsx`.

## Public Surface

- `ChatBrowserWindowSurface`: composes `ChatWindow`, browser stage, browser header
  portal, linked chat side pane and linked chat popout.
- `ChatSessionPaneSurface`: composes the composer with the conversation surface.
- `ChatConversationSurface`: switches between landing state, lazy conversation pane
  and loading skeleton.
- `useChatPageComposerSurface`: owns the ChatPage composer control contract,
  queued draft submission, preflight send path and workbench action bridge wiring.

## Rules

- `ChatPage` may consume `features/chat/**` surfaces and chat hooks, but must not
  import `components/chat/**` directly.
- `components/chat/**` stays focused on rendering local chat primitives and must
  not know page-level browser/window composition or call preload APIs directly.
- Renderer-only side effects for chat message actions, system tool installs and
  file change preview/open/rollback actions belong in `hooks/chat/**` view
  models, not in render-only conversation components.
- Component-library examples must stay fixture-only: no real sessions, open/reveal
  paths, popout windows, memory writes or install actions.

## Backend Boundary

These surfaces do not define shared DTOs, preload APIs, IPC channels or stream
events. When a backend contract changes, keep compatibility in a hook or adapter
before changing the surface props.
