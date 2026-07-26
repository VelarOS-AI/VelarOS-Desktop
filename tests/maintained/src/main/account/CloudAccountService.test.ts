import assert from 'node:assert/strict'
import os from 'node:os'
import { CloudAccountSnapshot, CloudPasswordSession } from '@velaros/ipc'
import { describe, test } from 'node:test'

import type { CloudAccountBenefitsSnapshot } from '@velaros/ipc'
import { AppError } from '@velaros-ai/core/error'

import { CloudAccountService } from '../../../../../apps/desktop/src/main/account/CloudAccountService'
import { CloudSessionAccess } from '../../../../../apps/desktop/src/main/account/CloudSessionAccess'
import type {
  HttpClient,
  JsonRequestOptions,
} from '../../../../../apps/desktop/src/main/storage/core/HttpClient'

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
  },
  software: {
    offerLabel: 'VelarOS Annual',
    billingInterval: 'year',
    accessKind: 'subscription',
    status: 'active',
  },
  features: {
    workbenchEditor: true,
    pluginMarketplace: true,
    experimentalFeatures: false,
    webAgentBridge: false,
  },
  api: {
    currency: 'USD',
    included: { remainingMicros: 0 },
    purchased: { remainingMicros: 0 },
    promotional: { remainingMicros: 0 },
    totalRemainingMicros: 0,
  },
  links: {
    manageSubscription: 'https://velaros.example.com/account',
    topUpApiBalance: 'https://velaros.example.com/account',
  },
  updatedAt: '2026-07-15T00:00:00.000Z',
}

const Benefits: CloudAccountBenefitsSnapshot = {
  referral: {
    code: 'VELAR',
    inviteUrl: 'https://velaros.example.com/invite/VELAR',
    registeredCount: 0,
    purchasedCount: 0,
    rewardedDays: 0,
    maxRewardedInvites: 10,
    remainingRewardSlots: 10,
    registrationRewardDays: 1,
    purchaseRewardDays: 7,
  },
  updatedAt: '2026-07-15T00:00:00.000Z',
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

function createHttp(
  request: (options: JsonRequestOptions) => Promise<unknown>
): Pick<HttpClient, 'postJson' | 'requestJson'> {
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
  fetchImpl: typeof fetch = fetch
): CloudAccountService {
  return new CloudAccountService(
    'https://cloud.example.com/api',
    'https://velaros.example.com',
    createHttp(request),
    createTokenStore(load),
    async () => undefined,
    fetchImpl,
    () => undefined,
    new CloudSessionAccess()
  )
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

  void test('shares the initial Safe Storage read across different authorized requests', async () => {
    const sessionLoad = deferred<Nullable<CloudPasswordSession>>()
    let sessionLoadCount = 0
    const requestedPaths: string[] = []
    const service = createService(
      () => {
        sessionLoadCount += 1
        return sessionLoad.promise
      },
      async (options) => {
        const path = new URL(options.url).pathname.replace(/^\/api/u, '')
        requestedPaths.push(path)
        return path === '/v1/account/benefits' ? Benefits : Snapshot
      }
    )

    const snapshot = service.getSnapshot()
    const benefits = service.getBenefits()

    await nextTurn()
    assert.equal(sessionLoadCount, 1)

    sessionLoad.resolve(Session)
    assert.deepEqual(await snapshot, Snapshot)
    assert.deepEqual(await benefits, Benefits)
    assert.deepEqual(requestedPaths.toSorted(), ['/v1/account/benefits', '/v1/account/usage'])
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
      deviceName: os
        .hostname()
        .replace(/\.(local|lan|home)$/iu, '')
        .trim()
        .slice(0, 120),
      devicePlatform:
        ({ darwin: 'macOS', win32: 'Windows', linux: 'Linux' } as Record<string, string>)[
          process.platform
        ] ?? process.platform,
    })
    assert.equal(signOut?.headers?.['X-VelarOS-Device-Id'], '11111111-1111-4111-8111-111111111111')
    assert.equal(signOut?.headers?.Authorization, `Bearer ${Session.accessToken}`)
    assert.deepEqual(signOut?.body, { refreshToken: Session.refreshToken })
  })

  void test('opens website device management without requiring a local session', async () => {
    const opened: string[] = []
    const service = new CloudAccountService(
      'https://cloud.example.com/api',
      'https://velaros.example.com',
      createHttp(async () => {
        throw new Error('device management must not load an account snapshot')
      }),
      createTokenStore(async () => null),
      async (url) => {
        opened.push(url)
      },
      fetch,
      () => undefined,
      new CloudSessionAccess()
    )

    await service.openAccountPage('manageDevices')
    assert.deepEqual(opened, ['https://velaros.example.com/account/devices'])
  })

  void test('clears a same-device replaced session and preserves its reason for the next account check', async () => {
    let clearCount = 0
    const service = new CloudAccountService(
      'https://cloud.example.com/api',
      'https://velaros.example.com',
      createHttp(async (options) => {
        if (options.url.endsWith('/v1/auth/session/logout')) return { signedOut: true }
        throw new AppError('SESSION_REPLACED', '此账号已在另一台设备登录。')
      }),
      {
        ...createTokenStore(async () => Session),
        clear: async (): Promise<void> => {
          clearCount += 1
        },
      },
      async () => undefined,
      fetch,
      () => undefined,
      new CloudSessionAccess()
    )
    const invalidated: string[] = []
    service.subscribeSessionInvalidated((event) => invalidated.push(event.reason))

    await assert.rejects(service.getSnapshot(), { code: 'SESSION_REPLACED' })
    assert.equal(clearCount, 1)
    assert.deepEqual(invalidated, ['session-replaced'])
    await assert.rejects(service.getBenefits(), { code: 'SESSION_REPLACED' })
    await assert.rejects(service.getBenefits(), { code: 'AUTH' })
  })

  void test('publishes a manual device revocation before returning to sign-in', async () => {
    let clearCount = 0
    const service = new CloudAccountService(
      'https://cloud.example.com/api',
      'https://velaros.example.com',
      createHttp(async (options) => {
        if (options.url.endsWith('/v1/auth/session/logout')) return { signedOut: true }
        throw new AppError('DEVICE_REVOKED', '此设备已从账号中下线。')
      }),
      {
        ...createTokenStore(async () => Session),
        clear: async (): Promise<void> => {
          clearCount += 1
        },
      },
      async () => undefined,
      fetch,
      () => undefined,
      new CloudSessionAccess()
    )
    const invalidated: string[] = []
    service.subscribeSessionInvalidated((event) => invalidated.push(event.reason))

    await assert.rejects(service.getSnapshot(), { code: 'DEVICE_REVOKED' })
    assert.equal(clearCount, 1)
    assert.deepEqual(invalidated, ['device-revoked'])
    await assert.rejects(service.getBenefits(), { code: 'DEVICE_REVOKED' })
    await assert.rejects(service.getBenefits(), { code: 'AUTH' })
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
      if (url.startsWith('https://cloud.example.com/api/')) {
        return new Response(null, {
          status: 302,
          headers: {
            Location: 'https://release-assets.githubusercontent.com/velaros/update.zip',
          },
        })
      }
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
