import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { StoredChatSession } from '@/hooks/chat/runtime/models/chatTypes'
import { createSession } from '@/hooks/chat/state/session/chatSessionFactories'
import {
  restoreSessionFromDisk,
  serializeSessionForDiskSnapshot,
} from '@/hooks/chat/state/session/chatSessionPersistence'

import { createChatSessionDiskEntry } from '../../../../fixtures/chatSessionSnapshot'

const PersonId = 'e9212aa1-3122-4413-b75e-3cc7ca6adaad'

void test('a fully loaded new session declares a full snapshot before and after adding messages', () => {
  const session = createSession({ personId: PersonId })
  assert.equal(session.messagePaging, null)
  assert.equal(serializeSessionForDiskSnapshot(session).timeline.messagePaging, null)
  session.messages = [{ id: 'message', role: 'assistant', timestamp: 1, blocks: [] }]
  const timeline = serializeSessionForDiskSnapshot(session).timeline
  assert.equal(timeline.messagePaging, null)
  assert.equal(timeline.messages.length, 1)
})

void test('person identity survives a round trip and missing or invalid identity is rejected without rewriting input', () => {
  const entry = createChatSessionDiskEntry(
    serializeSessionForDiskSnapshot(createSession({ personId: PersonId }))
  )
  const stored = JSON.parse(entry.data) as StoredChatSession
  assert.equal(restoreSessionFromDisk(stored, entry.payloads).personId, PersonId)
  for (const personId of [undefined, '', 'not-a-person-id']) {
    const invalid: unknown = { ...stored, personId }
    const before = JSON.stringify(invalid)
    assert.throws(
      () => restoreSessionFromDisk(invalid as StoredChatSession, entry.payloads),
      /person identity/u
    )
    assert.equal(JSON.stringify(invalid), before)
  }
  assert.throws(
    () =>
      serializeSessionForDiskSnapshot({
        ...createSession(),
        personId: undefined,
      } as unknown as Parameters<typeof serializeSessionForDiskSnapshot>[0]),
    /person identity/u
  )
})

void test('base conversations preserve explicit ownership without resource metadata', () => {
  const entry = createChatSessionDiskEntry(serializeSessionForDiskSnapshot(createSession()))
  const restored = restoreSessionFromDisk(
    JSON.parse(entry.data) as StoredChatSession,
    entry.payloads
  )
  assert.equal(restored.personId, null)
  assert.equal(restored.folderId, null)
  assert.equal(Object.hasOwn(restored, 'space'), false)
  assert.equal(Object.hasOwn(restored, 'rootPath'), false)
})
