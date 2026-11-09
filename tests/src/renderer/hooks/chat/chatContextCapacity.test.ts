import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { StreamStatePayload } from '@velaros/ipc/protocol'

import type { StoredChatSession } from '../../../../../src/renderer/src/hooks/chat/runtime/models/chatTypes'
import {
  applyInteractionAnswerToSession,
  applyOptimisticUserMessageToSession,
  applySendStartToSession,
} from '../../../../../src/renderer/src/hooks/chat/state/session/chatExecutionActions'
import { createSession } from '../../../../../src/renderer/src/hooks/chat/state/session/chatSessionFactories'
import {
  restoreSessionFromDisk,
  serializeSessionForDiskSnapshot,
} from '../../../../../src/renderer/src/hooks/chat/state/session/chatSessionPersistence'
import { applyStreamStateToSession } from '../../../../../src/renderer/src/hooks/chat/state/stream/chatStreamRuntimeState'
import { resolveChatContextUsageTone } from '../../../../../src/renderer/src/utils/chat/chatContextUsage.utils'
import {
  createChatSessionDiskEntry,
  restoreChatSessionSnapshot,
} from '../../fixtures/chatSessionSnapshot'

const providerUsage = {
  timestamp: 100,
  turn: 3,
  model: 'test-model',
  estimatedTokens: 8000,
  contextWindow: 12000,
  usableContextWindow: 10000,
  reservedOutputTokens: 2000,
  percent: 80,
}

/** 旧版本本地估算落下的记录：同样的计量之外还带账本、压力分类、来源与治理状态。 */
const legacyLocalEstimate = {
  ...providerUsage,
  estimatedChars: 32_000,
  tokenPercent: 80,
  payloadPercent: 12,
  source: 'provider-request-compiler',
  pressureKind: 'tokens',
  ledger: [
    { id: 'l1', zone: 'history', chars: 10, estimatedTokens: 3, action: 'keep', reason: '' },
  ],
  governance: { epoch: 2, occupancyPercent: 40 },
  mediaTokenCoverage: 'none',
}

function reopen(lastContextUsageEstimate: unknown) {
  const session = createSession({
    id: 'context-restore',
    personId: '1a58f3bd-e811-4cb3-b3da-d922f401d402',
  })
  const entry = createChatSessionDiskEntry(serializeSessionForDiskSnapshot(session))
  const saved = JSON.parse(entry.data) as StoredChatSession
  return restoreSessionFromDisk(
    {
      ...saved,
      runtime: { ...saved.runtime, lastContextUsageEstimate },
    } as StoredChatSession,
    entry.payloads
  ).runtime.lastContextUsageEstimate
}

void test('context indicator reflects available capacity without an early compaction state', () => {
  assert.equal(resolveChatContextUsageTone(50), 'safe')
  assert.equal(resolveChatContextUsageTone(80), 'safe')
  assert.equal(resolveChatContextUsageTone(89.9), 'safe')
  assert.equal(resolveChatContextUsageTone(99), 'warning')
  assert.equal(resolveChatContextUsageTone(100), 'warning')
  assert.equal(resolveChatContextUsageTone(100.1), 'danger')
})

void test('a new session has no usage until the first model request reports one', () => {
  const session = createSession({ id: 'context-first-request' })
  assert.equal(session.runtime.lastContextUsageEstimate, null)

  const reported = applyStreamStateToSession(session, {
    kind: 'context-usage-estimate',
    ...providerUsage,
  }).session
  assert.deepEqual(reported.runtime.lastContextUsageEstimate, providerUsage)
})

void test('an event an older version journalled keeps only the current usage fields', () => {
  const replayed = applyStreamStateToSession(createSession({ id: 'context-replay' }), {
    kind: 'context-usage-estimate',
    ...legacyLocalEstimate,
  } as StreamStatePayload).session
  assert.deepEqual(replayed.runtime.lastContextUsageEstimate, providerUsage)
})

void test('the latest provider-reported usage survives saving and reopening the session', () => {
  const session = createSession({
    id: 'context-restore',
    personId: '1a58f3bd-e811-4cb3-b3da-d922f401d402',
  })
  const saved = serializeSessionForDiskSnapshot({
    ...session,
    runtime: { ...session.runtime, lastContextUsageEstimate: providerUsage },
  })
  const restored = restoreChatSessionSnapshot(saved)
  assert.deepEqual(restored.runtime.lastContextUsageEstimate, providerUsage)
})

void test('a local estimate saved by an older version reopens with the current usage fields only', () => {
  assert.deepEqual(reopen(legacyLocalEstimate), providerUsage)
})

void test('an older estimate that could not count attachments is not shown as usage', () => {
  assert.equal(reopen({ ...legacyLocalEstimate, mediaTokenCoverage: 'unknown' }), null)
})

void test('a saved usage record missing a number is discarded', () => {
  const { percent: _percent, ...withoutPercent } = providerUsage
  assert.equal(reopen(withoutPercent), null)
  assert.equal(reopen({ ...providerUsage, usableContextWindow: 'large' }), null)
  assert.equal(reopen('not a record'), null)
})

void test('starting, streaming and resuming a run keep the last usage until a newer request reports it', () => {
  let session = applyStreamStateToSession(createSession({ id: 'context-running' }), {
    kind: 'context-usage-estimate',
    ...providerUsage,
  }).session
  const message = { id: 'next', role: 'user' as const, blocks: [], timestamp: 101 }
  session = applyOptimisticUserMessageToSession(session, message)
  assert.deepEqual(session.runtime.lastContextUsageEstimate, providerUsage)
  session = applySendStartToSession(session, 'next run')
  assert.deepEqual(session.runtime.lastContextUsageEstimate, providerUsage)
  session = applyStreamStateToSession(session, { kind: 'turn-start', turn: 1 }).session
  session = applyStreamStateToSession(session, { kind: 'phase', teamPhase: 'executing' }).session
  assert.deepEqual(session.runtime.lastContextUsageEstimate, providerUsage)
  session = applyStreamStateToSession(session, {
    kind: 'awaiting-input',
    executionId: 'input',
    question: 'continue?',
  }).session
  session = applyInteractionAnswerToSession(session)
  assert.deepEqual(session.runtime.lastContextUsageEstimate, providerUsage)
  const nextUsage = { ...providerUsage, timestamp: 200, estimatedTokens: 9000, percent: 90 }
  session = applyStreamStateToSession(session, {
    kind: 'context-usage-estimate',
    ...nextUsage,
  }).session
  assert.deepEqual(session.runtime.lastContextUsageEstimate, nextUsage)
})

void test('provisional capacity survives live events and persistence, then clears when confirmed', () => {
  const provisional = { ...providerUsage, contextWindowEstimated: true }
  const session = applyStreamStateToSession(createSession(), {
    kind: 'context-usage-estimate',
    ...provisional,
  }).session
  assert.deepEqual(session.runtime.lastContextUsageEstimate, provisional)
  assert.deepEqual(reopen(provisional), provisional)
  const updated = applyStreamStateToSession(session, {
    kind: 'context-usage-estimate',
    ...providerUsage,
  }).session
  assert.deepEqual(updated.runtime.lastContextUsageEstimate, providerUsage)
})
