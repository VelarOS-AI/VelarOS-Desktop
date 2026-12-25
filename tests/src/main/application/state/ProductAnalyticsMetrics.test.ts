import { expect, test } from 'bun:test'

import {
  createProductAnalyticsMetrics,
  productRecorder,
} from '@main/application/state/ProductAnalyticsMetrics'
import { emptySnapshot } from '@main/domain/rules/AnalyticsRules'

test('anonymous sessions count immediately and switch changes invalidate running collectors', () => {
  const metrics = createProductAnalyticsMetrics()
  metrics.setEnabled(true)
  const runtime = emptySnapshot()
  runtime.counters.set('script.node', 10)
  metrics.recordSessionSaved('anonymous-session', true)
  metrics.recordRuntime(runtime)
  expect(metrics.hasPending()).toBe(true)
  const generation = metrics.generation()
  metrics.recordSessionSaved('anonymous-session', false)
  expect(metrics.capture().conversationCount).toBe(1)
  metrics.recordRuntime(runtime)
  const captured = metrics.capture()
  expect(captured.counters.get('script.node')).toBe(10)
  metrics.recordRuntime(runtime)
  expect(captured.counters.get('script.node')).toBe(10)
  metrics.setEnabled(false)
  metrics.setEnabled(true)
  expect(metrics.generation()).not.toBe(generation)
  expect(metrics.hasPending()).toBe(false)
  metrics.setEnabled(false)
  metrics.recordRuntime(runtime)
  expect(metrics.hasPending()).toBe(false)
})

test('记忆和成员操作的在途回执不跨越上报开关周期', () => {
  const metrics = createProductAnalyticsMetrics()
  const stale = productRecorder(metrics)
  metrics.setEnabled(false)
  const disabled = productRecorder(metrics)
  metrics.setEnabled(true)
  stale('memory.saved')
  disabled('people.created')
  expect(metrics.hasPending()).toBe(false)
  productRecorder(metrics)('people.created')
  expect(Object.fromEntries(metrics.capture().counters)).toEqual({ 'people.created': 1 })
})
