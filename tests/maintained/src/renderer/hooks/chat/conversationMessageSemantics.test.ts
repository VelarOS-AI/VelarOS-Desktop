import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import type { ChatMessage } from '@velaros-ai/agent/protocol'

import {
  deriveSessionTitle,
  resolveLatestMessageRunScope,
  resolveNewUserMessageConversationKind,
  serializeMessages,
  shouldContinueInterruptedConversation,
} from '../../../../../../src/renderer/src/hooks/chat/state/session/chatSessionMessageState'
import { createRuntimeState } from '../../../../../../src/renderer/src/hooks/chat/state/session/chatSessionFactories'
import {
  projectProductConversationMessageForUi,
  restoreConversationMessageForProduct,
} from '../../../../../../src/renderer/src/runtime/conversation/projectProductConversationForUi'

function message(
  id: string,
  role: ChatMessage['role'],
  text: string,
  options: Partial<ChatMessage> = {}
): ChatMessage {
  return {
    id,
    role,
    blocks: [{ type: 'text', text }],
    timestamp: Number(id.replace(/\D/gu, '')) || 1,
    ...options,
  }
}

void describe('desktop conversation message semantics', () => {
  void test('guidance keeps the active run scope without becoming a new turn', () => {
    const messages = [
      message('message-1', 'user', '原始任务', {
        conversationKind: 'turn-input',
        runId: 'run-1',
        turnId: 'turn-1',
      }),
      message('message-2', 'assistant', '处理中', {
        conversationKind: 'assistant-output',
        runId: 'run-1',
        turnId: 'turn-1',
      }),
    ]

    assert.equal(resolveNewUserMessageConversationKind(true), 'run-guidance')
    assert.equal(resolveNewUserMessageConversationKind(false), 'turn-input')
    assert.equal(resolveNewUserMessageConversationKind(false, true), 'run-guidance')
    assert.deepEqual(resolveLatestMessageRunScope(messages), {
      runId: 'run-1',
      turnId: 'turn-1',
    })
  })

  void test('failed or aborted execution keeps the next user message in the current conversation', () => {
    const runtime = createRuntimeState()
    const interrupted = (status: 'failed' | 'aborted' | 'completed') => ({
      runtime,
      messageRunMarkers: [
        {
          messageId: 'assistant-1',
          status,
          detail: null,
          turnCount: 1,
          turnKind: 'turn' as const,
          timestamp: 2,
        },
      ],
    })

    assert.equal(shouldContinueInterruptedConversation(interrupted('failed')), true)
    assert.equal(shouldContinueInterruptedConversation(interrupted('aborted')), true)
    assert.equal(shouldContinueInterruptedConversation(interrupted('completed')), false)
  })

  void test('serialized guidance preserves its conversation kind across IPC', () => {
    const guidance = message('message-1', 'user', '继续当前任务', {
      conversationKind: 'run-guidance',
      guidanceStatus: 'sent',
      runId: 'run-2',
      turnId: 'turn-1',
    })

    assert.equal(serializeMessages([guidance])[0]?.conversationKind, 'run-guidance')
  })

  void test('internal user-role messages do not own the session title', () => {
    const guidance = message('message-1', 'user', '停止继续搜索', {
      conversationKind: 'run-guidance',
      guidanceStatus: 'sent',
    })
    const reply = message('message-2', 'user', '确认', {
      conversationKind: 'interaction-reply',
    })
    const turnInput = message('message-3', 'user', '审查启动链路', {
      conversationKind: 'turn-input',
    })

    assert.equal(deriveSessionTitle([guidance, reply, turnInput]), '审查启动链路')
  })

  void test('conversation kind survives the product-to-UI projection boundary', () => {
    const guidance = message('message-1', 'user', '基于现有证据结束任务', {
      conversationKind: 'run-guidance',
      guidanceStatus: 'sent',
      runId: 'run-1',
      turnId: 'turn-1',
    })

    const projected = projectProductConversationMessageForUi(guidance)
    const restored = restoreConversationMessageForProduct(projected)

    assert.equal(projected.conversationKind, 'run-guidance')
    assert.equal(restored.conversationKind, 'run-guidance')
    assert.equal(restored.runId, 'run-1')
    assert.equal(restored.turnId, 'turn-1')
  })
})
