# Session-Bound Webview Persistence Design

## Goal

Bind embedded browser login state to the active chat session. When a user logs into a site inside a chat session, closes the webview, quits the app, and later reopens that same chat session, the webview should restore the same browser storage and login state.

## Current Context

VelarOS uses Electron `<webview>` for the browser-linked chat surface. The main window enables `webviewTag`, and `BrowserWorkspaceStage` currently renders one webview without a `partition` attribute. Without an explicit partition, all embedded browser pages use Electron's default session, which makes login state global rather than chat-session-scoped.

The renderer already carries the active chat `sessionId` through the browser surface stack:

- `ChatPage`
- `useChatPageWorkspaceBrowserSlice`
- `useChatBrowserWorkspaceSurface`
- `useBrowserPageStage`

The stage component that renders `<webview>` does not yet receive or apply that identity.

## Chosen Approach

Use one persistent Electron session partition per chat session:

```text
persist:velaros-chat-session-<normalized-session-id>
```

This gives each chat session its own durable browser profile. The partition is stable across app restarts because it uses Electron's `persist:` prefix. It is isolated from other chat sessions because the normalized chat session id is part of the partition name.

## User-Facing Behavior

- Logging into a website in chat session A persists for chat session A.
- Closing the browser layout or quitting the desktop app does not clear session A's browser cookies, localStorage, IndexedDB, or cache storage.
- Reopening session A restores the same browser storage.
- Opening session B uses a separate browser profile and does not inherit session A's website login state.
- All websites opened inside one chat session share that session's browser profile, matching a normal browser profile experience for cross-site login and OAuth flows.

## Implementation Shape

Add a small renderer-side helper that derives a safe partition string from a chat session id. The helper should keep the output deterministic and limited to conservative characters.

Thread the derived partition to `BrowserWorkspaceStage` and set it as the webview's `partition` attribute during render. The attribute must be present before Electron attaches the webview, because Electron session partition cannot be changed after attachment.

The existing browser attach, navigation history, and detach IPC flow remains unchanged. This feature relies on Electron's built-in persisted session storage rather than copying cookies or storage values manually.

## Components

- `BrowserWorkspaceStage`
  - Accepts a `webviewPartition` prop.
  - Renders `<webview partition={webviewPartition} ... />`.

- Browser surface hooks
  - Derive the partition from the active chat `sessionId`.
  - Pass it through the existing browser surface model to the stage.

- Partition helper
  - Converts `sessionId` to `persist:velaros-chat-session-<safe-id>`.
  - Handles unexpected characters by replacing them with a safe separator.
  - Provides a fallback suffix if normalization removes all characters.

## Error Handling

If the active session id is malformed or unexpectedly empty, the helper still returns a deterministic persistent partition with a safe fallback suffix. The webview should not fall back to Electron's default session, because that would leak login state across chat sessions.

## Testing

Add focused tests for the partition helper:

- Same session id returns the same partition.
- Different session ids return different partitions.
- The partition starts with `persist:`.
- Unsafe characters are normalized.
- Empty or invalid input still produces a persistent non-default partition.

If a lightweight component test is already practical in the existing test setup, verify that `BrowserWorkspaceStage` renders the `partition` attribute. Otherwise, keep the component change simple and rely on helper tests plus TypeScript/build checks.

## Non-Goals

- Do not add a UI for clearing a session's browser profile in this change.
- Do not migrate any existing default-session cookies into per-session partitions.
- Do not create per-site browser profiles.
- Do not manually serialize cookies, localStorage, or IndexedDB into chat session files.
- Do not change current browser navigation history persistence.
