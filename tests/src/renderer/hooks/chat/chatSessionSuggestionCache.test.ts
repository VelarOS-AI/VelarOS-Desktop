import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import type { StoredChatSession } from '../../../../../src/renderer/src/hooks/chat/runtime/models/chatTypes'
import { createSession } from '../../../../../src/renderer/src/hooks/chat/state/session/chatSessionFactories'
import {
  restoreSessionFromDisk,
  serializeSessionForDiskSnapshot,
} from '../../../../../src/renderer/src/hooks/chat/state/session/chatSessionPersistence'
import { buildImmediateChatSessionPersistenceFingerprint } from '../../../../../src/renderer/src/hooks/chat/state/session/chatSessionPersistencePolicy.pure'
import {
  buildNextStepSuggestionCacheKey,
  createNextStepSuggestionCache,
  normalizeStoredNextStepSuggestionCache,
  resolveNextStepSuggestionCache,
} from '../../../../../src/renderer/src/hooks/chat/state/session/chatSessionSuggestionCache.pure'
import { createChatSessionDiskEntry } from '../../fixtures/chatSessionSnapshot'

const Suggestions = [
  {
    id: 'next-turn:1',
    title: '继续优化',
    prompt: '把粒子颜色改成蓝紫渐变',
    reason: '延续当前结果',
    confidence: 0.9,
  },
]

function buildKey(finishedAt = 100): string {
  return buildNextStepSuggestionCacheKey({
    personId: null,
    sessionId: 'session-1',
    finishedAt,
    locale: 'zh-CN',
    selectedProvider: null,
    selectedModel: 'model-a',
    modelConfigKey: 'provider-a:model-a',
  })
}

void describe('chat session next-step suggestion cache', () => {
  void test('reuses the persisted suggestions only for the exact completed turn', () => {
    const cache = createNextStepSuggestionCache(buildKey(), Suggestions, 200)

    assert.deepEqual(resolveNextStepSuggestionCache(cache, buildKey()), Suggestions)
    assert.equal(resolveNextStepSuggestionCache(cache, buildKey(101)), null)
  })

  void test('keeps an empty successful result cacheable', () => {
    const cache = createNextStepSuggestionCache(buildKey(), [], 200)

    assert.deepEqual(resolveNextStepSuggestionCache(cache, buildKey()), [])
    assert.deepEqual(normalizeStoredNextStepSuggestionCache(cache), cache)
  })

  void test('rejects corrupt persisted entries so they do not suppress regeneration', () => {
    assert.equal(
      normalizeStoredNextStepSuggestionCache({
        cacheKey: buildKey(),
        suggestions: [{ ...Suggestions[0], prompt: '' }],
        generatedAt: 200,
      }),
      null
    )
  })

  void test('survives the session manifest serialization and restore boundary', () => {
    const cache = createNextStepSuggestionCache(buildKey(), Suggestions, 200)
    const session = { ...createSession({ id: 'session-1' }), nextStepSuggestionCache: cache }
    const entry = createChatSessionDiskEntry(serializeSessionForDiskSnapshot(session))
    const stored = JSON.parse(entry.data) as StoredChatSession

    assert.deepEqual(restoreSessionFromDisk(stored, entry.payloads).nextStepSuggestionCache, cache)
  })

  void test('changes the immediate persistence fingerprint when suggestions arrive', () => {
    const session = createSession({ id: 'session-1' })
    const before = buildImmediateChatSessionPersistenceFingerprint(session)
    const after = buildImmediateChatSessionPersistenceFingerprint({
      ...session,
      nextStepSuggestionCache: createNextStepSuggestionCache(buildKey(), Suggestions, 200),
    })

    assert.notEqual(after, before)
  })
})
