import assert from 'node:assert/strict'
import { test } from 'node:test'

import { applyOlderMessagesToSession } from '../../../../../src/renderer/src/hooks/chat/runtime/hooks/chatMessagePaging.pure'
import { createSession } from '../../../../../src/renderer/src/hooks/chat/state/session/chatSessionFactories'

void test('paging rejects stale branches and cursors and deduplicates messages', () => {
  const message = (id: string) => ({ id, role: 'user' as const, timestamp: 1, blocks: [] })
  const session = {
    ...createSession(),
    activeBranchId: 'main',
    messages: [message('current')],
    messagePaging: { loadedFromIndex: 40, totalCount: 41 },
  }
  const input = {
    branchId: 'main',
    beforeIndex: 40,
    loadedFromIndex: 20,
    hasMore: true,
    olderMessages: [message('old'), message('old'), message('current')],
  }
  const merged = applyOlderMessagesToSession(session, input)
  assert.deepEqual(
    merged.messages.map((message) => message.id),
    ['old', 'current']
  )
  assert.equal(applyOlderMessagesToSession(merged, input), merged)
  assert.equal(applyOlderMessagesToSession(session, { ...input, branchId: 'other' }), session)
  assert.equal(applyOlderMessagesToSession(session, { ...input, loadedFromIndex: 40 }), session)
  assert.equal(applyOlderMessagesToSession(session, { ...input, loadedFromIndex: -1 }), session)
  assert.equal(
    applyOlderMessagesToSession(session, { ...input, loadedFromIndex: 0, hasMore: false })
      .messagePaging,
    null
  )
})
