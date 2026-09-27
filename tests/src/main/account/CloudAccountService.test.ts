import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import {
  type CloudAccountRewardsSnapshot,
  type CloudAccountSnapshot,
  type CloudPasswordSession,
} from '@velaros/ipc'
import JSZip from 'jszip'

import { Log } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { createMemoryTransport } from '@velaros-ai/core/logger'

import { resolveVelarOSWebsiteOrigin } from '@shared/VelarOSOfficialWebsite'
import type { CloudAccountServiceOptions } from '@main/application/services/CloudAccountService'
import type { CloudEndpointResolverApi } from '@main/application/services/CloudEndpointResolver'
import { createProductAnalyticsMetrics } from '@main/application/state/ProductAnalyticsMetrics'
import { prepareFeedbackSubmission } from '@main/domain/rules/FeedbackEvidence'

import { createSessionAccess } from '../../../../src/main/application/runtime/SessionAccess'
import { CloudAccountService } from '../../../../src/main/application/services/CloudAccountService'
import { CloudSessionState } from '../../../../src/main/application/state/CloudSessionState'
import type {
  HttpClientApi,
  JsonRequestOptions,
} from '../../../../src/main/infrastructure/network/HttpClient'

const Session: CloudPasswordSession = {
  account: {
    id: 'account-1',
    displayName: 'Velar User',
    email: 'user@velaros.cn',
  },
  sessionFamilyId: 'family-1',
  accessToken: 'access-token',
  accessExpiresAt: '2099-07-15T00:00:00.000Z',
  refreshToken: 'refresh-token',
  refreshExpiresAt: '2099-08-15T00:00:00.000Z',
}

const Snapshot: CloudAccountSnapshot = {
  account: {
    ...Session.account,
    initials: 'VU',
    membershipLevel: 'none',
  },
  features: {
    workbenchEditor: true,
    experimentalFeatures: false,
  },
  updatedAt: '2026-07-15T00:00:00.000Z',
}

const Rewards: CloudAccountRewardsSnapshot = {
  referral: {
    code: 'VELAR2026',
    inviteUrl: 'https://velaros.example.com/register?ref=VELAR2026',
    registeredCount: 1,
    rewardedCredits: 100,
    rewardCreditsPerRegistration: 100,
    maxRewardedInvites: 10,
    remainingRewardSlots: 9,
  },
  credits: {
    balance: 100,
    totalEarned: 100,
    totalUsed: 0,
    availableAfterServiceLaunch: true,
    activity: [],
  },
  updatedAt: '2026-08-26T00:00:00.000Z',
}

function deferred<T>(): {
  readonly promise: Promise<T>
  readonly resolve: (value: T) => void
} {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((promiseResolve) => {
    resolve = promiseResolve
  })
  return { promise, resolve }
}

void test('a new login does not reuse the previous session refresh', async () => {
  const state = new CloudSessionState()
  const oldRefresh = deferred<CloudPasswordSession>()
  const newRefresh = deferred<CloudPasswordSession>()
  const first = state.shareRefresh(() => oldRefresh.promise)
  state.beginLogout()
  const revision = state.beginLogin()
  const second = state.shareRefresh((currentRevision) => {
    assert.equal(currentRevision, revision)
    return newRefresh.promise
  })
  newRefresh.resolve({ ...Session, accessToken: 'new-access-token' })
  assert.equal((await second).accessToken, 'new-access-token')
  oldRefresh.resolve(Session)
  assert.equal((await first).accessToken, 'access-token')
})

function createHttp(
  request: (options: JsonRequestOptions) => Promise<unknown>
): Pick<HttpClientApi, 'postJson' | 'requestJson'> {
  return {
    requestJson: async <T>(options: JsonRequestOptions): Promise<T> =>
      (await request(options)) as T,
    postJson: async <T>(
      url: string,
      options: Omit<JsonRequestOptions, 'method' | 'url'> = {}
    ): Promise<T> => (await request({ ...options, method: 'POST', url })) as T,
  }
}

function createTokenStore(load: () => Promise<Nullable<CloudPasswordSession>>) {
  return {
    getDeviceId: async (): Promise<string> => '11111111-1111-4111-8111-111111111111',
    load,
    save: async (): Promise<void> => undefined,
    clear: async (): Promise<void> => undefined,
  }
}

function createService(
  load: () => Promise<Nullable<CloudPasswordSession>>,
  request: (options: JsonRequestOptions) => Promise<unknown>,
  fetchImpl: typeof fetch = fetch,
  overrides: Partial<CloudAccountServiceOptions> = {}
): CloudAccountService {
  return new CloudAccountService({
    endpoint: testEndpoints('https://cloud.example.com/api'),
    websiteOrigin: 'https://velaros.example.com',
    http: createHttp(request),
    tokens: createTokenStore(load),
    openExternal: async () => undefined,
    fetch: fetchImpl,
    onFeatureAccess: () => undefined,
    sessionAccess: createSessionAccess(),
    productAnalytics: { appVersion: 'test', platform: 'other', arch: 'test' },
    readDeviceMetadata: () => ({ deviceName: 'Test device', devicePlatform: 'test' }),
    prepareFeedback: prepareFeedbackSubmission,
    metrics: createProductAnalyticsMetrics(),
    ...overrides,
  })
}

async function nextTurn(): Promise<void> {
  await new Promise<void>((resolve) => setImmediate(resolve))
}

void describe('CloudAccountService startup request sharing', () => {
  void test('shares one snapshot request between concurrent main and renderer refreshes', async () => {
    const sessionLoad = deferred<Nullable<CloudPasswordSession>>()
    const snapshotRequest = deferred<unknown>()
    let sessionLoadCount = 0
    let snapshotRequestCount = 0
    const service = createService(
      () => {
        sessionLoadCount += 1
        return sessionLoad.promise
      },
      (options) => {
        assert.equal(options.url, 'https://cloud.example.com/api/v1/account/usage')
        snapshotRequestCount += 1
        return snapshotRequest.promise
      }
    )

    const mainRefresh = service.getSnapshot()
    const rendererRefresh = service.getSnapshot()

    assert.equal(mainRefresh, rendererRefresh)
    await nextTurn()
    assert.equal(sessionLoadCount, 1)

    sessionLoad.resolve(Session)
    await nextTurn()
    assert.equal(snapshotRequestCount, 1)

    snapshotRequest.resolve(Snapshot)
    assert.deepEqual(await mainRefresh, Snapshot)
    assert.deepEqual(await rendererRefresh, Snapshot)
  })

  void test('binds Desktop login and logout to the installation identity', async () => {
    const requests: JsonRequestOptions[] = []
    const service = createService(
      async () => null,
      async (options) => {
        requests.push(options)
        const path = new URL(options.url).pathname.replace(/^\/api/u, '')
        if (path === '/v1/auth/password/session') return Session
        if (path === '/v1/account/usage') return Snapshot
        if (path === '/v1/auth/session/logout') return { signedOut: true }
        throw new Error(`unexpected request: ${path}`)
      }
    )

    await service.signIn('user@velaros.cn', 'password')
    await service.signOut()

    const signIn = requests.find((request) => request.url.endsWith('/v1/auth/password/session'))
    const signOut = requests.find((request) => request.url.endsWith('/v1/auth/session/logout'))
    assert.equal(signIn?.headers?.['X-VelarOS-Device-Id'], '11111111-1111-4111-8111-111111111111')
    assert.deepEqual(signIn?.body, {
      email: 'user@velaros.cn',
      password: 'password',
      deviceName: 'Test device',
      devicePlatform: 'test',
    })
    assert.equal(signOut?.headers?.['X-VelarOS-Device-Id'], '11111111-1111-4111-8111-111111111111')
    assert.equal(signOut?.headers?.Authorization, `Bearer ${Session.accessToken}`)
    assert.deepEqual(signOut?.body, { refreshToken: Session.refreshToken })
  })

  void test('loads referral rewards with the current Desktop session', async () => {
    let request: JsonRequestOptions | undefined
    const service = createService(
      async () => Session,
      async (options) => {
        request = options
        return Rewards
      }
    )

    assert.deepEqual(await service.getRewards(), Rewards)
    assert.equal(request?.url, 'https://cloud.example.com/api/v1/account/rewards')
    assert.equal(request?.headers?.Authorization, `Bearer ${Session.accessToken}`)
  })

  void test('routes Velar Dev through its isolated authenticated Cloud path', async () => {
    let captured:
      | {
          readonly url: string
          readonly authorization: Nullable<string>
          readonly idempotency: Nullable<string>
        }
      | undefined
    const service = createService(
      async () => Session,
      async () => Snapshot,
      (async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
        const headers = new Headers(init?.headers)
        captured = {
          url: input instanceof Request ? input.url : input.toString(),
          authorization: headers.get('authorization'),
          idempotency: headers.get('idempotency-key'),
        }
        return Response.json({ id: 'response-1' })
      }) as typeof fetch
    )

    assert.equal(
      service.getManagedModelBaseUrl('velar-dev'),
      'https://cloud.example.com/api/v1/velar-dev'
    )
    const response = await service.fetchManagedModelForProvider(
      'velar-dev',
      'https://cloud.example.com/api/v1/velar-dev/chat/completions',
      { method: 'POST' }
    )

    assert.equal(response.status, 200)
    assert.equal(captured?.url, 'https://cloud.example.com/api/v1/velar-dev/chat/completions')
    assert.equal(captured?.authorization, `Bearer ${Session.accessToken}`)
    assert.ok(captured?.idempotency)
    await assert.rejects(
      service.fetchManagedModelForProvider(
        'velar-dev',
        'https://cloud.example.com/api/v1/model/chat/completions'
      ),
      { code: 'SECURITY' }
    )
    await assert.rejects(
      service.fetchManagedModel('https://cloud.example.com/api/v1/velar-dev/chat/completions'),
      { code: 'SECURITY' }
    )
  })

  void test('refreshes the account authorization snapshot after a managed-model 403', async () => {
    const refreshedSnapshots: CloudAccountSnapshot[] = []
    let accountRequestCount = 0
    const service = new CloudAccountService({
      endpoint: testEndpoints('https://cloud.example.com/api'),
      websiteOrigin: 'https://velaros.example.com',
      http: createHttp(async () => {
        accountRequestCount += 1
        return { ...Snapshot, managedModels: [] }
      }),
      tokens: createTokenStore(async () => Session),
      openExternal: async () => undefined,
      fetch: (async (): Promise<Response> =>
        new Response('forbidden', { status: 403 })) as typeof fetch,
      onFeatureAccess: () => undefined,
      sessionAccess: createSessionAccess(),
      isActivelyUsed: () => true,
      onAccountSnapshot: (snapshot) => {
        if (snapshot) refreshedSnapshots.push(snapshot)
      },
      productAnalytics: { appVersion: 'test', platform: 'other', arch: 'test' },
      readDeviceMetadata: () => ({ deviceName: 'Test device', devicePlatform: 'test' }),
      prepareFeedback: prepareFeedbackSubmission,
      metrics: createProductAnalyticsMetrics(),
    })

    const [response, concurrentResponse] = await Promise.all([
      service.fetchManagedModelForProvider(
        'velar-dev',
        'https://cloud.example.com/api/v1/velar-dev/chat/completions'
      ),
      service.fetchManagedModelForProvider(
        'velar-dev',
        'https://cloud.example.com/api/v1/velar-dev/chat/completions'
      ),
    ])

    assert.equal(response.status, 403)
    assert.equal(concurrentResponse.status, 403)
    assert.equal(accountRequestCount, 1)
    assert.equal(refreshedSnapshots.length, 1)
    assert.deepEqual(refreshedSnapshots[0]?.managedModels, [])
  })

  void test('flushes one coarse anonymous foreground-usage sample', async () => {
    const originalNow = Date.now
    let now = originalNow()
    Date.now = () => now
    try {
      const requests: JsonRequestOptions[] = []
      const service = new CloudAccountService({
        endpoint: testEndpoints('https://cloud.example.com/api'),
        websiteOrigin: 'https://velaros.example.com',
        http: createHttp(async (options) => {
          requests.push(options)
          return { recorded: true }
        }),
        tokens: createTokenStore(async () => null),
        openExternal: async () => undefined,
        fetch,
        onFeatureAccess: () => undefined,
        sessionAccess: createSessionAccess(),
        isActivelyUsed: () => true,
        onAccountSnapshot: () => undefined,
        productAnalytics: { appVersion: '1.2.3', platform: 'darwin', arch: 'arm64' },
        readDeviceMetadata: () => ({ deviceName: 'Test device', devicePlatform: 'test' }),
        prepareFeedback: prepareFeedbackSubmission,
        metrics: createProductAnalyticsMetrics(),
      })

      now += 90_000
      await service.flushProductAnalytics()

      assert.equal(requests.length, 1)
      assert.equal(requests[0]?.url, 'https://cloud.example.com/api/v1/analytics/activity')
      assert.equal(requests[0]?.headers?.Authorization, undefined)
      assert.equal(
        requests[0]?.headers?.['X-VelarOS-Device-Id'],
        '11111111-1111-4111-8111-111111111111'
      )
      assert.deepEqual(requests[0]?.body, {
        eventId: (requests[0]?.body as { readonly eventId: string }).eventId,
        sessionId: (requests[0]?.body as { readonly sessionId: string }).sessionId,
        installationId: '11111111-1111-4111-8111-111111111111',
        product: 'desktop',
        occurredAt: new Date(now).toISOString(),
        activeSeconds: 90,
        appVersion: '1.2.3',
        platform: 'darwin',
        arch: 'arm64',
        conversationCount: 0,
        toolCallCount: 0,
        toolSuccessCount: 0,
        toolFailureCount: 0,
        inputTokens: 0,
        outputTokens: 0,
        peakContextWindowPercent: 0,
        workspaces: [],
        models: [],
        counters: [],
      })
    } finally {
      Date.now = originalNow
    }
  })

  void test('limits product analytics uploads to one attempt per rolling 24 hours across restarts', async () => {
    const originalNow = Date.now
    let now = originalNow()
    let lastAttemptAt: Nullable<number> = null
    Date.now = () => now
    try {
      const requests: JsonRequestOptions[] = []
      const tokens = {
        ...createTokenStore(async () => null),
        loadProductAnalyticsLastAttemptAt: async (): Promise<Nullable<number>> => lastAttemptAt,
        saveProductAnalyticsLastAttemptAt: async (timestamp: number): Promise<void> => {
          lastAttemptAt = timestamp
        },
      }
      const createAnalyticsService = (): CloudAccountService =>
        new CloudAccountService({
          endpoint: testEndpoints('https://cloud.example.com/api'),
          websiteOrigin: 'https://velaros.example.com',
          http: createHttp(async (options) => {
            requests.push(options)
            return { recorded: true }
          }),
          tokens,
          openExternal: async () => undefined,
          fetch,
          onFeatureAccess: () => undefined,
          sessionAccess: createSessionAccess(),
          isActivelyUsed: () => true,
          onAccountSnapshot: () => undefined,
          productAnalytics: { appVersion: '1.2.3', platform: 'darwin', arch: 'arm64' },
          readDeviceMetadata: () => ({ deviceName: 'Test device', devicePlatform: 'test' }),
          prepareFeedback: prepareFeedbackSubmission,
          metrics: createProductAnalyticsMetrics(),
        })

      const first = createAnalyticsService()
      now += 90_000
      await first.flushProductAnalytics()
      assert.equal(requests.length, 1)
      assert.equal(lastAttemptAt, now)

      const restarted = createAnalyticsService()
      now += 23 * 60 * 60_000
      await restarted.flushProductAnalytics()
      assert.equal(requests.length, 1)

      now += 60 * 60_000
      await restarted.flushProductAnalytics()
      assert.equal(requests.length, 2)
    } finally {
      Date.now = originalNow
    }
  })

  void test('waits for thirty active minutes and an explicit choice before first upload', async () => {
    const originalNow = Date.now
    let now = originalNow()
    let reportingReady = false
    let noticeCount = 0
    Date.now = () => now
    try {
      const requests: JsonRequestOptions[] = []
      const service = new CloudAccountService({
        endpoint: testEndpoints('https://cloud.example.com/api'),
        websiteOrigin: 'https://velaros.example.com',
        http: createHttp(async (options) => {
          requests.push(options)
          return { recorded: true }
        }),
        tokens: createTokenStore(async () => null),
        openExternal: async () => undefined,
        fetch,
        onFeatureAccess: () => undefined,
        sessionAccess: createSessionAccess(),
        isActivelyUsed: () => true,
        onAccountSnapshot: () => undefined,
        productAnalytics: { appVersion: '1.2.3', platform: 'darwin', arch: 'arm64' },
        isProductAnalyticsEnabled: () => true,
        isProductAnalyticsReady: () => reportingReady,
        onProductAnalyticsNoticeRequired: () => {
          noticeCount += 1
        },
        readDeviceMetadata: () => ({ deviceName: 'Test device', devicePlatform: 'test' }),
        prepareFeedback: prepareFeedbackSubmission,
        metrics: createProductAnalyticsMetrics(),
      })

      for (let index = 0; index < 20; index += 1) {
        now += 90_000
        await service.flushProductAnalytics()
      }

      assert.equal(requests.length, 0)
      assert.equal(noticeCount, 1)

      reportingReady = true
      await service.flushProductAnalytics()
      assert.equal(requests.length, 1)
      assert.equal(requests[0]?.url, 'https://cloud.example.com/api/v1/analytics/activity')
      assert.equal((requests[0]?.body as { readonly activeSeconds: number }).activeSeconds, 1_800)
    } finally {
      Date.now = originalNow
    }
  })

  void test('logs expected session release failures as text without an error stack', async () => {
    const transport = createMemoryTransport({
      id: 'cloud-account-session-release-test',
      accepts: (record) =>
        record.kind === 'message' &&
        record.scope === 'cloud-account' &&
        record.message.startsWith('Cloud 端离线授权占用释放失败'),
    })
    Log.addTransport(transport)
    try {
      const service = createService(
        async () => null,
        async (options) => {
          const path = new URL(options.url).pathname.replace(/^\/api/u, '')
          if (path === '/v1/auth/password/session') return Session
          if (path === '/v1/account/usage') return Snapshot
          if (path === '/v1/auth/session/logout') {
            throw new AppError('SESSION_REPLACED', '此设备的登录会话已被替换。')
          }
          throw new Error(`unexpected request: ${path}`)
        }
      )

      await service.signIn('user@velaros.cn', 'password')
      await service.signOut()

      assert.equal(transport.records.length, 1)
      const [record] = transport.records
      assert.equal(record?.kind, 'message')
      if (record?.kind !== 'message') assert.fail('expected a message log record')
      assert.equal(record.message, 'Cloud 端离线授权占用释放失败：此设备的登录会话已被替换。')
      assert.deepEqual(record.args, [])
      assert.equal(record.error, undefined)
    } finally {
      Log.removeTransport(transport.id)
    }
  })

  void test('opens trusted website account pages without requiring a local session', async () => {
    const opened: string[] = []
    const service = new CloudAccountService({
      endpoint: testEndpoints('https://cloud.example.com/api'),
      websiteOrigin: 'https://velaros.example.com',
      http: createHttp(async () => {
        throw new Error('device management must not load an account snapshot')
      }),
      tokens: createTokenStore(async () => null),
      openExternal: async (url) => {
        opened.push(url)
      },
      fetch,
      onFeatureAccess: () => undefined,
      sessionAccess: createSessionAccess(),
      productAnalytics: { appVersion: 'test', platform: 'other', arch: 'test' },
      readDeviceMetadata: () => ({ deviceName: 'Test device', devicePlatform: 'test' }),
      prepareFeedback: prepareFeedbackSubmission,
      metrics: createProductAnalyticsMetrics(),
    })

    await service.openAccountPage('manageDevices')
    await service.openAccountPage('credits')
    assert.deepEqual(opened, [
      'https://velaros.example.com/account/devices',
      'https://velaros.example.com/account',
    ])
  })

  void test('keeps account links on the website matching the account source', async () => {
    const opened: string[] = []
    const internationalSnapshot: CloudAccountSnapshot = {
      ...Snapshot,
      account: {
        ...Snapshot.account,
        market: 'en',
      },
    }
    const service = new CloudAccountService({
      endpoint: testEndpoints('https://cloud.example.com/api'),
      websiteOrigin: 'https://velaros.cn',
      http: createHttp(async () => internationalSnapshot),
      tokens: createTokenStore(async () => Session),
      openExternal: async (url) => {
        opened.push(url)
      },
      fetch,
      onFeatureAccess: () => undefined,
      sessionAccess: createSessionAccess(),
      productAnalytics: { appVersion: 'test', platform: 'other', arch: 'test' },
      readDeviceMetadata: () => ({ deviceName: 'Test device', devicePlatform: 'test' }),
      prepareFeedback: prepareFeedbackSubmission,
      metrics: createProductAnalyticsMetrics(),
    })

    await service.getSnapshot()
    await service.openAccountPage('credits')

    assert.deepEqual(opened, ['https://global.velaros.cn/account'])
  })

  void test('submits product feedback with client context and a sanitized ZIP', async () => {
    let request: { url: string; authorization: Nullable<string>; form: FormData } | undefined
    const service = createService(
      async () => Session,
      async () => Snapshot,
      (async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
        assert.ok(init?.body instanceof FormData)
        request = {
          url: input.toString(),
          authorization: new Headers(init.headers).get('authorization'),
          form: init.body,
        }
        return Response.json({ id: 'feedback-1' })
      }) as typeof fetch
    )

    const zip = new JSZip()
    zip.file('issue.log', 'The model selector is unclear.')
    const evidenceBytes = await zip.generateAsync({ type: 'uint8array' })
    assert.deepEqual(
      await service.submitFeedback({
        message: 'The model selector is unclear.',
        evidencePackage: {
          name: 'evidence.zip',
          mediaType: 'application/zip',
          bytes: evidenceBytes,
        },
        appVersion: '1.2.3',
        platform: 'macOS',
      }),
      { id: 'feedback-1' }
    )
    assert.equal(request?.url, 'https://cloud.example.com/api/v1/feedback')
    assert.equal(request?.authorization, `Bearer ${Session.accessToken}`)
    assert.equal(request?.form.get('message'), 'The model selector is unclear.')
    assert.equal(request?.form.get('appVersion'), '1.2.3')
    assert.equal(request?.form.get('platform'), 'macOS')
    assert.equal(
      (request?.form.get('evidencePackage') as File).name,
      'velaros-feedback-evidence.zip'
    )
  })

  void test('clears a same-device replaced session and preserves its reason for the next account check', async () => {
    let clearCount = 0
    const service = new CloudAccountService({
      endpoint: testEndpoints('https://cloud.example.com/api'),
      websiteOrigin: 'https://velaros.example.com',
      http: createHttp(async (options) => {
        if (options.url.endsWith('/v1/auth/session/logout')) return { signedOut: true }
        throw new AppError('SESSION_REPLACED', '此账号已在另一台设备登录。')
      }),
      tokens: {
        ...createTokenStore(async () => Session),
        clear: async (): Promise<void> => {
          clearCount += 1
        },
      },
      openExternal: async () => undefined,
      fetch,
      onFeatureAccess: () => undefined,
      sessionAccess: createSessionAccess(),
      productAnalytics: { appVersion: 'test', platform: 'other', arch: 'test' },
      readDeviceMetadata: () => ({ deviceName: 'Test device', devicePlatform: 'test' }),
      prepareFeedback: prepareFeedbackSubmission,
      metrics: createProductAnalyticsMetrics(),
    })
    const invalidated: string[] = []
    service.subscribeSessionInvalidated((event) => invalidated.push(event.reason))

    await assert.rejects(service.getSnapshot(), { code: 'SESSION_REPLACED' })
    assert.equal(clearCount, 1)
    assert.deepEqual(invalidated, ['session-replaced'])
    const feedback = {
      message: 'test',
      evidencePackage: {
        name: 'test.zip',
        mediaType: 'application/zip' as const,
        bytes: new Uint8Array([0x50, 0x4b, 0x03, 0x04]),
      },
      appVersion: 'test',
      platform: 'test',
    }
    await assert.rejects(service.submitFeedback(feedback), { code: 'SESSION_REPLACED' })
    await assert.rejects(service.submitFeedback(feedback), { code: 'AUTH' })
  })

  void test('publishes a manual device revocation before returning to sign-in', async () => {
    let clearCount = 0
    const service = new CloudAccountService({
      endpoint: testEndpoints('https://cloud.example.com/api'),
      websiteOrigin: 'https://velaros.example.com',
      http: createHttp(async (options) => {
        if (options.url.endsWith('/v1/auth/session/logout')) return { signedOut: true }
        throw new AppError('DEVICE_REVOKED', '此设备已从账号中下线。')
      }),
      tokens: {
        ...createTokenStore(async () => Session),
        clear: async (): Promise<void> => {
          clearCount += 1
        },
      },
      openExternal: async () => undefined,
      fetch,
      onFeatureAccess: () => undefined,
      sessionAccess: createSessionAccess(),
      productAnalytics: { appVersion: 'test', platform: 'other', arch: 'test' },
      readDeviceMetadata: () => ({ deviceName: 'Test device', devicePlatform: 'test' }),
      prepareFeedback: prepareFeedbackSubmission,
      metrics: createProductAnalyticsMetrics(),
    })
    const invalidated: string[] = []
    service.subscribeSessionInvalidated((event) => invalidated.push(event.reason))

    await assert.rejects(service.getSnapshot(), { code: 'DEVICE_REVOKED' })
    assert.equal(clearCount, 1)
    assert.deepEqual(invalidated, ['device-revoked'])
    const feedback = {
      message: 'test',
      evidencePackage: {
        name: 'test.zip',
        mediaType: 'application/zip' as const,
        bytes: new Uint8Array([0x50, 0x4b, 0x03, 0x04]),
      },
      appVersion: 'test',
      platform: 'test',
    }
    await assert.rejects(service.submitFeedback(feedback), { code: 'DEVICE_REVOKED' })
    await assert.rejects(service.submitFeedback(feedback), { code: 'AUTH' })
  })

  void test('authenticates canary update catalog and strips credentials before GitHub download', async () => {
    const jsonRequests: JsonRequestOptions[] = []
    const fetchRequests: Array<{ url: string; authorization: Nullable<string> }> = []
    const fetchImpl = (async (
      input: string | URL | Request,
      init?: RequestInit
    ): Promise<Response> => {
      const url = input instanceof Request ? input.url : input.toString()
      const headers = new Headers(init?.headers)
      fetchRequests.push({ url, authorization: headers.get('authorization') })
      if (url.startsWith('https://cloud.example.com/api/'))
        return new Response(null, {
          status: 302,
          headers: {
            Location: 'https://release-assets.githubusercontent.com/velaros/update.zip',
          },
        })
      return new Response('package', { status: 200 })
    }) as typeof fetch
    const service = createService(
      async () => Session,
      async (options) => {
        jsonRequests.push(options)
        return { channel: 'canary', updatePolicy: 'optional', artifacts: [] }
      },
      fetchImpl
    )

    await service.getCurrentSoftwareReleases({
      channel: 'canary',
      platform: 'darwin',
      arch: 'arm64',
    })
    const response = await service.fetchSoftwareReleaseArtifact({
      baseUrl: 'https://cloud.example.com/api',
      downloadPath: '/v1/releases/download/artifact-1',
      channel: 'canary',
    })

    assert.equal(response.status, 200)
    assert.equal(jsonRequests[0]?.headers?.Authorization, `Bearer ${Session.accessToken}`)
    assert.deepEqual(fetchRequests, [
      {
        url: 'https://cloud.example.com/api/v1/releases/download/artifact-1',
        authorization: `Bearer ${Session.accessToken}`,
      },
      {
        url: 'https://release-assets.githubusercontent.com/velaros/update.zip',
        authorization: null,
      },
    ])
  })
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

void test('consent cancellation during credential loading prevents the Cloud request', async () => {
  const device = Promise.withResolvers<string>()
  const controller = new AbortController()
  const reason = new Error('application closed')
  const service = createService(
    async () => null,
    async () => assert.fail('cancelled consent was sent'),
    fetch,
    {
      tokens: { ...createTokenStore(async () => null), getDeviceId: () => device.promise },
    }
  )
  const request = service.recordProductAnalyticsConsent('allowed', controller.signal)
  const rejected = assert.rejects(request, (error) => error === reason)
  controller.abort(reason)
  device.resolve('11111111-1111-4111-8111-111111111111')
  await rejected
  await assert.rejects(
    service.recordProductAnalyticsConsent('declined', controller.signal),
    (error) => error === reason
  )
})

void test('consent cancellation is forwarded to HTTP and stops endpoint fallback', async () => {
  const entered = Promise.withResolvers<void>()
  const controller = new AbortController()
  let calls = 0
  const reason = new Error('application closed')
  const endpoints = testEndpoints('https://cloud.example.com/api')
  const service = createService(
    async () => null,
    async (options) => {
      calls++
      assert.equal(options.signal, controller.signal)
      assert.equal((options.body as { decision: string }).decision, 'declined')
      entered.resolve()
      await new Promise((_resolve, reject) =>
        options.signal!.addEventListener(
          'abort',
          () => reject(new AppError('NETWORK', 'aborted transport')),
          { once: true }
        )
      )
    },
    fetch,
    {
      endpoint: {
        ...endpoints,
        candidates: async () => ['https://first.example.com/api', 'https://second.example.com/api'],
        markHealthy: () => assert.fail('cancelled route marked healthy'),
      },
    }
  )
  const request = service.recordProductAnalyticsConsent('declined', controller.signal)
  const rejected = assert.rejects(request, (error) => error === reason)
  await entered.promise
  controller.abort(reason)
  await rejected
  assert.equal(calls, 1)
})

for (const stage of ['device', 'routing']) {
  void test(`analytics respects a revoked choice while awaiting ${stage}`, async () => {
    const originalNow = Date.now
    let now = originalNow()
    Date.now = () => now
    try {
      let ready = true
      const entered = Promise.withResolvers<void>()
      const released = Promise.withResolvers<void>()
      const wait = async () => {
        entered.resolve()
        await released.promise
      }
      const endpoint = testEndpoints('https://cloud.example.com/api')
      const tokens = createTokenStore(async () => null)
      let requests = 0
      const service = createService(
        async () => null,
        async () => {
          requests++
          return { recorded: true }
        },
        fetch,
        {
          isActivelyUsed: () => true,
          isProductAnalyticsEnabled: () => true,
          isProductAnalyticsReady: () => ready,
          tokens: {
            ...tokens,
            getDeviceId: async () => {
              if (stage === 'device') await wait()
              return tokens.getDeviceId()
            },
          },
          endpoint: {
            ...endpoint,
            candidates: async () => {
              if (stage === 'routing') await wait()
              return ['https://cloud.example.com/api']
            },
          },
        }
      )
      now += 90_000
      const flushed = service.flushProductAnalytics()
      await entered.promise
      ready = false
      released.resolve()
      await flushed
      assert.equal(requests, 0)
    } finally {
      Date.now = originalNow
    }
  })
}
