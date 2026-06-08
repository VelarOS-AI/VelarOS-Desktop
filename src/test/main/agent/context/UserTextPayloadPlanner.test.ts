/**
 * @test-meta
 * title: UserTextPayloadPlanner
 * summary: 超大 user 正文 content-addressed 持久化与引用规划。
 * area: main
 */
import '../../../../shared/extensions'

import assert from 'node:assert/strict'

import type { ModelMessage } from 'ai'
import { test } from 'bun:test'

import {
  InMemoryContextPayloadStore,
  UserTextPayloadPlanner,
} from '@velaros/agent-runtime'
import { OversizedUserTextSafetyValveChars } from '@velaros/agent-runtime'

test('UserTextPayloadPlanner persists oversized user text and dedupes by hash', async () => {
  const store = new InMemoryContextPayloadStore()
  const planner = new UserTextPayloadPlanner(store)
  const oversizedText = 'x'.repeat(OversizedUserTextSafetyValveChars + 100)
  const messages: ModelMessage[] = [{ role: 'user', content: oversizedText }]

  const first = await planner.persistOversizedUserTexts({
    sessionId: 'session-1',
    messages,
    thresholdChars: OversizedUserTextSafetyValveChars,
  })
  const second = await planner.persistOversizedUserTexts({
    sessionId: 'session-1',
    messages,
    thresholdChars: OversizedUserTextSafetyValveChars,
  })

  assert.equal(first.references.length, 1)
  assert.equal(second.references.length, 1)
  assert.equal(first.references[0]?.messageIndex, 0)
  assert.equal(first.references[0]?.payloadRef, second.references[0]?.payloadRef)
  assert.ok(first.references[0]?.payloadRef.startsWith('ctx-user-payload:'))

  const stored = await store.findUserTextByHash('session-1', first.references[0]!.hash)
  assert.ok(stored)
  assert.equal(stored.text, oversizedText)
})
