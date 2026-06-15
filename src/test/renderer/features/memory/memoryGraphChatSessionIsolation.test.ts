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

test('memory graph chat is isolated from normal chat sessions', () => {
  assert.match(GraphChatSource, /ensureSessionKind\('memory'\)/u)
  assert.doesNotMatch(GraphChatSource, /ensureSessionKind\('chat'\)/u)
  assert.doesNotMatch(GraphChatSource, /currentSession\.kind !== 'chat'/u)
  assert.match(GraphChatSource, /const sessionReady = currentSession\.kind === 'memory'/u)
  assert.match(GraphChatSource, /const visibleMessages = sessionReady \? messages : \[\]/u)
  assert.match(GraphChatSource, /messages: visibleMessages/u)
  assert.match(GraphChatSource, /sessionReady,/u)
})
