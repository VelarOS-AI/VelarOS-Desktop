/**
 * @test-meta
 * title: Worker thread inline transcript placement
 * summary: 渲染层 · 会话流：子 Agent 运行面板不能固定在 transcript 末尾，应由 ChatTranscript 按消息锚点渲染。
 * area: renderer
 */
import '../../../../shared/extensions'

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

const TestDir = dirname(fileURLToPath(import.meta.url))
const RendererDir = resolve(TestDir, '../../../../renderer/src')

function readRendererFile(relativePath: string): string {
  return readFileSync(resolve(RendererDir, relativePath), 'utf8')
}

test('ChatConversationPane renders worker threads through transcript slots', () => {
  const pane = readRendererFile('components/chat/conversation/layout/ChatConversationPane.tsx')
  const transcript = readRendererFile('components/chat/conversation/layout/ChatTranscript.tsx')
  const segments = readRendererFile('components/chat/conversation/bubbles/AssistantMessageSegments.tsx')

  assert.match(pane, /groupWorkerThreadsByTranscriptAnchor/u)
  assert.match(pane, /renderAfterMessage=\{renderWorkerThreadsAfterMessage\}/u)
  assert.match(pane, /renderAfterToolCall=\{renderWorkerThreadsAfterToolCall\}/u)
  assert.match(transcript, /renderAfterMessage/u)
  assert.match(transcript, /renderAfterToolCall/u)
  assert.match(segments, /renderAfterToolCall/u)

  const transcriptIndex = pane.indexOf('<ChatTranscript')
  const legacyPanelIndex = pane.indexOf('{!workerThreads.isEmpty && (')

  assert.ok(transcriptIndex >= 0)
  assert.equal(legacyPanelIndex, -1)
})
