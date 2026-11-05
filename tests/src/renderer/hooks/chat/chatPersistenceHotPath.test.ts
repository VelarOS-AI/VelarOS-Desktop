import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { createSession } from '../../../../../src/renderer/src/hooks/chat/state/session/chatSessionFactories'
import {
  buildImmediateChatSessionPersistenceFingerprint,
  createImmediateChatSessionPersistenceFingerprint,
  planImmediateChatSessionPersistence,
} from '../../../../../src/renderer/src/hooks/chat/state/session/chatSessionPersistencePolicy.pure'

test('cached fingerprints preserve structure, runtime, deletion and recreation decisions', () => {
  const fingerprint = createImmediateChatSessionPersistenceFingerprint()
  const original = createSession({ id: 'cache', folderId: 'folder' })
  let previous = planImmediateChatSessionPersistence(
    [original],
    {},
    { baselineOnly: true, fingerprint }
  ).fingerprints
  const variants = [
    { ...original, title: 'renamed' },
    { ...original, selectedModel: 'new-model' },
    { ...original, isStreaming: true },
    { ...original, runtime: { ...original.runtime, lastError: 'failed' } },
    { ...original, messagePaging: { loadedFromIndex: 1, totalCount: 2 } },
  ]
  for (const session of variants) {
    assert.equal(fingerprint(session), buildImmediateChatSessionPersistenceFingerprint(session))
    const plan = planImmediateChatSessionPersistence([session], previous, { fingerprint })
    assert.deepEqual(plan.sessions, [session])
    previous = plan.fingerprints
  }
  previous = planImmediateChatSessionPersistence([], previous, { fingerprint }).fingerprints
  assert.deepEqual(previous, {})
  assert.deepEqual(
    planImmediateChatSessionPersistence([original], previous, { fingerprint }).sessions,
    [original]
  )
})

test('streaming clones reuse turn context scan but new history references invalidate it', () => {
  const fingerprint = createImmediateChatSessionPersistenceFingerprint()
  let visits = 0
  const original = createSession({ id: 'turn-cache', folderId: 'folder' })
  original.turnContexts = [
    {
      id: 'turn',
      get requestSnapshot() {
        visits++
        return undefined
      },
    },
  ] as typeof original.turnContexts
  fingerprint(original)
  for (let i = 0; i < 100; i++) fingerprint({ ...original, title: `title-${i}` })
  assert.equal(visits, 1)
  const changed = { ...original, turnContexts: [...original.turnContexts] }
  fingerprint(changed)
  assert.equal(visits, 2)
})

test('persistence hot path avoids repeated immutable-session work', () => {
  let visits = 0
  const sessions = Array.from({ length: 200 }, (_, index) => {
    const session = createSession({ id: `hot-${index}`, folderId: 'hot-folder' })
    session.turnContexts = Array.from({ length: 100 }, (_, turn) => ({
      id: `turn-${turn}`,
      get requestSnapshot() {
        visits++
        return undefined
      },
    })) as typeof session.turnContexts
    return session
  })
  const fingerprint = createImmediateChatSessionPersistenceFingerprint()
  let fingerprints = planImmediateChatSessionPersistence(
    sessions,
    {},
    { baselineOnly: true, fingerprint }
  ).fingerprints
  visits = 0
  const start = performance.now()
  for (let i = 0; i < 100; i++) {
    const plan = planImmediateChatSessionPersistence(sessions, fingerprints, { fingerprint })
    assert.equal(plan.sessions.length, 0)
    fingerprints = plan.fingerprints
  }
  console.info(
    JSON.stringify({
      sessions: 200,
      turnsPerSession: 100,
      updates: 100,
      visits,
      durationMs: performance.now() - start,
    })
  )
  assert.equal(visits, 0)
})
