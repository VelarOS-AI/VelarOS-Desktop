import assert from 'node:assert/strict'

import { test } from 'bun:test'

import type { ChatSession } from '../../../renderer/src/hooks/chat'
import {
  createAssistantTextMessage,
  createSession,
} from '../../../renderer/src/hooks/chat/state/session/chatSessionFactories'
import { applyStreamStateToSession } from '../../../renderer/src/hooks/chat/state/stream/chatStreamRuntimeState'

import '../../../shared/extensions'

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

test('awaiting user input pauses the active stream', () => {
  const result = applyStreamStateToSession(createRunningSession('session-await-input'), {
    kind: 'awaiting-input',
    executionId: 'exec-input',
    question: '需要补充什么信息？',
  })

  assert.equal(result.shouldStopStreaming, true)
  assert.equal(result.session.isStreaming, false)
  assert.equal(result.session.runtime.status, 'awaiting-input')
  assert.equal(result.session.runtime.awaitingInputExecutionId, 'exec-input')
  assert.equal(result.session.runtime.awaitingInputQuestion, '需要补充什么信息？')
  assert.equal(result.session.trace.at(-1)?.kind, 'awaiting-input')
})

test('awaiting confirmation pauses the active stream', () => {
  const result = applyStreamStateToSession(createRunningSession('session-await-confirmation'), {
    kind: 'awaiting-confirmation',
    executionId: 'exec-confirmation',
    confirmationMessage: '确认继续执行吗？',
  })

  assert.equal(result.shouldStopStreaming, true)
  assert.equal(result.session.isStreaming, false)
  assert.equal(result.session.runtime.status, 'awaiting-confirmation')
  assert.equal(result.session.runtime.awaitingConfirmationExecutionId, 'exec-confirmation')
  assert.equal(result.session.runtime.awaitingConfirmationMessage, '确认继续执行吗？')
  assert.equal(result.session.trace.at(-1)?.kind, 'awaiting-confirmation')
})
