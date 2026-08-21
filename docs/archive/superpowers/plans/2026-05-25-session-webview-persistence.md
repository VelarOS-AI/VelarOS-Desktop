# Session Webview Persistence Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Bind each chat session to its own persistent Electron webview partition so website login state survives app restarts and stays isolated per chat session.

**Architecture:** Add a pure renderer utility that derives a stable `persist:` partition from the chat `sessionId`. Thread that partition through the existing chat browser surface model to `BrowserWorkspaceStage`, where it is rendered as the webview `partition` attribute before Electron attaches the guest contents.

**Tech Stack:** Electron `<webview>`, React 19, TypeScript, Bun test.

---

## File Structure

- Create `src/renderer/src/utils/browser/browserSessionPartition.utils.ts`
  - Owns the deterministic session-id-to-webview-partition transformation.
- Create `src/test/renderer/utils/browserSessionPartition.utils.test.ts`
  - Covers stable, isolated, persistent, and sanitized partition behavior.
- Modify `src/renderer/src/hooks/chat/browser/useChatBrowserWorkspaceSurface/types.ts`
  - Adds `webviewPartition` to `ChatBrowserWorkspaceSurfaceModel`.
- Modify `src/renderer/src/hooks/chat/browser/useChatBrowserWorkspaceSurface/index.ts`
  - Derives `webviewPartition` from `sessionId`.
- Modify `src/renderer/src/features/chat/surfaces/ChatBrowserWindowSurface.tsx`
  - Passes `browserSurface.webviewPartition` to `BrowserWorkspaceStage`.
- Modify `src/renderer/src/components/chat/browser/workspace/BrowserWorkspaceStage.tsx`
  - Accepts and renders the webview `partition` prop.

---

### Task 1: Partition Helper TDD

**Files:**
- Create: `src/test/renderer/utils/browserSessionPartition.utils.test.ts`
- Create: `src/renderer/src/utils/browser/browserSessionPartition.utils.ts`

- [ ] **Step 1: Write the failing test**

Create `src/test/renderer/utils/browserSessionPartition.utils.test.ts`:

```ts
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { createChatSessionWebviewPartition } from '../../../renderer/src/utils/browser/browserSessionPartition.utils'

test('chat session webview partition is stable and persistent', () => {
  assert.equal(
    createChatSessionWebviewPartition('session-abc-123'),
    'persist:velaros-chat-session-session-abc-123'
  )
  assert.equal(
    createChatSessionWebviewPartition('session-abc-123'),
    createChatSessionWebviewPartition('session-abc-123')
  )
})

test('chat session webview partition isolates different sessions', () => {
  assert.notEqual(
    createChatSessionWebviewPartition('session-one'),
    createChatSessionWebviewPartition('session-two')
  )
})

test('chat session webview partition normalizes unsafe characters', () => {
  assert.equal(
    createChatSessionWebviewPartition('Session A/中文?x=1'),
    'persist:velaros-chat-session-Session-A-x-1'
  )
})

test('chat session webview partition never falls back to default session', () => {
  assert.equal(createChatSessionWebviewPartition('   '), 'persist:velaros-chat-session-session')
})
```

- [ ] **Step 2: Run the test to verify RED**

Run:

```bash
bun test src/test/renderer/utils/browserSessionPartition.utils.test.ts
```

Expected: FAIL because `browserSessionPartition.utils` does not exist yet.

- [ ] **Step 3: Implement the helper**

Create `src/renderer/src/utils/browser/browserSessionPartition.utils.ts`:

```ts
const ChatSessionWebviewPartitionPrefix = 'persist:velaros-chat-session-'
const FallbackChatSessionPartitionSuffix = 'session'

export function createChatSessionWebviewPartition(sessionId: string): string {
  const normalizedSessionId = sessionId
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')

  return `${ChatSessionWebviewPartitionPrefix}${
    normalizedSessionId || FallbackChatSessionPartitionSuffix
  }`
}
```

- [ ] **Step 4: Run the test to verify GREEN**

Run:

```bash
bun test src/test/renderer/utils/browserSessionPartition.utils.test.ts
```

Expected: PASS.

---

### Task 2: Wire Partition Into Webview

**Files:**
- Modify: `src/renderer/src/hooks/chat/browser/useChatBrowserWorkspaceSurface/types.ts`
- Modify: `src/renderer/src/hooks/chat/browser/useChatBrowserWorkspaceSurface/index.ts`
- Modify: `src/renderer/src/features/chat/surfaces/ChatBrowserWindowSurface.tsx`
- Modify: `src/renderer/src/components/chat/browser/workspace/BrowserWorkspaceStage.tsx`

- [ ] **Step 1: Add `webviewPartition` to the browser surface model**

In `src/renderer/src/hooks/chat/browser/useChatBrowserWorkspaceSurface/types.ts`, add this property to `ChatBrowserWorkspaceSurfaceModel`:

```ts
webviewPartition: string
```

- [ ] **Step 2: Derive the partition in the browser surface hook**

In `src/renderer/src/hooks/chat/browser/useChatBrowserWorkspaceSurface/index.ts`, import the helper:

```ts
import { createChatSessionWebviewPartition } from '@utils/browser/browserSessionPartition.utils'
```

Add near the top of `useChatBrowserWorkspaceSurface`:

```ts
const webviewPartition = useMemo(
  () => createChatSessionWebviewPartition(sessionId),
  [sessionId]
)
```

Add `webviewPartition` to the returned model.

- [ ] **Step 3: Pass the partition to `BrowserWorkspaceStage`**

In `src/renderer/src/features/chat/surfaces/ChatBrowserWindowSurface.tsx`, add this prop to the `BrowserWorkspaceStage` call:

```tsx
webviewPartition={browserSurface.webviewPartition}
```

- [ ] **Step 4: Render the partition before webview attachment**

In `src/renderer/src/components/chat/browser/workspace/BrowserWorkspaceStage.tsx`, add a required prop:

```ts
webviewPartition: string
```

Destructure it from props and render:

```tsx
<webview
  key={webviewPartition}
  ref={attachWebviewRef}
  partition={webviewPartition}
  src="about:blank"
  className={styles.webview}
  data-loading={showLoading ? 'true' : undefined}
  aria-busy={showLoading}
/>
```

- [ ] **Step 5: Run typecheck**

Run:

```bash
bun run typecheck
```

Expected: PASS.

---

### Task 3: Focused Verification

**Files:**
- Verify only.

- [ ] **Step 1: Run focused test**

Run:

```bash
bun test src/test/renderer/utils/browserSessionPartition.utils.test.ts
```

Expected: PASS.

- [ ] **Step 2: Run full project test suite**

Run:

```bash
bun test
```

Expected: PASS.

- [ ] **Step 3: Inspect final diff**

Run:

```bash
git diff --stat
git diff -- src/renderer/src/utils/browser/browserSessionPartition.utils.ts src/test/renderer/utils/browserSessionPartition.utils.test.ts src/renderer/src/hooks/chat/browser/useChatBrowserWorkspaceSurface/types.ts src/renderer/src/hooks/chat/browser/useChatBrowserWorkspaceSurface/index.ts src/renderer/src/features/chat/surfaces/ChatBrowserWindowSurface.tsx src/renderer/src/components/chat/browser/workspace/BrowserWorkspaceStage.tsx
```

Expected: Diff only contains the partition helper, tests, and prop threading described above.
