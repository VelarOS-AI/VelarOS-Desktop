import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'

import ts from 'typescript'

import { getVisibleMessageBlocks } from '@velaros-ai/ui/conversation'
import type { ChatMessage } from '@velaros-ai/ui/conversation/contracts'

const message: ChatMessage = {
  id: 'assistant-with-thinking',
  role: 'assistant',
  timestamp: 1,
  blocks: [
    { type: 'thinking', text: 'private reasoning' },
    { type: 'text', text: 'final answer' },
  ],
}

void describe('chat thinking visibility', () => {
  void test('hides thinking blocks without removing them from the stored message', () => {
    const visibleBlocks = getVisibleMessageBlocks(message, true, {
      showThinkingProcess: false,
    })

    assert.deepEqual(visibleBlocks, [{ type: 'text', text: 'final answer' }])
    assert.equal(message.blocks[0]?.type, 'thinking')
  })

  void test('shows the same stored thinking blocks again when enabled', () => {
    const visibleBlocks = getVisibleMessageBlocks(message, true, {
      showThinkingProcess: true,
    })

    assert.deepEqual(visibleBlocks, message.blocks)
  })
})

void test('the common workbench owns thinking visibility for the chat and resource modules', () => {
  const page = readFileSync(
    new URL(
      '../../../../../src/renderer/src/features/workbench/ExecutionWorkbench.tsx',
      import.meta.url
    ),
    'utf8'
  )
  const source = ts.createSourceFile(
    'ExecutionWorkbench.tsx',
    page,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX
  )
  const providers: ts.JsxElement[] = []
  const visit = (node: ts.Node): void => {
    if (
      ts.isJsxElement(node) &&
      node.openingElement.tagName.getText(source) === 'ChatThinkingVisibilityProvider'
    )
      providers.push(node)
    ts.forEachChild(node, visit)
  }
  visit(source)
  assert.equal(providers.length, 1)
  const provider = providers[0]!
  assert.match(
    provider.openingElement.getText(source),
    /composer\.control\.input\.thinkingVisibility\?\.value/
  )
  assert.match(provider.getText(source), /ChatDebugSplitSurface/)
  assert.match(page, /LazyChatBrowserStageEntryPoint/)
  const pane = readFileSync(
    new URL(
      '../../../../../src/renderer/src/features/chat/surfaces/ChatSessionPaneSurface.tsx',
      import.meta.url
    ),
    'utf8'
  )
  assert.doesNotMatch(pane, /ChatThinkingVisibilityProvider/)
})
