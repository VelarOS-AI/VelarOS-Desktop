/**
 * @test-meta
 * title: 聊天引导消息状态
 * summary: 渲染层 · 聊天：验证运行中引导消息接受后只显示一次并进入已发送状态。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { applyGuidanceAcceptedToSession } from '../../../renderer/src/hooks/chat/state/session/chatExecutionActions'
import {
  createAssistantTextMessage,
  createFreshSession,
  makeTextBlock,
} from '../../../renderer/src/hooks/chat/state/session/chatSessionState'
import type { ChatMessage } from '../../../shared/types'

function createPendingGuidanceMessage(id: string): ChatMessage {
  return {
    id,
    role: 'user',
    runId: 'run-1',
    turnId: 'run-1',
    blocks: [makeTextBlock('继续')],
    guidanceStatus: 'pending',
    timestamp: 10,
  }
}

test('applyGuidanceAcceptedToSession appends accepted guidance once as sent', () => {
  const assistant = createAssistantTextMessage('before guidance', 'default', {
    runId: 'run-1',
    turnId: 'run-1',
  })
  const session = {
    ...createFreshSession({ id: 'session-1' }),
    messages: [assistant],
  }
  const guidance = createPendingGuidanceMessage('guidance-1')

  const accepted = applyGuidanceAcceptedToSession(session, guidance)
  const acceptedAgain = applyGuidanceAcceptedToSession(accepted, guidance)

  assert.equal(accepted.messages.length, 2)
  assert.equal(accepted.messages[1]?.id, 'guidance-1')
  assert.equal(accepted.messages[1]?.guidanceStatus, 'sent')
  assert.equal(acceptedAgain.messages.length, 2)
  assert.equal(acceptedAgain.messages[1]?.guidanceStatus, 'sent')
})
