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

void test('current workspace identities survive a session disk round trip', () => {
  for (const space of ['system', 'project', 'browser']) {
    const entry = createChatSessionDiskEntry(
      serializeSessionForDiskSnapshot(createSession({ space, personId: PersonId }))
    )
    assert.equal(
      restoreSessionFromDisk(JSON.parse(entry.data) as StoredChatSession, entry.payloads).space,
      space
    )
  }
})

void test('retired, missing and unknown workspace identities are rejected without rewriting the input', () => {
  const entry = createChatSessionDiskEntry(
    serializeSessionForDiskSnapshot(createSession({ personId: PersonId }))
  )
  for (const space of ['engine', 'unknown-workspace', null, undefined]) {
    const stored = { ...(JSON.parse(entry.data) as StoredChatSession), space } as StoredChatSession
    const before = JSON.stringify(stored)
    assert.throws(() => restoreSessionFromDisk(stored, entry.payloads), /capability scope/u)
    assert.equal(JSON.stringify(stored), before)
  }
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

void test('ordinary workspaces preserve explicit null ownership and resources across cold restoration', () => {
  for (const space of ['system', 'project', 'browser']) {
    const session = createSession({
      personId: null,
      space,
      projectRef: space === 'project' ? '/work/project' : null,
      browserSiteUrl: space === 'browser' ? 'https://example.com/' : null,
    })
    const entry = createChatSessionDiskEntry(serializeSessionForDiskSnapshot(session))
    const restored = restoreSessionFromDisk(
      JSON.parse(entry.data) as StoredChatSession,
      entry.payloads
    )
    assert.equal(restored.personId, null)
    assert.equal(restored.space, space)
    assert.equal(restored.rootPath, session.rootPath)
    assert.equal(restored.browserSiteUrl, session.browserSiteUrl)
    assert.equal(restored.resourceView, session.resourceView)
  }
})

void test('resource view persists independently of execution space and rejects missing or invalid values', () => {
  const session = createSession({
    personId: PersonId,
    space: 'project',
    projectRef: '/work/project',
    resourceView: 'browser',
    browserSiteUrl: 'https://preview.example/',
  })
  const entry = createChatSessionDiskEntry(serializeSessionForDiskSnapshot(session))
  const stored = JSON.parse(entry.data) as StoredChatSession
  const restored = restoreSessionFromDisk(stored, entry.payloads)
  assert.equal(restored.resourceView, 'browser')
  assert.equal(restored.space, 'project')
  assert.equal(restored.rootPath, '/work/project')
  assert.equal(restored.browserSiteUrl, 'https://preview.example/')
  for (const resourceView of [undefined, null, 'system', 'unknown']) {
    const invalid = { ...stored, resourceView } as StoredChatSession
    const before = JSON.stringify(invalid)
    assert.throws(() => restoreSessionFromDisk(invalid, entry.payloads), /resource view/u)
    assert.equal(JSON.stringify(invalid), before)
    assert.throws(
      () => serializeSessionForDiskSnapshot({ ...session, resourceView } as typeof session),
      /resource view/u
    )
  }
})
