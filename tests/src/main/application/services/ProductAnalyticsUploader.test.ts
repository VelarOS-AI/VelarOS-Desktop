import { expect, test } from 'bun:test'

import { ProductAnalyticsUploader } from '@main/application/services/ProductAnalyticsUploader'
import { createProductAnalyticsMetrics } from '@main/application/state/ProductAnalyticsMetrics'
import { emptySnapshot } from '@main/domain/rules/AnalyticsRules'
import type { JsonRequestOptions } from '@main/infrastructure/HttpClient'

test('anonymous usage is basic only; signed-in runtime retries keep event identity and isolate new data', async () => {
  const originalNow = Date.now
  let now = originalNow()
  Date.now = () => now
  try {
    const metrics = createProductAnalyticsMetrics()
    metrics.setEnabled(true)
    const attempted: Array<Omit<JsonRequestOptions, 'url'>> = []
    let token: Nullable<string> = null
    let fail = false
    const uploader = new ProductAnalyticsUploader({
      tokens: {
        getDeviceId: async () => 'installation-123',
        consumeOfflineActiveSeconds: async () => undefined,
        loadProductAnalyticsLastAttemptAt: async () => null,
        saveProductAnalyticsLastAttemptAt: async () => undefined,
      },
      metrics,
      metadata: { appVersion: '1.0.0', platform: 'win32', arch: 'x64' },
      isActivelyUsed: () => true,
      isEnabled: () => true,
      isReady: () => true,
      onNoticeRequired: () => {},
      accessToken: () => token,
      postConsent: async () => {},
      postActivity: async (request, assertConsent) => {
        assertConsent()
        attempted.push(request)
        if (fail) throw new Error('offline')
      },
    })
    const runtime = emptySnapshot()
    runtime.counters.set('script.node', 2)
    metrics.recordRuntime(runtime)
    expect(metrics.hasPending()).toBe(false)
    now += 60_000
    await uploader.flush()
    const anonymous = attempted[0]!.body as Record<string, unknown>
    expect(anonymous.activeSeconds).toBe(60)
    expect(Object.keys(anonymous).sort()).toEqual(
      [
        'eventId',
        'sessionId',
        'installationId',
        'product',
        'occurredAt',
        'activeSeconds',
        'appVersion',
        'platform',
        'arch',
      ].sort()
    )
    token = 'signed-in'
    metrics.setRuntimeIdentity('account-1')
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
    metrics.setRuntimeIdentity('account-1')
    const bodies: Array<Record<string, unknown>> = []
    let ready = true
    let fail = false
    const uploader = new ProductAnalyticsUploader({
      tokens: {
        getDeviceId: async () => 'installation-123',
        consumeOfflineActiveSeconds: async () => undefined,
        loadProductAnalyticsLastAttemptAt: async () => null,
        saveProductAnalyticsLastAttemptAt: async () => undefined,
      },
      metrics,
      metadata: { appVersion: '1.0.0', platform: 'win32', arch: 'x64' },
      isActivelyUsed: () => true,
      isEnabled: () => ready,
      isReady: () => ready,
      onNoticeRequired: () => {},
      accessToken: () => 'token',
      postConsent: async () => {},
      postActivity: async (request, assertConsent) => {
        assertConsent()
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
    ready = false
    metrics.setEnabled(false)
    await uploader.flush()
    ready = true
    metrics.setEnabled(true)
    fail = false
    now += 60_000
    await uploader.flush(true)
    expect(bodies.reduce((sum, body) => sum + Number(body.activeSeconds), 0)).toBe(3660)
  } finally {
    Date.now = originalNow
  }
})
