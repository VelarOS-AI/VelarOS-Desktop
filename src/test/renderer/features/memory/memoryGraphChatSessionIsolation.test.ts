/**
 * @test-meta
 * title: memory graph chat session isolation
 * summary: Renderer memory graph chat must use its own session kind instead of the normal chat page session.
 * area: renderer
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import { test } from 'bun:test'

const GraphChatSource = readFileSync(
  'src/renderer/src/features/memory/graph/useMemoryGraphChat.ts',
  'utf8'
)
const GraphChatPanelSource = readFileSync(
  'src/renderer/src/features/memory/graph/MemoryGraphChatPanel.tsx',
  'utf8'
)

function readTextareaTag(): string {
  const match = GraphChatPanelSource.match(/<textarea[\s\S]*?\/>/u)

  assert.ok(match, 'Missing memory graph composer textarea')
  return match[0]
}

test('memory graph chat is isolated from normal chat sessions', () => {
  assert.match(GraphChatSource, /ensureSessionKind\('memory'\)/u)
  assert.doesNotMatch(GraphChatSource, /ensureSessionKind\('chat'\)/u)
  assert.doesNotMatch(GraphChatSource, /currentSession\.kind !== 'chat'/u)
  assert.match(GraphChatSource, /const sessionReady = currentSession\.kind === 'memory'/u)
  assert.match(GraphChatSource, /const visibleMessages = sessionReady \? messages : \[\]/u)
  assert.match(GraphChatSource, /messages: visibleMessages/u)
  assert.match(GraphChatSource, /sessionReady,/u)
})

test('memory graph composer remains clickable while the memory session is becoming ready', () => {
  const textareaTag = readTextareaTag()

  assert.match(GraphChatPanelSource, /handleComposerSurfaceMouseDown/u)
  assert.match(
    GraphChatPanelSource,
    /className=\{`mg-panel mg-chat-input-surface \$\{styles\.chatInputSurface\}`\}[\s\S]*?onMouseDown=\{handleComposerSurfaceMouseDown\}/u
  )
  assert.doesNotMatch(GraphChatPanelSource, /disabled=\{!sessionReady \|\| !!initError\}/u)
  assert.doesNotMatch(textareaTag, /disabled=/u)
  assert.match(GraphChatPanelSource, /disabled=\{!sessionReady \|\| \(!isStreaming && note\.trim\(\)\.isEmpty\)\}/u)
})
