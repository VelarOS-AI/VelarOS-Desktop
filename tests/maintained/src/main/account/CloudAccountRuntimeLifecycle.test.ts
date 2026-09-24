import { createProductAnalyticsMetrics } from '@main/platform/application/state/ProductAnalyticsMetrics'
import { prepareFeedbackSubmission } from '@main/platform/domain/rules/FeedbackEvidence'
import type { CloudEndpointResolverApi } from '@main/platform/application/services/CloudEndpointResolver'
import { resolveVelarOSWebsiteOrigin } from '@shared/VelarOSOfficialWebsite'
import type { CloudOfflineRuntimeCache } from '@main/platform/domain/types/AccountTypes'
import assert from 'node:assert/strict'
import { generateKeyPairSync, sign } from 'node:crypto'
import { test } from 'node:test'

import { AppError } from '@velaros-ai/core/error'
import type {
  CloudAccountRuntimeResponse,
  CloudAccountSnapshot,
  CloudPasswordSession,
} from '@velaros/ipc'

import { CloudAccountService } from '@main/platform/application/services/CloudAccountService'
import {
  canonicalizeOfflineAccountLease,
  digestCloudAccountSnapshot,
} from '@main/platform/domain/rules/AccountOffline'
import { createSessionAccess } from '@main/platform/application/runtime/SessionAccess'
import type { HttpClientApi, JsonRequestOptions } from '../../../../../src/main/platform/infrastructure/network/HttpClient'

const DeviceId = '11111111-1111-4111-8111-111111111111'
const keys = generateKeyPairSync('ed25519')

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

function createSession(id: string): CloudPasswordSession {
  return {
    account: { id, displayName: id, email: `${id}@example.com` },
    sessionFamilyId: `family-${id}`,
    accessToken: `access-${id}`,
    refreshToken: `refresh-${id}`,
    accessExpiresAt: '2099-01-01T00:00:00.000Z',
    refreshExpiresAt: '2099-01-01T00:00:00.000Z',
  }
}

function createRuntime(session: CloudPasswordSession): CloudAccountRuntimeResponse {
  const now = new Date().toISOString()
  const snapshot: CloudAccountSnapshot = {
    account: { ...session.account, initials: 'VU', membershipLevel: 'ultra' },
    features: { workbenchEditor: true, pluginMarketplace: true, experimentalFeatures: true },
    updatedAt: now,
  }
  const payload: CloudAccountRuntimeResponse['offlineLease']['payload'] = {
    schemaVersion: 1,
    leaseId: `lease-${session.account.id}`,
    authorityId: 'velaros-account-v1',
    dataSourceId: DeviceId,
    deploymentId: 'cn-primary',
    accountId: session.account.id,
    sessionFamilyId: session.sessionFamilyId,
    deviceId: DeviceId,
    accountSnapshotDigest: digestCloudAccountSnapshot(snapshot),
    issuedAt: now,
    revalidateAfterActiveSeconds: 60,
    maxOfflineActiveSeconds: 300,
    hardExpiresAt: '2099-01-01T00:00:00.000Z',
  }
  return {
    snapshot,
    offlineLease: {
      payload,
      attestation: {
        algorithm: 'ed25519',
        keyId: 'lifecycle-test',
        publicKeySpki: keys.publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
        signature: sign(
          null,
          Buffer.from(canonicalizeOfflineAccountLease(payload)),
          keys.privateKey
        ).toString('base64url'),
      },
    },
  }
}

function createHarness(options: { pauseReadAt?: number; pauseSaveAt?: number } = {}) {
  const entered = deferred<void>()
  const release = deferred<void>()
  const access = createSessionAccess()
  const published: Array<CloudAccountSnapshot | null> = []
  const firstSession = createSession('first')
  const nextSession = createSession('next')
  let storedSession: CloudPasswordSession | null = firstSession
  let cache: CloudOfflineRuntimeCache | null = null
  let readCount = 0
  let saveCount = 0
  let offline = false
  const request = async (input: JsonRequestOptions): Promise<unknown> => {
    if (input.url.endsWith('/v1/auth/password/session')) return nextSession
    if (input.url.endsWith('/v1/auth/session/logout')) return {}
    assert.ok(input.url.endsWith('/v1/account/runtime'))
    if (offline) throw new AppError('NETWORK', 'offline')
    return createRuntime(
      input.headers?.Authorization === `Bearer ${firstSession.accessToken}`
        ? firstSession
        : nextSession
    )
  }
  const http: Pick<HttpClientApi, 'postJson' | 'requestJson'> = {
    requestJson: async <T>(input: JsonRequestOptions): Promise<T> => (await request(input)) as T,
    postJson: async <T>(
      url: string,
      input: Omit<JsonRequestOptions, 'method' | 'url'> = {}
    ): Promise<T> => (await request({ ...input, url, method: 'POST' })) as T,
  }
  const service = new CloudAccountService({
    endpoint: testEndpoints('https://cloud.example.com/api'),
    websiteOrigin: 'https://velaros.example.com',
    http: http,
    tokens: {
      getDeviceId: async () => DeviceId,
      load: async () => storedSession,
      save: async (session) => {
        storedSession = session
      },
      clear: async () => {
        storedSession = null
        cache = null
      },
      loadOfflineRuntime: async () => {
        const snapshot = cache
        if (++readCount === options.pauseReadAt) {
          entered.resolve()
          await release.promise
        }
        return snapshot
      },
      saveOfflineRuntime: async (snapshot) => {
        if (++saveCount === options.pauseSaveAt) {
          entered.resolve()
          await release.promise
        }
        cache = snapshot
      },
    },
    openExternal: async () => undefined,
    fetch: fetch,
    onFeatureAccess: () => undefined,
    sessionAccess: access,
    isActivelyUsed: () => true,
    onAccountSnapshot: (snapshot) => {
      published.push(snapshot)
    },
    productAnalytics: { appVersion: 'test', platform: 'other', arch: 'test' },
    readDeviceMetadata: () => ({ deviceName: 'Test device', devicePlatform: 'test' }),
    prepareFeedback: prepareFeedbackSubmission,
    metrics: createProductAnalyticsMetrics(),
  })
  return {
    service,
    access,
    entered,
    release,
    published,
    readCache: () => cache,
    goOffline: () => {
      offline = true
    },
  }
}

void test('logout invalidates an online snapshot paused while reading the previous offline cache', async () => {
  const harness = createHarness({ pauseReadAt: 1 })
  const snapshot = harness.service.getSnapshot()
  const stale = assert.rejects(
    snapshot,
    (error) => error instanceof AppError && error.code === 'STALE_SESSION'
  )
  await harness.entered.promise
  await harness.service.signOut()
  harness.release.resolve()
  await stale
  assert.equal(harness.access.authenticated, false)
  assert.equal(harness.readCache(), null)
  assert.deepEqual(harness.published, [null])
})

void test('logout clears an in-flight offline cache write in order without waiting on itself', async () => {
  const harness = createHarness({ pauseSaveAt: 1 })
  const snapshot = harness.service.getSnapshot()
  const stale = assert.rejects(
    snapshot,
    (error) => error instanceof AppError && error.code === 'STALE_SESSION'
  )
  await harness.entered.promise
  const logout = harness.service.signOut()
  await new Promise<void>((resolve) => setImmediate(resolve))
  harness.release.resolve()
  await Promise.all([stale, logout])
  assert.equal(harness.access.authenticated, false)
  assert.equal(harness.readCache(), null)
  assert.deepEqual(harness.published, [null])
})

void test('a late previous-account snapshot cannot overwrite or lock the newly signed-in account', async () => {
  const harness = createHarness({ pauseReadAt: 1 })
  const snapshot = harness.service.getSnapshot()
  const stale = assert.rejects(
    snapshot,
    (error) => error instanceof AppError && error.code === 'STALE_SESSION'
  )
  await harness.entered.promise
  const next = await harness.service.signIn('next@example.com', 'test-password')
  assert.equal(next.account.id, 'next')
  harness.release.resolve()
  await stale
  assert.equal(harness.access.authenticated, true)
  assert.equal(harness.readCache()?.snapshot.account.id, 'next')
  assert.deepEqual(
    harness.published.map((entry) => entry?.account.id ?? null),
    [null, 'next']
  )
})

void test('normal online and offline snapshots stay usable, while logout cancels an old offline fallback', async () => {
  const harness = createHarness({ pauseReadAt: 3 })
  const online = await harness.service.getSnapshot()
  assert.equal(online.runtime?.connection, 'online')
  harness.goOffline()
  const offline = await harness.service.getSnapshot()
  assert.equal(offline.runtime?.connection, 'offline-grace')
  assert.equal(harness.access.authenticated, true)
  const snapshot = harness.service.getSnapshot()
  const stale = assert.rejects(
    snapshot,
    (error) => error instanceof AppError && error.code === 'STALE_SESSION'
  )
  await harness.entered.promise
  await harness.service.signOut()
  harness.release.resolve()
  await stale
  assert.equal(harness.access.authenticated, false)
  assert.equal(harness.readCache(), null)
  assert.equal(harness.published.at(-1), null)
})

/** 测试注入固定源站，生产路由由签名清单解析器提供。 */
function testEndpoints(baseUrl: string): CloudEndpointResolverApi {
  return {
    currentBaseUrl: () => baseUrl,
    currentWebsiteOrigin: (fallback, market) =>
      market ? resolveVelarOSWebsiteOrigin({ market, configuredOrigin: fallback }) : fallback,
    candidates: async () => [baseUrl],
    markHealthy: () => {},
    expectedDataSourceId: () => undefined,
  }
}
