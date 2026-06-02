/**
 * @test-meta
 * title: 删除会话后的活跃会话选择
 * summary: 删除 dev/chat 会话时优先保持同类型活跃会话，避免开发工作台跳回对话页。
 * area: renderer
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import type { ChatSession } from '../../../renderer/src/hooks/chat/runtime/models/chatTypes'
import {
  pickNextActiveSessionIdAfterDelete,
  shouldCreateSessionAfterDelete,
} from '../../../renderer/src/hooks/chat/state/session/chatSessionDeleteActive.pure'

function session(id: string, kind: ChatSession['kind']): Pick<ChatSession, 'id' | 'kind'> {
  return { id, kind }
}

test('pickNextActiveSessionIdAfterDelete keeps active id when deleting another session', () => {
  assert.equal(
    pickNextActiveSessionIdAfterDelete(
      session('dev-2', 'dev'),
      [session('dev-1', 'dev'), session('chat-1', 'chat')],
      'dev-1'
    ),
    'dev-1'
  )
})

test('pickNextActiveSessionIdAfterDelete prefers another dev session', () => {
  assert.equal(
    pickNextActiveSessionIdAfterDelete(
      session('dev-1', 'dev'),
      [session('dev-2', 'dev'), session('chat-1', 'chat')],
      'dev-1'
    ),
    'dev-2'
  )
})

test('pickNextActiveSessionIdAfterDelete returns null when no same-kind session remains', () => {
  assert.equal(
    pickNextActiveSessionIdAfterDelete(session('dev-1', 'dev'), [session('chat-1', 'chat')], 'dev-1'),
    null
  )
})

test('shouldCreateSessionAfterDelete when list empty or missing deleted kind', () => {
  assert.equal(shouldCreateSessionAfterDelete('dev', []), true)
  assert.equal(shouldCreateSessionAfterDelete('dev', [session('chat-1', 'chat')]), true)
  assert.equal(shouldCreateSessionAfterDelete('dev', [session('dev-2', 'dev')]), false)
})
