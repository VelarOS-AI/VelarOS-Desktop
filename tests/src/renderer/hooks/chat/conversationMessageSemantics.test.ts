import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import type { ChatMessage } from '@velaros/ipc/protocol'

import { AppError } from '@velaros-ai/velaros/core/error'

import {
  deriveSessionTitle,
  expandSessionTitle,
  formatChatErrorMessage,
  resolveLatestMessageRunScope,
  resolveNewUserMessageConversationKind,
  serializeUserMessage,
} from '../../../../../src/renderer/src/hooks/chat/state/session/chatSessionMessageState'
import { projectProductConversationMessageForUi } from '../../../../../src/renderer/src/runtime/conversation/projectProductConversationForUi'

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

void test('a provider heartbeat frame reports an interruption instead of a schema dump', () => {
  const error = AppError.from(
    new Error(
      'Type validation failed: Value: {"type":"ping"}. Error message: [{"code":"invalid_union","errors":[{"expected":"array","path":["choices"]}]}]'
    )
  )

  const text = formatChatErrorMessage(error, 'zh-CN')
  assert.equal(text.includes('invalid_union'), false)
  assert.match(text, /连接/u)
})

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

  void test('serialized guidance preserves submitted identity and content', () => {
    const guidance = message('message-1', 'user', '继续当前任务', {
      conversationKind: 'run-guidance',
      guidanceStatus: 'sent',
      runId: 'run-2',
      turnId: 'turn-1',
    })

    const serialized = serializeUserMessage(guidance)
    assert.equal(serialized.messageId, guidance.id)
    assert.equal(serialized.runId, 'run-2')
    assert.equal(serialized.turnId, 'turn-1')
    assert.deepEqual(serialized.textBlocks, ['继续当前任务'])
  })

  void test('marquee restores only an exact preview of the first submitted turn', () => {
    const text = '第一轮会话标题跨过原来的长度限制，需要在滚动时看到最后的验收结果'
    const first = message('message-1', 'user', text, { conversationKind: 'turn-input' })
    const title = deriveSessionTitle([first])
    assert.equal(title, text.slice(0, 28) + '…')
    assert.equal(expandSessionTitle(title, [first]), text)
    assert.equal(expandSessionTitle('自定义…', [first]), '自定义…')
    assert.equal(expandSessionTitle(title, [{ ...first, blocks: [] }, first]), title)
    const attachment = {
      ...first,
      blocks: [],
      attachments: [
        {
          id: 'pdf',
          name: text + '.pdf',
          kind: 'file' as const,
          mediaType: 'application/pdf',
          size: 128,
        },
      ],
    }
    assert.equal(expandSessionTitle(deriveSessionTitle([attachment]), [attachment]), text + '.pdf')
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

    assert.equal(projected.conversationKind, 'run-guidance')
    assert.equal(projected.runId, 'run-1')
    assert.equal(projected.turnId, 'turn-1')
  })
})
