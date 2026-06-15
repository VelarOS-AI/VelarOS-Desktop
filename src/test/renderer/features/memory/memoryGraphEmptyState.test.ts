/**
 * @test-meta
 * title: memory graph empty state
 * summary: Renderer memory graph keeps a dedicated empty state page and green idle chat sparkle.
 * area: renderer
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import { test } from 'bun:test'

const GraphSource = readFileSync('src/renderer/src/features/memory/graph/MemoryGraph.tsx', 'utf8')
const GraphStylesSource = readFileSync(
  'src/renderer/src/styles/features/memory/MemoryGraph.module.css',
  'utf8'
)
const ChatStylesSource = readFileSync(
  'src/renderer/src/styles/features/memory/MemoryGraphChat.module.css',
  'utf8'
)

function readCssRuleBody(source: string, selector: string): string {
  const escapedSelector = selector.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
  const match = source.match(new RegExp(`${escapedSelector}\\s*\\{(?<body>[^}]*)\\}`, 'u'))

  assert.ok(match?.groups?.body, `Missing CSS rule for ${selector}`)
  return match.groups.body
}

test('memory graph renders empty copy through a dedicated centered state layer', () => {
  assert.match(GraphSource, /renderGraphState/u)
  assert.match(GraphSource, /styles\.emptyState/u)
  assert.match(GraphSource, /t\('memoryPage\.graphEmpty'\),\s*'empty'/u)
  assert.match(GraphSource, /t\('memoryPage\.graphInsufficient'\),\s*'empty'/u)

  const stateLayerRule = readCssRuleBody(GraphStylesSource, '.stateLayer')
  const emptyStateRule = readCssRuleBody(GraphStylesSource, '.emptyState')

  assert.match(stateLayerRule, /absolute/u)
  assert.match(stateLayerRule, /inset-0/u)
  assert.match(stateLayerRule, /pointer-events:\s*none/u)
  assert.match(emptyStateRule, /text-muted-foreground/u)
})

test('memory graph idle chat sparkle uses the green memory graph accent', () => {
  const idleMarkRule = readCssRuleBody(ChatStylesSource, '.chatIdleMarkIcon')

  assert.match(idleMarkRule, /--memory-chat-idle-mark/u)
  assert.match(idleMarkRule, /#3f9c8b/iu)
  assert.doesNotMatch(idleMarkRule, /var\(--memory-accent\)/u)
})
