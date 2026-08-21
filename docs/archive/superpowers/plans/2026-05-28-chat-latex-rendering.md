# Chat LaTeX Rendering Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Render inline and block LaTeX inside chat message Markdown.

**Architecture:** Keep the existing chat Markdown component intact and add a chat-only plugin config module. `MessageMarkdownBlocks.tsx` uses that module for normal and streaming Markdown, while the renderer global stylesheet imports KaTeX CSS.

**Tech Stack:** React, ReactMarkdown, remark-gfm, remark-math, rehype-katex, KaTeX, Bun test.

---

### Task 1: Chat Markdown Plugin Config

**Files:**
- Create: `src/renderer/src/components/chat/conversation/markdown/messageMarkdownPlugins.ts`
- Modify: `src/renderer/src/components/chat/conversation/markdown/MessageMarkdownBlocks.tsx`
- Modify: `src/renderer/src/index.css`
- Modify: `package.json`
- Modify: `bun.lock`
- Test: `src/test/renderer/utils/messageMarkdownPlugins.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
import assert from 'node:assert/strict'

import { test } from 'bun:test'
import rehypeKatex from 'rehype-katex'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'

import {
  MESSAGE_REHYPE_PLUGINS,
  MESSAGE_REMARK_PLUGINS,
} from '../../../renderer/src/components/chat/conversation/markdown/messageMarkdownPlugins'

test('chat markdown plugins include GFM, math, and KaTeX rendering', () => {
  assert.deepEqual(MESSAGE_REMARK_PLUGINS, [remarkGfm, remarkMath])
  assert.deepEqual(MESSAGE_REHYPE_PLUGINS, [rehypeKatex])
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `bun test src/test/renderer/utils/messageMarkdownPlugins.test.ts`

Expected: FAIL because the plugin module or math dependencies are missing.

- [ ] **Step 3: Add dependencies**

Run: `bun add katex rehype-katex remark-math`

Expected: `package.json` and `bun.lock` include the new dependencies.

- [ ] **Step 4: Write minimal implementation**

```ts
import rehypeKatex from 'rehype-katex'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'

export const MESSAGE_REMARK_PLUGINS = [remarkGfm, remarkMath]
export const MESSAGE_REHYPE_PLUGINS = [rehypeKatex]
```

Update the two `ReactMarkdown` usages in `MessageMarkdownBlocks.tsx` to pass `remarkPlugins={MESSAGE_REMARK_PLUGINS}` and `rehypePlugins={MESSAGE_REHYPE_PLUGINS}`.

Update `src/renderer/src/index.css`:

```css
@import 'katex/dist/katex.min.css';
```

Add chat-scoped KaTeX color and display spacing styles to the existing message bubble stylesheet.

- [ ] **Step 5: Run test to verify it passes**

Run: `bun test src/test/renderer/utils/messageMarkdownPlugins.test.ts`

Expected: PASS.

- [ ] **Step 6: Run typecheck**

Run: `bun run typecheck:web`

Expected: exit 0.
