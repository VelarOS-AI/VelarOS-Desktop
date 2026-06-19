/**
 * @test-meta
 * title: Kernel Prefix Shape
 * summary: 主进程 · 智能体：验证 provider prefix/cache diagnostic 可记录到 turn reducer。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  buildKernelPrefixShape,
  compareKernelPrefixShape,
  KernelPrefixShapeTracker,
  ProviderTurnEventReducer,
  recordKernelPrefixShapeDiagnostic,
} from '@velaros/agent-runtime'

test('compareKernelPrefixShape reports system and tool schema churn', () => {
  const before = buildKernelPrefixShape({
    systemPrompt: 'stable system',
    availableToolNames: ['read_file'],
    toolSchemaChars: { read_file: 100 },
  })
  const after = buildKernelPrefixShape({
    systemPrompt: 'changed system',
    availableToolNames: ['read_file', 'write_file'],
    toolSchemaChars: { read_file: 100, write_file: 400 },
  })

  const diagnostic = compareKernelPrefixShape(before, after, {
    cacheHitTokens: 120,
    cacheMissTokens: 30,
  })

  assert.equal(diagnostic.prefixChanged, true)
  assert.deepEqual(diagnostic.prefixChangeReasons, ['system', 'tools'])
  assert.equal(diagnostic.toolSchemaTokens, 125)
  assert.equal(diagnostic.cacheHitTokens, 120)
  assert.equal(diagnostic.cacheMissTokens, 30)
})

test('compareKernelPrefixShape detects same-size tool schema digest changes', () => {
  const before = buildKernelPrefixShape({
    systemPrompt: 'stable system',
    availableToolNames: ['read_file'],
    toolSchemaChars: { read_file: 100 },
    toolSchemaHashes: { read_file: 'digest-a' },
  })
  const after = buildKernelPrefixShape({
    systemPrompt: 'stable system',
    availableToolNames: ['read_file'],
    toolSchemaChars: { read_file: 100 },
    toolSchemaHashes: { read_file: 'digest-b' },
  })

  const diagnostic = compareKernelPrefixShape(before, after)

  assert.equal(diagnostic.prefixChanged, true)
  assert.deepEqual(diagnostic.prefixChangeReasons, ['tools'])
})

test('compareKernelPrefixShape reports provider-visible history rewrites', () => {
  const before = buildKernelPrefixShape({
    systemPrompt: 'stable system',
    availableToolNames: ['read_file'],
    toolSchemaChars: { read_file: 100 },
    historyRewriteFingerprint: 'rewrite-a',
  })
  const after = buildKernelPrefixShape({
    systemPrompt: 'stable system',
    availableToolNames: ['read_file'],
    toolSchemaChars: { read_file: 100 },
    historyRewriteFingerprint: 'rewrite-b',
  })

  const diagnostic = compareKernelPrefixShape(before, after)

  assert.equal(diagnostic.prefixChanged, true)
  assert.deepEqual(diagnostic.prefixChangeReasons, ['log_rewrite'])
  assert.equal(diagnostic.prefixHash, before.prefixHash)
  assert.equal(diagnostic.historyRewriteFingerprint, 'rewrite-b')
})

test('buildKernelPrefixShape is stable across tool order and stale schema entries', () => {
  const first = buildKernelPrefixShape({
    systemPrompt: 'stable system',
    availableToolNames: ['write_file', 'read_file', 'read_file'],
    toolSchemaChars: {
      stale_tool: 9_999,
      write_file: 400,
      read_file: 100,
    },
    toolSchemaHashes: {
      stale_tool: 'stale-digest',
      write_file: 'write-digest',
      read_file: 'read-digest',
    },
  })
  const second = buildKernelPrefixShape({
    systemPrompt: 'stable system',
    availableToolNames: ['read_file', 'write_file'],
    toolSchemaChars: {
      read_file: 100,
      write_file: 400,
    },
    toolSchemaHashes: {
      read_file: 'read-digest',
      write_file: 'write-digest',
    },
  })

  assert.equal(second.prefixHash, first.prefixHash)
  assert.equal(second.toolsHash, first.toolsHash)
  assert.equal(second.toolSchemaTokens, 125)
})

test('recordKernelPrefixShapeDiagnostic attaches prefix shape to provider turn snapshots', () => {
  const reducer = new ProviderTurnEventReducer({ turnId: 'turn-prefix' })
  const shape = buildKernelPrefixShape({
    systemPrompt: 'stable system',
    availableToolNames: ['read_file'],
    toolSchemaChars: { read_file: 100 },
  })

  reducer.apply({ type: 'turn-started' })
  recordKernelPrefixShapeDiagnostic(reducer, { current: shape })

  const [diagnostic] = reducer.snapshot().diagnostics
  assert.equal(diagnostic?.code, 'cache-prefix-shape')
  assert.equal(diagnostic?.details?.prefixChanged, false)
  assert.equal(diagnostic?.details?.toolSchemaTokens, 25)
})

test('KernelPrefixShapeTracker returns the previous shape for the same session phase and model', () => {
  const tracker = new KernelPrefixShapeTracker()
  const before = buildKernelPrefixShape({
    systemPrompt: 'stable system',
    availableToolNames: ['read_file'],
    toolSchemaChars: { read_file: 100 },
  })
  const after = buildKernelPrefixShape({
    systemPrompt: 'changed system',
    availableToolNames: ['read_file', 'write_file'],
    toolSchemaChars: { read_file: 100, write_file: 400 },
  })

  const first = tracker.record({
    sessionId: 'session-1',
    phase: 'stream',
    model: 'model-a',
    current: before,
  })
  const second = tracker.record({
    sessionId: 'session-1',
    phase: 'stream',
    model: 'model-a',
    current: after,
  })
  const isolated = tracker.record({
    sessionId: 'session-1',
    phase: 'query',
    model: 'model-a',
    current: after,
  })

  assert.equal(first.previous, undefined)
  assert.equal(second.previous?.prefixHash, before.prefixHash)
  assert.equal(isolated.previous, undefined)
  assert.deepEqual(
    compareKernelPrefixShape(second.previous, second.current).prefixChangeReasons,
    ['system', 'tools']
  )
})
