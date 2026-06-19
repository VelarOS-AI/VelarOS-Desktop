/**
 * @test-meta
 * title: Kernel Context Epoch
 * summary: 主进程 · 智能体：验证 provider 请求上下文 epoch 可记录到 turn reducer。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  buildKernelContextEpoch,
  KernelContextEpochGuard,
  KernelContextEpochStaleError,
  ProviderTurnEventReducer,
  recordKernelContextEpochDiagnostic,
} from '@velaros/agent-runtime'

test('buildKernelContextEpoch canonicalizes unstable request telemetry before diagnostics', () => {
  const epoch = buildKernelContextEpoch({
    sessionId: '  ',
    phase: 'query',
    turn: Number.NaN,
    model: '  ',
    messageCount: Number.POSITIVE_INFINITY,
    availableToolNames: [' write_file ', '', 'read_file', 'write_file'],
    contextUsage: {
      estimatedTokens: -4.7,
      tokenPercent: 250,
      usableContextWindow: Number.NaN,
    },
    createdAt: Number.POSITIVE_INFINITY,
  })

  assert.equal(epoch.sessionId, 'unknown-session')
  assert.equal(epoch.turn, null)
  assert.equal(epoch.model, 'unknown-model')
  assert.equal(epoch.messageCount, 0)
  assert.deepEqual(epoch.availableToolNames, ['read_file', 'write_file'])
  assert.deepEqual(epoch.contextUsage, {
    estimatedTokens: 0,
    tokenPercent: 100,
    usableContextWindow: 0,
  })
  assert.equal(epoch.createdAt, 0)
})

test('recordKernelContextEpochDiagnostic attaches request context metadata to provider turn snapshots', () => {
  const reducer = new ProviderTurnEventReducer({ turnId: 'turn-context-epoch' })
  const epoch = buildKernelContextEpoch({
    sessionId: 'session-1',
    phase: 'stream',
    turn: 2,
    model: 'model-a',
    messageCount: 4,
    availableToolNames: ['write_file', 'read_file'],
    requestFingerprint: { id: 'fingerprint-1' },
    contextUsage: {
      estimatedTokens: 100,
      tokenPercent: 25,
      usableContextWindow: 400,
    },
  })

  reducer.apply({ type: 'turn-started' })
  recordKernelContextEpochDiagnostic(reducer, epoch)

  const [diagnostic] = reducer.snapshot().diagnostics

  assert.equal(diagnostic?.code, 'context-epoch')
  assert.equal(diagnostic?.details?.sessionId, 'session-1')
  assert.equal(diagnostic?.details?.scope, null)
  assert.equal(diagnostic?.details?.phase, 'stream')
  assert.equal(diagnostic?.details?.turn, 2)
  assert.deepEqual(diagnostic?.details?.availableToolNames, ['read_file', 'write_file'])
})

test('KernelContextEpochGuard invalidates older claims for the same session phase', () => {
  const guard = new KernelContextEpochGuard()
  const first = guard.claim(buildKernelContextEpoch({
    sessionId: 'session-1',
    phase: 'stream',
    turn: 1,
    model: 'model-a',
    messageCount: 1,
    availableToolNames: [],
    contextUsage: {
      estimatedTokens: 10,
      tokenPercent: 1,
      usableContextWindow: 1000,
    },
  }))
  const otherPhase = guard.claim(buildKernelContextEpoch({
    sessionId: 'session-1',
    phase: 'query',
    turn: 1,
    model: 'model-a',
    messageCount: 1,
    availableToolNames: [],
    contextUsage: {
      estimatedTokens: 10,
      tokenPercent: 1,
      usableContextWindow: 1000,
    },
  }))
  const second = guard.claim(buildKernelContextEpoch({
    sessionId: 'session-1',
    phase: 'stream',
    turn: 2,
    model: 'model-b',
    messageCount: 2,
    availableToolNames: ['read_file'],
    contextUsage: {
      estimatedTokens: 20,
      tokenPercent: 2,
      usableContextWindow: 1000,
    },
  }))

  assert.equal(first.revision, 1)
  assert.equal(second.revision, 2)
  assert.equal(guard.isCurrent(first), false)
  assert.equal(guard.isCurrent(second), true)
  assert.equal(guard.isCurrent(otherPhase), true)
  assert.throws(() => guard.assertCurrent(first), KernelContextEpochStaleError)
})

test('KernelContextEpochGuard isolates claims by explicit context scope', () => {
  const guard = new KernelContextEpochGuard()
  const firstWorker = guard.claim(buildKernelContextEpoch({
    sessionId: 'session-1',
    scope: 'worker-a',
    phase: 'query',
    turn: 1,
    model: 'model-a',
    messageCount: 1,
    availableToolNames: [],
    contextUsage: {
      estimatedTokens: 10,
      tokenPercent: 1,
      usableContextWindow: 1000,
    },
  }))
  const secondWorker = guard.claim(buildKernelContextEpoch({
    sessionId: 'session-1',
    scope: 'worker-b',
    phase: 'query',
    turn: 1,
    model: 'model-a',
    messageCount: 1,
    availableToolNames: [],
    contextUsage: {
      estimatedTokens: 10,
      tokenPercent: 1,
      usableContextWindow: 1000,
    },
  }))
  const replacementForFirstWorker = guard.claim(buildKernelContextEpoch({
    sessionId: 'session-1',
    scope: 'worker-a',
    phase: 'query',
    turn: 2,
    model: 'model-b',
    messageCount: 2,
    availableToolNames: ['read_file'],
    contextUsage: {
      estimatedTokens: 20,
      tokenPercent: 2,
      usableContextWindow: 1000,
    },
  }))

  assert.equal(firstWorker.key, 'worker-a:query')
  assert.equal(secondWorker.key, 'worker-b:query')
  assert.equal(guard.isCurrent(firstWorker), false)
  assert.equal(guard.isCurrent(secondWorker), true)
  assert.equal(guard.isCurrent(replacementForFirstWorker), true)
  assert.throws(() => guard.assertCurrent(firstWorker), KernelContextEpochStaleError)
  assert.doesNotThrow(() => guard.assertCurrent(secondWorker))
})
