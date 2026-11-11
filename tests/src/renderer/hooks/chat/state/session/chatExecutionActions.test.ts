import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { ChatMessage } from '@/hooks/chat/runtime/models/chatTypes'
import { applyOptimisticUserMessageToSession } from '@/hooks/chat/state/session/chatExecutionActions'
import { createSession } from '@/hooks/chat/state/session/chatSessionFactories'
import { serializeSessionForDiskSnapshot } from '@/hooks/chat/state/session/chatSessionPersistence'

import { restoreChatSessionSnapshot } from '../../../../fixtures/chatSessionSnapshot'

function input(id: string, text: string): ChatMessage {
  return {
    id,
    role: 'user',
    conversationKind: 'turn-input',
    timestamp: 1,
    blocks: [{ type: 'text', text }],
  }
}

void test('the first user input names the conversation and later messages or restored tail windows do not rename it', () => {
  const first = applyOptimisticUserMessageToSession(
    createSession(),
    input('first', '整理本周产品反馈')
  )
  const second = applyOptimisticUserMessageToSession(first, input('second', '继续处理下一批'))
  assert.equal(second.title, '整理本周产品反馈')
  assert.equal(second.folderId, null)
  const restored = restoreChatSessionSnapshot(
    serializeSessionForDiskSnapshot({
      ...second,
      messages: [input('tail', '尾部输入')],
      messagePaging: { loadedFromIndex: 10, totalCount: 11 },
    })
  )
  assert.equal(restored.title, '整理本周产品反馈')
  assert.equal(
    applyOptimisticUserMessageToSession(restored, input('next', '新的输入')).title,
    restored.title
  )
})

void test('a user supplied name remains authoritative before the first message', () => {
  const session = { ...createSession(), title: '用户自定名称', titleManuallyEdited: true }
  assert.equal(
    applyOptimisticUserMessageToSession(session, input('first', '整理反馈')).title,
    session.title
  )
})
