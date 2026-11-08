import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { StoredChatSession } from '@/hooks/chat/runtime/models/chatTypes'
import { createSession } from '@/hooks/chat/state/session/chatSessionFactories'
import {
  restoreSessionFromDisk,
  serializeSessionForDisk,
} from '@/hooks/chat/state/session/chatSessionPersistence'

void test('current workspace identities survive a session disk round trip', () => {
  for (const space of ['system', 'project', 'browser']) {
    const data = serializeSessionForDisk(createSession({ space }))
    assert.equal(restoreSessionFromDisk(JSON.parse(data) as StoredChatSession).space, space)
  }
})

void test('retired, missing and unknown workspace identities are rejected without rewriting the input', () => {
  const data = serializeSessionForDisk(createSession())
  for (const space of ['engine', 'unknown-workspace', null, undefined]) {
    const stored = { ...(JSON.parse(data) as StoredChatSession), space } as StoredChatSession
    const before = JSON.stringify(stored)
    assert.throws(() => restoreSessionFromDisk(stored), /capability scope/u)
    assert.equal(JSON.stringify(stored), before)
  }
})
