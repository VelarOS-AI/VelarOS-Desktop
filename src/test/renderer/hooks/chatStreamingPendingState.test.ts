/**
 * @test-meta
 * title: 聊天流式挂起状态
 * summary: 渲染层 · 钩子钩子：聊天流式挂起状态的状态流转、副作用与生命周期。
 * area: renderer
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

import {
  createPendingStreamSessionState,
  STREAM_TEXT_TAIL_SEED_LENGTH,
  STREAM_TYPING_INTERVAL_MS,
} from '../../../renderer/src/hooks/chat/runtime/models/chatStreamingPendingState'

const TestDir = dirname(fileURLToPath(import.meta.url))
const TypingFlushSourcePath = resolve(
  TestDir,
  '../../../renderer/src/hooks/chat/runtime/hooks/useChatStreaming/useChatStreamingTypingFlush.ts'
)

test('streaming pending state creates a clean text flush buffer', () => {
  const state = createPendingStreamSessionState()

  assert.equal(state.pendingTextDelta, '')
  assert.equal(state.pendingMarkdownBlock, null)
  assert.equal(state.emittedTextTail, '')
  assert.equal(state.pendingDonePayload, null)
  assert.equal(state.pendingStreamEnd, false)
  assert.equal(state.textFlushFrame, null)
})

test('streaming pending state preserves the provided emitted text tail', () => {
  const state = createPendingStreamSessionState('previous assistant tail')

  assert.equal(state.emittedTextTail, 'previous assistant tail')
})

test('streaming pending state exposes stable buffering constants', () => {
  assert.equal(STREAM_TYPING_INTERVAL_MS, 10)
  assert.equal(STREAM_TEXT_TAIL_SEED_LENGTH, 512)
})

test('immediate text flush releases pending text so terminal state is not delayed', () => {
  const source = readFileSync(TypingFlushSourcePath, 'utf8')

  assert.match(source, /forceRelease:\s*true/u)
  assert.doesNotMatch(
    source,
    /if\s*\(pending\.pendingTextDelta\s*\|\|\s*pending\.pendingMarkdownBlock\)\s*\{[\s\S]*scheduleTextFlushFrame/u
  )
})
