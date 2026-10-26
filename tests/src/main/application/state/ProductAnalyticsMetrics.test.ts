import { expect, test } from 'bun:test'

import { createProductAnalyticsMetrics } from '@main/application/state/ProductAnalyticsMetrics'
import { emptySnapshot } from '@main/domain/rules/AnalyticsRules'

test('anonymous history is not backfilled at login, and consent changes invalidate running collectors', () => {
  const metrics = createProductAnalyticsMetrics()
  metrics.setEnabled(true)
  const runtime = emptySnapshot()
  runtime.counters.set('script.node', 10)
  metrics.recordSessionSaved('anonymous-session', true)
  metrics.recordRuntime(runtime)
  expect(metrics.generation()).toBeNull()
  expect(metrics.hasPending()).toBe(false)
  metrics.setRuntimeIdentity('account-1')
  const generation = metrics.generation()
  metrics.recordSessionSaved('anonymous-session', false)
  expect(metrics.capture().conversationCount).toBe(0)
  metrics.recordRuntime(runtime)
  const captured = metrics.capture()
  expect(captured.counters.get('script.node')).toBe(10)
  metrics.recordRuntime(runtime)
  expect(captured.counters.get('script.node')).toBe(10)
  metrics.setEnabled(false)
  metrics.setEnabled(true)
  expect(metrics.generation()).not.toBe(generation)
  expect(metrics.hasPending()).toBe(false)
  metrics.setRuntimeIdentity(null)
  metrics.recordRuntime(runtime)
  expect(metrics.hasPending()).toBe(false)
})
