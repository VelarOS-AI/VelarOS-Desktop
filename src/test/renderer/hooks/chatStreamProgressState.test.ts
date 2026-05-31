/**
 * @test-meta
 * title: 聊天流式进度状态
 * summary: 渲染层 · 钩子钩子：聊天流式进度状态的状态流转、副作用与生命周期。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import type { ChatSession } from '../../../renderer/src/hooks/chat'
import {
  createAssistantTextMessage,
  createSession,
} from '../../../renderer/src/hooks/chat/state/session/chatSessionFactories'
import { applyStreamStateToSession } from '../../../renderer/src/hooks/chat/state/stream/chatStreamRuntimeState'

function createRunningSession(id: string): ChatSession {
  const session = createSession(id, 1)

  return {
    ...session,
    messages: [createAssistantTextMessage('Working...')],
    isStreaming: true,
    runtime: {
      ...session.runtime,
      status: 'running',
      teamPhase: 'executing',
      activeTurn: 1,
    },
  }
}

function readFirstText(session: ChatSession, messageIndex: number): Nullable<string> {
  const block = session.messages[messageIndex]?.blocks[0]
  return block?.type === 'text' ? block.text : null
}

test('user initiated abort stops the run without appending a feedback message', () => {
  const result = applyStreamStateToSession(createRunningSession('session-user-abort'), {
    kind: 'aborted',
    message: '用户停止了运行。',
  })

  assert.equal(result.shouldStopStreaming, true)
  assert.equal(result.session.isStreaming, false)
  assert.equal(result.session.runtime.status, 'aborted')
  assert.equal(result.session.runtime.lastError, '用户停止了运行。')
  assert.equal(result.session.messages.length, 1)
  assert.equal(readFirstText(result.session, 0), 'Working...')
  assert.equal(result.session.trace.at(-1)?.kind, 'aborted')
  assert.equal(result.session.messageRunMarkers.length, 1)
  assert.equal(result.session.messageRunMarkers[0]?.status, 'aborted')
  assert.equal(result.session.messageRunMarkers[0]?.detail, '用户停止了运行。')
})

test('non-user abort stops the run without appending a feedback message', () => {
  const result = applyStreamStateToSession(createRunningSession('session-runtime-abort'), {
    kind: 'aborted',
    message: '浏览器窗口已关闭。',
  })

  assert.equal(result.shouldStopStreaming, true)
  assert.equal(result.session.isStreaming, false)
  assert.equal(result.session.runtime.status, 'aborted')
  assert.equal(result.session.messages.length, 1)
  assert.equal(readFirstText(result.session, 0), 'Working...')
  assert.equal(result.session.trace.at(-1)?.kind, 'aborted')
  assert.equal(result.session.messageRunMarkers.length, 1)
  assert.equal(result.session.messageRunMarkers[0]?.status, 'aborted')
})

test('late done event does not turn an aborted run marker into completed', () => {
  const runningSession = createRunningSession('session-late-done')
  const assistantMessage = runningSession.messages[0]

  assert.ok(assistantMessage)

  const result = applyStreamStateToSession(
    {
      ...runningSession,
      messageRunMarkers: [
        {
          messageId: assistantMessage.id,
          status: 'aborted',
          detail: '用户中止了当前运行',
          turnCount: 1,
          turnKind: 'turn',
          timestamp: 1,
        },
      ],
    },
    {
      kind: 'done',
      message: 'done',
    }
  )

  assert.equal(result.session.messageRunMarkers.length, 1)
  assert.equal(result.session.messageRunMarkers[0]?.status, 'aborted')
})
