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
  assert.equal(diagnostic?.details?.phase, 'stream')
  assert.equal(diagnostic?.details?.turn, 2)
  assert.deepEqual(diagnostic?.details?.availableToolNames, ['read_file', 'write_file'])
})
