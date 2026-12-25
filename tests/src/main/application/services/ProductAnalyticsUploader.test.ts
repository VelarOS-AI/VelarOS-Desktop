import { expect, test } from 'bun:test'

import { ProductAnalyticsUploader } from '@main/application/services/ProductAnalyticsUploader'
import { createProductAnalyticsMetrics } from '@main/application/state/ProductAnalyticsMetrics'
import { emptySnapshot } from '@main/domain/rules/AnalyticsRules'
import type { JsonRequestOptions } from '@main/infrastructure/HttpClient'

test('anonymous usage includes runtime; retries keep event identity and isolate new data', async () => {
  const originalNow = Date.now
  let now = originalNow()
  Date.now = () => now
  try {
    const metrics = createProductAnalyticsMetrics()
    metrics.setEnabled(true)
    const attempted: Array<Omit<JsonRequestOptions, 'url'>> = []
    let fail = false
    const uploader = new ProductAnalyticsUploader({
      tokens: {
        getAnalyticsId: async () => 'installation-123',
        consumeOfflineActiveSeconds: async () => undefined,
        loadProductAnalyticsLastAttemptAt: async () => null,
        saveProductAnalyticsLastAttemptAt: async () => undefined,
      },
      metrics,
      metadata: { appVersion: '1.0.0', platform: 'win32', arch: 'x64' },
      isActivelyUsed: () => true,
      postActivity: async (request, assertEnabled) => {
        assertEnabled()
        attempted.push(request)
        if (fail) throw new Error('offline')
      },
    })
    const runtime = emptySnapshot()
    runtime.counters.set('script.node', 2)
    metrics.recordRuntime(runtime)
    expect(metrics.hasPending()).toBe(true)
    now += 60_000
    await uploader.flush()
    const anonymous = attempted[0]!.body as Record<string, unknown>
    expect(anonymous.activeSeconds).toBe(60)
    expect(anonymous.counters).toEqual([{ name: 'script.node', count: 2 }])
    expect(attempted[0]!.headers).toBeUndefined()
    metrics.recordRuntime(runtime)
    fail = true
    now += 60_000
    await uploader.flush(true)
    metrics.recordRuntime(runtime)
    fail = false
    now += 60_000
    await uploader.flush()
    expect(attempted[1]!.body).toEqual(attempted[2]!.body)
    now += 60_000
    await uploader.flush(true)
    expect((attempted[3]!.body as Record<string, unknown>).counters).toEqual([
      { name: 'script.node', count: 2 },
    ])
    expect((attempted[3]!.body as Record<string, unknown>).eventId).not.toBe(
      (attempted[2]!.body as Record<string, unknown>).eventId
    )
  } finally {
    Date.now = originalNow
  }
})

test('usage exceeds thirty minutes, sleep gaps are excluded and revoked runtime batches are dropped', async () => {
  const originalNow = Date.now
  let now = originalNow()
  Date.now = () => now
  try {
    const metrics = createProductAnalyticsMetrics()
    metrics.setEnabled(true)
    const bodies: Array<Record<string, unknown>> = []
    let fail = false
    const uploader = new ProductAnalyticsUploader({
      tokens: {
        getAnalyticsId: async () => 'installation-123',
        consumeOfflineActiveSeconds: async () => undefined,
        loadProductAnalyticsLastAttemptAt: async () => null,
        saveProductAnalyticsLastAttemptAt: async () => undefined,
      },
      metrics,
      metadata: { appVersion: '1.0.0', platform: 'win32', arch: 'x64' },
      isActivelyUsed: () => true,
      postActivity: async (request, assertEnabled) => {
        assertEnabled()
        if (fail) throw new Error('offline')
        bodies.push(request.body as Record<string, unknown>)
      },
    })
    for (let minute = 0; minute < 60; minute++) {
      now += 60_000
      await uploader.flush()
    }
    await uploader.flush(true)
    expect(bodies.reduce((sum, body) => sum + Number(body.activeSeconds), 0)).toBe(3600)
    now += 3_600_000
    await uploader.flush(true)
    expect(bodies.reduce((sum, body) => sum + Number(body.activeSeconds), 0)).toBe(3600)
    fail = true
    now += 60_000
    await uploader.flush(true)
    metrics.setEnabled(false)
    await uploader.flush()
    metrics.setEnabled(true)
    fail = false
    now += 60_000
    await uploader.flush(true)
    expect(bodies.reduce((sum, body) => sum + Number(body.activeSeconds), 0)).toBe(3660)
  } finally {
    Date.now = originalNow
  }
})

test('multi-part runs keep one summary and resend only the unacknowledged fragment', async () => {
  const metrics = createProductAnalyticsMetrics()
  const parts: Array<{
    eventId: string
    toolCallCount?: number
    segments: Array<{ offset: number; size: number; id: string }>
  }> = []
  let offline = true
  const uploader = new ProductAnalyticsUploader({
    tokens: {
      consumeOfflineActiveSeconds: async () => {},
      loadProductAnalyticsLastAttemptAt: async () => null,
      saveProductAnalyticsLastAttemptAt: async () => {},
    },
    metrics,
    metadata: { appVersion: '1.2.3', platform: 'darwin', arch: 'arm64' },
    isActivelyUsed: () => false,
    postActivity: async (request) => {
      parts.push(request.body as (typeof parts)[number])
      if (offline && parts.length === 2) throw new Error('offline')
    },
  })
  const runtime = emptySnapshot()
  runtime.counters.set('runs.started', 1)
  runtime.toolCallCount = 130
  runtime.traces.push({
    id: crypto.randomUUID(),
    steps: [
      ...Array.from(
        { length: 130 },
        () =>
          ({
            kind: 'tool',
            branch: 0,
            turn: 0,
            script: 1,
            family: 'browser',
            module: 'browser',
            operation: 'open',
            result: 'succeeded',
            effect: 'none',
          }) as const
      ),
      { kind: 'run', result: 'completed', ms: 1000 },
    ],
  })
  metrics.recordRuntime(runtime)
  await uploader.flush()
  offline = false
  await uploader.flush(true)
  expect(parts.map((p) => p.segments[0]?.offset)).toEqual([0, 128, 128])
  expect(parts[1]).toEqual(parts[2])
  expect(parts.map((p) => p.toolCallCount)).toEqual([130, undefined, undefined])
  expect(parts[0]!.segments[0]!.size).toBe(131)
})
