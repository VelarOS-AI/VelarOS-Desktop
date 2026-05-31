/**
 * @test-meta
 * title: 聊天流式等待状态
 * summary: 渲染层 · 钩子钩子：聊天流式等待状态的状态流转、副作用与生命周期。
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

test('awaiting confirmation with a user action card keeps the card in the transcript', () => {
  const result = applyStreamStateToSession(createRunningSession('session-await-card'), {
    kind: 'awaiting-confirmation',
    executionId: 'exec-card',
    confirmationMessage: '开启 Browser Use',
    userActionCards: [
      {
        id: 'card-browser',
        title: '开启 Browser Use',
        description: '当前任务需要浏览器插件。',
        tone: 'warning',
        icon: 'plugin',
        blocking: true,
        actions: [
          {
            kind: 'enable_prompt_features',
            label: '开启插件',
            icon: 'plugin',
            promptFeatures: ['browser'],
          },
        ],
        createdAt: 1,
      },
      {
        id: 'card-policy',
        title: '确认风险',
        description: '确认继续执行。',
        tone: 'info',
        icon: 'info',
        blocking: true,
        actions: [
          {
            kind: 'acknowledge',
            label: '确认',
            icon: 'confirm',
          },
        ],
        createdAt: 1,
      },
    ],
  })

  const cardBlocks = result.session.messages.flatMap((message) =>
    message.blocks.filter((block) => block.type === 'user-action-card')
  )

  assert.equal(result.session.runtime.awaitingConfirmationUserActionCards[0]?.id, 'card-browser')
  assert.equal(result.session.runtime.awaitingConfirmationUserActionCards[1]?.id, 'card-policy')
  assert.equal(result.session.messages.length, 1)
  assert.equal(cardBlocks.length, 2)
  assert.equal(result.session.messageRunMarkers[0]?.messageId, result.session.messages[0]?.id)
  assert.equal(result.session.messageRunMarkers[0]?.status, 'awaiting-confirmation')
})
