/**
 * @test-meta
 * title: 聊天发送乐观渲染
 * summary: 渲染层 · 聊天：验证普通发送在等待工作区准备和检查点捕获前先把用户消息渲染到会话。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

import type { ChatMessage } from '@velaros/core/types'

import { applyOptimisticUserMessageToSession } from '../../../renderer/src/hooks/chat/state/session/chatExecutionActions'
import {
  createFreshSession,
  makeTextBlock,
} from '../../../renderer/src/hooks/chat/state/session/chatSessionState'

const TestDir = dirname(fileURLToPath(import.meta.url))
const SendMessagePath = resolve(
  TestDir,
  '../../../renderer/src/hooks/chat/runtime/hooks/useChatExecutionActions/useChatExecutionSendMessage.ts'
)

function readSendMessageSource(): string {
  return readFileSync(SendMessagePath, 'utf8')
}

function createVisibleUserMessage(): ChatMessage {
  return {
    id: 'user-1',
    role: 'user',
    runId: 'run-1',
    turnId: 'run-1',
    blocks: [makeTextBlock('先显示这条消息')],
    timestamp: 10,
  }
}

test('applyOptimisticUserMessageToSession appends the user message without starting the run', () => {
  const session = createFreshSession({ id: 'session-1', createdAt: 1 })
  const userMessage = createVisibleUserMessage()

  const updated = applyOptimisticUserMessageToSession(session, userMessage)
  const updatedAgain = applyOptimisticUserMessageToSession(updated, userMessage)

  assert.equal(updated.messages.length, 1)
  assert.equal(updated.messages[0]?.id, userMessage.id)
  assert.equal(updated.title, '先显示这条消息')
  assert.equal(updated.isStreaming, false)
  assert.equal(updated.runtime.status, 'idle')
  assert.equal(updatedAgain.messages.length, 1)
})

test('normal chat send renders the user message before workspace preparation awaits', () => {
  const source = readSendMessageSource()
  const normalSendStart = source.indexOf('const userMessage = createUserMessage(')
  assert.notEqual(normalSendStart, -1)

  const optimisticAppendIndex = source.indexOf(
    'applyOptimisticUserMessageToSession',
    normalSendStart
  )
  const workspacePrepareIndex = source.indexOf(
    'await prepareWorkspaceForOutboundMessage',
    normalSendStart
  )
  const checkpointCaptureIndex = source.indexOf('captureWorkspaceCheckpoint', normalSendStart)

  assert.notEqual(optimisticAppendIndex, -1)
  assert.notEqual(workspacePrepareIndex, -1)
  assert.notEqual(checkpointCaptureIndex, -1)
  assert.ok(
    optimisticAppendIndex < workspacePrepareIndex,
    'the visible user message should be appended before workspace preparation starts'
  )
  assert.ok(
    optimisticAppendIndex < checkpointCaptureIndex,
    'the visible user message should be appended before checkpoint capture starts'
  )
})
