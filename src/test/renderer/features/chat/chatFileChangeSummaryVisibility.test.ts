/**
 * @test-meta
 * title: Chat file change summary visibility
 * summary: 渲染层 · 会话流：消息级文件变更摘要只在项目工作区显示，系统/浏览器工作区不显示。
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

test('message file change summary is scoped to project workspace conversations', () => {
  const pane = readRendererFile('components/chat/conversation/layout/ChatConversationPane.tsx')
  const transcript = readRendererFile('components/chat/conversation/layout/ChatTranscript.tsx')
  const bubble = readRendererFile('components/chat/conversation/bubbles/MessageBubble.tsx')
  const assistant = readRendererFile(
    'components/chat/conversation/bubbles/AssistantMessageBubble.tsx'
  )

  assert.match(pane, /canShowFileChangeSummary=\{space === WorkspaceSpaceKind\.Project\}/u)
  assert.match(transcript, /canShowFileChangeSummary/u)
  assert.match(bubble, /canShowFileChangeSummary/u)
  assert.match(assistant, /canShowFileChangeSummary && showGeneratedArtifacts/u)
})

test('assistant generated cards and footer wait for completed execution', () => {
  const assistant = readRendererFile(
    'components/chat/conversation/bubbles/AssistantMessageBubble.tsx'
  )

  assert.match(assistant, /shouldShowAssistantGeneratedArtifacts/u)
  assert.match(
    assistant,
    /const showGeneratedArtifacts = shouldShowAssistantGeneratedArtifacts\(\{\s*isStreaming,\s*runMarker,\s*\}\)/u
  )
  assert.match(assistant, /\{hasActionItems && showGeneratedArtifacts && \(/u)
  assert.match(assistant, /\{canShowFileChangeSummary && showGeneratedArtifacts && \(/u)
  assert.match(assistant, /\{showGeneratedArtifacts && \(/u)
  assert.doesNotMatch(assistant, /\{hasActionItems && \(/u)
  assert.doesNotMatch(assistant, /\{!isStreaming && !isPausedRunMarker\(runMarker\) && \(/u)
})
