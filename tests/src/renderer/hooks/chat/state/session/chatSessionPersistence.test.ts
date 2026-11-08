import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { StoredChatSession } from '@/hooks/chat/runtime/models/chatTypes'
import { createSession } from '@/hooks/chat/state/session/chatSessionFactories'
import {
  restoreSessionFromDisk,
  serializeSessionForDiskSnapshot,
} from '@/hooks/chat/state/session/chatSessionPersistence'

import { createChatSessionDiskEntry } from '../../../../fixtures/chatSessionSnapshot'

void test('a fully loaded new session declares a full snapshot before and after adding messages', () => {
  const session = createSession()
  assert.equal(session.messagePaging, null)
  assert.equal(serializeSessionForDiskSnapshot(session).timeline.messagePaging, null)
  session.messages = [{ id: 'message', role: 'assistant', timestamp: 1, blocks: [] }]
  const timeline = serializeSessionForDiskSnapshot(session).timeline
  assert.equal(timeline.messagePaging, null)
  assert.equal(timeline.messages.length, 1)
})

void test('current workspace identities survive a session disk round trip', () => {
  for (const space of ['system', 'project', 'browser']) {
    const entry = createChatSessionDiskEntry(
      serializeSessionForDiskSnapshot(createSession({ space }))
    )
    assert.equal(
      restoreSessionFromDisk(JSON.parse(entry.data) as StoredChatSession, entry.payloads).space,
      space
    )
  }
})

void test('retired, missing and unknown workspace identities are rejected without rewriting the input', () => {
  const entry = createChatSessionDiskEntry(serializeSessionForDiskSnapshot(createSession()))
  for (const space of ['engine', 'unknown-workspace', null, undefined]) {
    const stored = { ...(JSON.parse(entry.data) as StoredChatSession), space } as StoredChatSession
    const before = JSON.stringify(stored)
    assert.throws(() => restoreSessionFromDisk(stored, entry.payloads), /capability scope/u)
    assert.equal(JSON.stringify(stored), before)
  }
})
