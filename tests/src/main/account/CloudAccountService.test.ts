import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, test } from 'node:test'

import {
  type CloudAccountRewardsSnapshot,
  type CloudAccountSnapshot,
  type CloudPasswordSession,
} from '@velaros/ipc'
import JSZip from 'jszip'

import { Log } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import { createMemoryTransport } from '@velaros-ai/velaros/core/logger'

import { resolveVelarOSWebsiteOrigin } from '@shared/VelarOSOfficialWebsite'
import type { CloudAccountServiceOptions } from '@main/application/services/CloudAccountService'
import type { CloudEndpointResolverApi } from '@main/application/services/CloudEndpointResolver'
import { createProductAnalyticsMetrics } from '@main/application/state/ProductAnalyticsMetrics'
import { assemblePublicApi } from '@main/bootstrap/assembly/PublicApiAssembly'
import { prepareFeedbackSubmission } from '@main/domain/rules/FeedbackEvidence'
import type { CloudOfflineRuntimeCache } from '@main/domain/types/AccountTypes'

import { createSessionAccess } from '../../../../src/main/application/runtime/SessionAccess'
import { CloudAccountService } from '../../../../src/main/application/services/CloudAccountService'
import { CloudAccountLocalStore } from '../../../../src/main/application/state/CloudAccountLocalStore'
import { CloudSessionState } from '../../../../src/main/application/state/CloudSessionState'
import { SharedCloudAccountStore } from '../../../../src/main/application/state/SharedCloudAccountStore'
import type {
  HttpClientApi,
  JsonRequestOptions,
} from '../../../../src/main/infrastructure/HttpClient'
import { createPersonTemplateFixture } from '../../../fixtures/personTemplate'

import { AccountTestDeviceId, accountRuntime } from './accountRuntime.fixture'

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
    saveIfCurrent: async (session: CloudPasswordSession, expected: string): Promise<boolean> => {
      const current = await load()
      return current?.refreshToken === expected && current.account.id === session.account.id
    },
    clear: async (): Promise<boolean> => true,
    loadOfflineRuntime: async () => null,
    saveOfflineRuntime: async () => undefined,
    consumeOfflineActiveSeconds: async () => undefined,
    loadProductAnalyticsLastAttemptAt: async () => null,
    saveProductAnalyticsLastAttemptAt: async () => undefined,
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
    sessionAccess: createSessionAccess(),
    productAnalytics: { appVersion: 'test', platform: 'other', arch: 'test' },
    readDeviceMetadata: () => ({ deviceName: 'Test device', devicePlatform: 'test' }),
    prepareFeedback: prepareFeedbackSubmission,
    metrics: createProductAnalyticsMetrics(),
    ...overrides,
  })
}

void test('停用人才库会取消当前 HTTP 请求并停止备用目录请求', async () => {
  const entered = Promise.withResolvers<void>()
  const controller = new AbortController()
  const requests: string[] = []
  const service = createService(
    async () => assert.fail('公开目录无需登录'),
    async ({ url, signal }) => {
      requests.push(url)
      assert.equal(signal, controller.signal)
      entered.resolve()
      return new Promise((_resolve, reject) =>
        signal!.addEventListener('abort', () => reject(new AppError('NETWORK', 'aborted')), {
          once: true,
        })
      )
    },
    fetch,
    {
      endpoint: {
        ...testEndpoints('https://cloud.example.com/api'),
        candidates: async () => ['https://first.example/api', 'https://second.example/api'],
      },
    }
  )
  const reason = new AppError('FORBIDDEN', '人才库已停用')
  const rejected = assert.rejects(
    service.listPersonTemplates(controller.signal),
    (e) => e === reason
  )
  await entered.promise
  controller.abort(reason)
  await rejected
  await assert.rejects(service.listPersonTemplates(controller.signal), (e) => e === reason)
  assert.deepEqual(requests, ['https://first.example/api/v1/people/templates'])
})

void test('server talent catalog uses the public Cloud route without loading credentials and validates every profile', async () => {
  const template = createPersonTemplateFixture()
  let response: unknown = { schemaVersion: 3, templates: [template] }
  const requests: JsonRequestOptions[] = []
  const service = createService(
    async () => {
      throw new Error('Public talent reads must not load credentials')
    },
    async (request) => {
      requests.push(request)
      return response
    }
  )
  const templates = await service.listPersonTemplates()
  assert.deepEqual(templates, [template])
  assert.equal(requests[0].url, 'https://cloud.example.com/api/v1/people/templates')
  assert.equal(requests[0].headers?.Authorization, undefined)
  assert(Object.isFrozen(templates[0].configuration))
  assert(Object.isFrozen(templates[0].categoryPath))
  for (const invalid of [
    { schemaVersion: 1, templates: [template] },
    { schemaVersion: 3, templates: [template, template] },
    { schemaVersion: 3, templates: [{ ...template, portrait: 18 }] },
    { schemaVersion: 3, templates: [{ ...template, portrait: 'https://example.org/image.png' }] },
    { schemaVersion: 3, templates: [{ ...template, suggestedName: '  ' }] },
    { schemaVersion: 3, templates: [{ ...template, origin: 'system' }] },
    {
      schemaVersion: 3,
      templates: [{ ...template, configuration: { ...template.configuration, instructions: '' } }],
    },
  ]) {
    response = invalid
    await assert.rejects(
      service.listPersonTemplates(),
      (error) => error instanceof AppError && error.code === 'VALIDATION'
    )
  }
  const withoutPhoto = { ...template, name: '服务端新岗位', id: crypto.randomUUID() }
  delete withoutPhoto.portrait
  response = { schemaVersion: 3, templates: [template, withoutPhoto] }
  assert.deepEqual(await service.listPersonTemplates(), [template, withoutPhoto])
  response = { schemaVersion: 3, templates: [] }
  assert.deepEqual(await service.listPersonTemplates(), [])
})

async function nextTurn(): Promise<void> {
  await new Promise<void>((resolve) => setImmediate(resolve))
}

for (const scenario of ['read-account', 'read-family', 'rejected-refresh', 'lost-refresh-write']) {
  void test(`shared identity change during ${scenario} invalidates old execution leases`, async () => {
    let stored = Session
    const replacement = {
      ...Session,
      account: {
        ...Session.account,
        id: scenario === 'read-family' ? Session.account.id : 'account-2',
      },
      sessionFamilyId: 'family-2',
      accessToken: 'replacement-access',
      refreshToken: 'replacement-refresh',
    }
    const access = createSessionAccess()
    let closed = 0
    let snapshotsCleared = 0
    const service = createService(
      async () => stored,
      async (options) => {
        if (options.url.endsWith('/v1/auth/session/refresh')) {
          stored = replacement
          if (scenario === 'rejected-refresh') throw new AppError('AUTH', 'replaced')
          assert.equal(scenario, 'lost-refresh-write')
          return {
            ...Session,
            accessToken: 'old-account-refresh',
            refreshToken: 'old-account-next',
          }
        }
        assert(options.url.endsWith('/v1/account/runtime'))
        return accountRuntime(
          { ...Snapshot, account: { ...Snapshot.account, ...stored.account } },
          stored
        )
      },
      fetch,
      {
        sessionAccess: access,
        onAccountSnapshot: (snapshot) => {
          if (!snapshot) snapshotsCleared++
        },
        tokens: { ...createTokenStore(async () => stored), saveIfCurrent: async () => false },
      }
    )
    const ended: unknown[] = []
    const releaseEnded = service.subscribeSessionEnded(() =>
      ended.push(service.getAccountSession())
    )
    await service.getSnapshot()
    const oldLease = access.createLease()
    const unsubscribe = access.subscribe(async (authenticated) => {
      if (!authenticated) {
        await nextTurn()
        closed++
      }
    })
    try {
      stored = scenario.startsWith('read-')
        ? replacement
        : { ...Session, accessExpiresAt: '2000-01-01T00:00:00.000Z' }
      const outcome = await service.getSnapshot().then(
        (value) => ({ value }),
        (error: unknown) => ({ error })
      )
      assert.equal(access.authenticated, false)
      assert.throws(
        () => oldLease.assertCurrent(),
        (error) => error instanceof AppError
      )
      assert.equal(closed, 1)
      assert.equal(snapshotsCleared, 1)
      assert.deepEqual(ended, [null])
      assert('error' in outcome && outcome.error instanceof AppError)
      assert.equal(outcome.error.code, 'STALE_SESSION')
      assert.equal((await service.getSnapshot()).account.id, replacement.account.id)
      assert.deepEqual(service.getAccountSession(), {
        accountId: replacement.account.id,
        sessionFamilyId: replacement.sessionFamilyId,
      })
      access.createLease().assertCurrent()
      assert.throws(
        () => oldLease.assertCurrent(),
        (error) => error instanceof AppError
      )
    } finally {
      unsubscribe()
      releaseEnded()
    }
  })
}

void test('same-account same-family credential rotation preserves the active execution lease', async () => {
  let stored = Session
  const access = createSessionAccess()
  const service = createService(
    async () => stored,
    async () => accountRuntime(Snapshot, Session),
    fetch,
    {
      sessionAccess: access,
    }
  )
  await service.getSnapshot()
  const lease = access.createLease()
  const identity = service.getAccountSession()
  let ended = 0
  service.subscribeSessionEnded(() => {
    ended++
  })
  stored = { ...Session, accessToken: 'rotated-access', refreshToken: 'rotated-refresh' }
  await service.getSnapshot()
  lease.assertCurrent()
  assert.deepEqual(service.getAccountSession(), identity)
  assert.equal(ended, 0)
})

void test('开放 API 重启后等待账号核验，有效离线会话可恢复授权，退出立即使旧凭据失效', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'velaros-public-api-account-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  let stored: Nullable<CloudPasswordSession> = Session
  let cache: Nullable<CloudOfflineRuntimeCache> = null
  let online = true
  let blockDevice = false
  const readingDevice = Promise.withResolvers<void>()
  const deviceReady = Promise.withResolvers<void>()
  const load = async () => stored
  const tokens = {
    ...createTokenStore(load),
    async getDeviceId() {
      if (blockDevice) {
        readingDevice.resolve()
        await deviceReady.promise
      }
      return AccountTestDeviceId
    },
    async save(value: CloudPasswordSession) {
      stored = value
    },
    async clear() {
      stored = null
      cache = null
      return true
    },
    loadOfflineRuntime: async () => cache,
    async saveOfflineRuntime(value: CloudOfflineRuntimeCache) {
      cache = value
    },
  }
  const boot = async (resourceRoot = root) => {
    const cloud = createService(
      load,
      async ({ url }) => {
        if (url.endsWith('/v1/auth/password/session')) return Session
        if (url.endsWith('/v1/auth/session/logout')) return {}
        assert(url.endsWith('/v1/account/runtime'))
        if (!online) throw new AppError('NETWORK', 'offline')
        return accountRuntime(Snapshot, Session)
      },
      fetch,
      { tokens }
    )
    const { publicApi, publicApiGrants } = assemblePublicApi({
      grantsPath: join(root, 'public-api-grants.json'),
      resourceRoot,
      getAccountSession: () => cloud.getAccountSession(),
      featureAccess: { isEnabled: () => true },
      scheduledTasks: {
        list: async () => ({ tasks: [], runs: [] }),
        command: async () => {},
        ownsTask: () => false,
      },
      port: 0,
    })
    const release = cloud.subscribeSessionEnded(() => publicApiGrants.clearSession())
    const close = async () => {
      release()
      await publicApi.stop()
    }
    t.after(close)
    const endpoint = await publicApi.start()
    const status = async (token: string) => {
      const response = await fetch(`${endpoint}/v1/capabilities`, {
        headers: { Authorization: `Bearer ${token}`, Connection: 'close' },
      })
      await response.text()
      return response.status
    }
    return { cloud, close, status, grants: publicApiGrants }
  }
  const first = await boot()
  await first.cloud.getSnapshot()
  const { token } = first.grants.issue({
    appId: 'local-app',
    name: '本机应用',
    scopes: ['capabilities:read'],
  })
  assert.equal(await first.status(token), 200)
  await first.close()

  const second = await boot()
  assert.equal(await second.status(token), 401)
  online = false
  assert.equal((await second.cloud.getSnapshot()).runtime?.connection, 'offline-grace')
  assert.equal(await second.status(token), 200)
  blockDevice = true
  const logout = second.cloud.signOut()
  try {
    assert.equal(second.cloud.getAccountSession(), null)
    await readingDevice.promise
    assert.equal(await second.status(token), 401)
  } finally {
    blockDevice = false
    deviceReady.resolve()
    await logout
  }
  online = true
  await second.cloud.signIn(Session.account.email, 'password')
  assert.deepEqual(second.cloud.getAccountSession(), {
    accountId: Session.account.id,
    sessionFamilyId: Session.sessionFamilyId,
  })
  assert.equal(await second.status(token), 401)
  const { token: reissued } = second.grants.issue({
    appId: 'local-app',
    name: '本机应用',
    scopes: ['capabilities:read'],
  })
  await second.close()
  const other = await boot(await mkdtemp(join(root, 'other-root-')))
  await other.cloud.getSnapshot()
  assert.equal(await other.status(reissued), 401)
})

void test('logout during shared identity cleanup prevents the adopted account from reopening', async () => {
  let stored: Nullable<CloudPasswordSession> = Session
  const access = createSessionAccess()
  const entered = deferred<void>()
  const release = deferred<void>()
  const service = createService(
    async () => stored,
    async () => accountRuntime(Snapshot, Session),
    fetch,
    {
      sessionAccess: access,
      tokens: {
        ...createTokenStore(async () => stored),
        clear: async () => {
          stored = null
          return true
        },
      },
    }
  )
  await service.getSnapshot()
  const lease = access.createLease()
  const unsubscribe = access.subscribe(async (authenticated) => {
    if (!authenticated) {
      entered.resolve()
      await release.promise
    }
  })
  try {
    stored = { ...Session, account: { ...Session.account, id: 'account-2' } }
    const failed = assert.rejects(
      service.getSnapshot(),
      (error) => error instanceof AppError && error.code === 'STALE_SESSION'
    )
    await entered.promise
    const logout = service.signOut()
    release.resolve()
    await Promise.all([failed, logout])
    assert.equal(stored, null)
    assert.throws(
      () => lease.assertCurrent(),
      (error) => error instanceof AppError
    )
    await assert.rejects(
      service.getSnapshot(),
      (error) => error instanceof AppError && error.code === 'AUTH'
    )
  } finally {
    release.resolve()
    unsubscribe()
  }
})

void test('a delayed old-account snapshot cannot reactivate access after a shared identity change', async () => {
  let stored = Session
  let delaySnapshot = false
  const entered = deferred<void>()
  const release = deferred<void>()
  const access = createSessionAccess()
  const displayed: Array<Nullable<string>> = []
  const service = createService(
    async () => stored,
    async (options) => {
      assert(options.url.endsWith('/v1/account/runtime'))
      const snapshot = { ...Snapshot, account: { ...Snapshot.account, ...stored.account } }
      const response = accountRuntime(snapshot, stored)
      if (delaySnapshot && snapshot.account.id === Session.account.id) {
        entered.resolve()
        await release.promise
      }
      return response
    },
    fetch,
    {
      sessionAccess: access,
      onAccountSnapshot: (snapshot) => displayed.push(snapshot?.account.id ?? null),
    }
  )
  await service.getSnapshot()
  const lease = access.createLease()
  delaySnapshot = true
  const failed = assert.rejects(
    service.getSnapshot(),
    (error) => error instanceof AppError && error.code === 'STALE_SESSION'
  )
  try {
    await entered.promise
    stored = { ...Session, account: { ...Session.account, id: 'account-2' } }
    await assert.rejects(
      service.getRewards(),
      (error) => error instanceof AppError && error.code === 'STALE_SESSION'
    )
    release.resolve()
    await failed
    assert.equal(access.authenticated, false)
    await service.getSnapshot()
    assert.deepEqual(displayed, [Session.account.id, null, 'account-2'])
    access.assertAuthenticated()
    assert.throws(
      () => lease.assertCurrent(),
      (error) => error instanceof AppError
    )
  } finally {
    release.resolve()
  }
})

void test('a rejected refresh cannot sign out the newer shared session saved by another instance', async () => {
  const entered = deferred<void>()
  const release = deferred<void>()
  let stored: Nullable<CloudPasswordSession> = {
    ...Session,
    accessExpiresAt: '2000-01-01T00:00:00.000Z',
  }
  const refreshed = { ...Session, accessToken: 'rotated-access', refreshToken: 'rotated-refresh' }
  let cleared = 0
  let loggedOut = 0
  const service = createService(
    async () => stored,
    async (options) => {
      if (options.url.endsWith('/v1/auth/session/refresh')) {
        entered.resolve()
        await release.promise
        throw new AppError('AUTH', 'The old refresh token was rotated')
      }
      if (options.url.endsWith('/v1/auth/session/logout')) {
        loggedOut++
        return {}
      }
      assert(options.url.endsWith('/v1/account/rewards'))
      assert.equal(options.headers?.Authorization, 'Bearer rotated-access')
      return Rewards
    },
    fetch,
    {
      tokens: {
        ...createTokenStore(async () => stored),
        clear: async () => {
          cleared++
          stored = null
          return true
        },
      },
    }
  )
  const request = service.getRewards()
  const observed = request.then(
    (value) => ({ value }),
    (error) => ({ error })
  )
  await entered.promise
  stored = refreshed
  release.resolve()
  const outcome = await observed
  assert.equal(cleared, 0)
  assert.equal(loggedOut, 0)
  assert.equal(stored, refreshed)
  assert.deepEqual(outcome, { value: Rewards })
})

void test('a current rejected refresh still clears the invalid session', async () => {
  let stored: Nullable<CloudPasswordSession> = {
    ...Session,
    accessExpiresAt: '2000-01-01T00:00:00.000Z',
  }
  let cleared = 0
  const service = createService(
    async () => stored,
    async (options) => {
      if (options.url.endsWith('/v1/auth/session/refresh')) throw new AppError('AUTH', 'expired')
      assert(options.url.endsWith('/v1/auth/session/logout'))
      return {}
    },
    fetch,
    {
      tokens: {
        ...createTokenStore(async () => stored),
        clear: async () => {
          cleared++
          stored = null
          return true
        },
      },
    }
  )
  await assert.rejects(
    service.getRewards(),
    (error) => error instanceof AppError && error.code === 'AUTH'
  )
  assert.equal(cleared, 1)
  assert.equal(stored, null)
})

for (const storageFailures of [1, 2]) {
  void test(`a rotated credential survives ${storageFailures} failed disk commits without reusing its old refresh token`, async () => {
    let stored: Nullable<CloudPasswordSession> = {
      ...Session,
      accessExpiresAt: '2000-01-01T00:00:00.000Z',
    }
    const rotated = { ...Session, accessToken: 'rotated-access', refreshToken: 'rotated-refresh' }
    const access = createSessionAccess()
    access.setAuthenticated(true)
    const lease = access.createLease()
    let networkRefreshes = 0
    let writes = 0
    let cleared = 0
    const diskError = Object.assign(new Error('temporary rename failure'), { code: 'EPERM' })
    const service = createService(
      async () => stored,
      async (options) => {
        if (options.url.endsWith('/v1/auth/session/refresh')) {
          if (++networkRefreshes > 1) throw new AppError('AUTH', 'old refresh was already rotated')
          return rotated
        }
        assert(options.url.endsWith('/v1/account/rewards'))
        assert.equal(options.headers?.Authorization, 'Bearer rotated-access')
        return Rewards
      },
      fetch,
      {
        sessionAccess: access,
        tokens: {
          ...createTokenStore(async () => stored),
          saveIfCurrent: async (session, expected) => {
            assert.equal(expected, Session.refreshToken)
            if (++writes <= storageFailures) throw diskError
            if (stored?.refreshToken !== expected) return false
            stored = session
            return true
          },
          clear: async () => {
            cleared++
            stored = null
            return true
          },
        },
      }
    )
    for (let i = 0; i < storageFailures; i++) {
      await assert.rejects(service.getRewards(), (error) => error === diskError)
      lease.assertCurrent()
    }
    assert.deepEqual(await service.getRewards(), Rewards)
    assert.equal(networkRefreshes, 1)
    assert.equal(writes, storageFailures + 1)
    assert.equal(cleared, 0)
    assert.equal(stored, rotated)
    lease.assertCurrent()
  })
}

for (const change of ['rotation', 'account', 'family', 'logout']) {
  void test(`a failed renewal commit cannot overwrite a shared ${change}`, async () => {
    let stored: Nullable<CloudPasswordSession> = {
      ...Session,
      accessExpiresAt: '2000-01-01T00:00:00.000Z',
    }
    const pending = { ...Session, accessToken: 'pending-access', refreshToken: 'pending-refresh' }
    const replacement: Nullable<CloudPasswordSession> =
      change === 'logout'
        ? null
        : {
            ...Session,
            account: {
              ...Session.account,
              id: change === 'account' ? 'other-account' : Session.account.id,
            },
            sessionFamilyId: change === 'family' ? 'other-family' : Session.sessionFamilyId,
            accessToken: 'replacement-access',
            refreshToken: 'replacement-refresh',
          }
    let writes = 0
    let refreshes = 0
    let cleared = 0
    const access = createSessionAccess()
    access.setAuthenticated(true)
    const lease = access.createLease()
    const diskError = Object.assign(new Error('temporary rename failure'), { code: 'EPERM' })
    const service = createService(
      async () => stored,
      async (options) => {
        if (options.url.endsWith('/v1/auth/session/refresh')) {
          refreshes++
          return pending
        }
        assert.equal(options.headers?.Authorization, 'Bearer replacement-access')
        return Rewards
      },
      fetch,
      {
        sessionAccess: access,
        tokens: {
          ...createTokenStore(async () => stored),
          saveIfCurrent: async (session, expected) => {
            if (++writes === 1) throw diskError
            if (stored?.refreshToken !== expected) return false
            stored = session
            return true
          },
          clear: async () => {
            cleared++
            stored = null
            return true
          },
        },
      }
    )
    await assert.rejects(service.getRewards(), (error) => error === diskError)
    stored = replacement
    if (change === 'rotation') {
      assert.deepEqual(await service.getRewards(), Rewards)
      lease.assertCurrent()
    } else {
      await assert.rejects(
        service.getRewards(),
        (error) => error instanceof AppError && error.code === 'STALE_SESSION'
      )
      if (change !== 'logout') assert.throws(() => lease.assertCurrent())
    }
    assert.equal(stored, replacement)
    assert.equal(refreshes, 1)
    assert.equal(cleared, 0)
    assert.equal(writes, change === 'logout' ? 2 : 1)
  })
}

void test('logout during a pending credential commit cannot revive the old session', async () => {
  let stored: Nullable<CloudPasswordSession> = {
    ...Session,
    accessExpiresAt: '2000-01-01T00:00:00.000Z',
  }
  const rotated = { ...Session, accessToken: 'pending-access', refreshToken: 'pending-refresh' }
  const entered = deferred<void>()
  const release = deferred<void>()
  let writes = 0
  const access = createSessionAccess()
  access.setAuthenticated(true)
  const lease = access.createLease()
  const diskError = Object.assign(new Error('temporary rename failure'), { code: 'EPERM' })
  const service = createService(
    async () => stored,
    async (options) => {
      if (options.url.endsWith('/v1/auth/session/refresh')) return rotated
      assert(options.url.endsWith('/v1/auth/session/logout'))
      return {}
    },
    fetch,
    {
      sessionAccess: access,
      tokens: {
        ...createTokenStore(async () => stored),
        saveIfCurrent: async (session, expected) => {
          if (++writes === 1) throw diskError
          entered.resolve()
          await release.promise
          if (stored?.refreshToken !== expected) return false
          stored = session
          return true
        },
        clear: async () => {
          stored = null
          return true
        },
      },
    }
  )
  await assert.rejects(service.getRewards(), (error) => error === diskError)
  const retry = assert.rejects(
    service.getRewards(),
    (error) => error instanceof AppError && error.code === 'STALE_SESSION'
  )
  await entered.promise
  const logout = service.signOut()
  release.resolve()
  await Promise.all([retry, logout])
  assert.equal(stored, null)
  assert.throws(() => lease.assertCurrent())
  await assert.rejects(
    service.getRewards(),
    (error) => error instanceof AppError && error.code === 'AUTH'
  )
  assert.equal(writes, 2)
})

void test('an older request AUTH failure commits pending rotated credentials before deciding whether to clear', async () => {
  let stored: Nullable<CloudPasswordSession> = Session
  const entered = deferred<void>()
  const release = deferred<void>()
  const rotated = { ...Session, accessToken: 'pending-access', refreshToken: 'pending-refresh' }
  const access = createSessionAccess()
  access.setAuthenticated(true)
  const lease = access.createLease()
  let cleared = 0
  let writes = 0
  const diskError = Object.assign(new Error('temporary rename failure'), { code: 'EPERM' })
  const service = createService(
    async () => stored,
    async (options) => {
      if (options.url.endsWith('/v1/auth/session/refresh')) return rotated
      if (options.url.endsWith('/v1/account/rewards')) {
        entered.resolve()
        await release.promise
        throw new AppError('AUTH', 'the request used credentials rotated in another request')
      }
      throw new Error('unexpected account request')
    },
    fetch,
    {
      sessionAccess: access,
      tokens: {
        ...createTokenStore(async () => stored),
        saveIfCurrent: async (session, expected) => {
          if (++writes === 1) throw diskError
          if (stored?.refreshToken !== expected) return false
          stored = session
          return true
        },
        clear: async () => {
          cleared++
          stored = null
          return true
        },
      },
    }
  )
  const older = assert.rejects(
    service.getRewards(),
    (error) => error instanceof AppError && error.code === 'STALE_SESSION'
  )
  await entered.promise
  stored = { ...Session, accessExpiresAt: '2000-01-01T00:00:00.000Z' }
  await assert.rejects(service.getSnapshot(), (error) => error === diskError)
  release.resolve()
  await older
  assert.equal(stored, rotated)
  assert.equal(cleared, 0)
  assert.equal(writes, 2)
  lease.assertCurrent()
})

void test('a renewal between the shared-session check and deletion keeps both instances signed in', async () => {
  const root = await mkdtemp(join(tmpdir(), 'velaros-account-clear-race-'))
  const secureStorage = {
    encryptString: (value: string) => Buffer.from(value),
    decryptString: (value: Buffer) => value.toString(),
  }
  const createStore = (name: string): SharedCloudAccountStore =>
    new SharedCloudAccountStore(
      new CloudAccountLocalStore({
        statePath: join(root, `${name}.bin`),
        secureStorage,
        readMachineIdentifier: async () => null,
      }),
      { productId: 'velaros.desktop', rootDir: join(root, 'shared'), secureStorage }
    )
  const store = createStore('first')
  const other = createStore('second')
  const entered = deferred<void>()
  const release = deferred<void>()
  const rotated = { ...Session, accessToken: 'rotated-access', refreshToken: 'rotated-refresh' }
  let loggedOut = 0
  const access = createSessionAccess()
  access.setAuthenticated(true)
  const service = createService(
    () => store.load(),
    async (options) => {
      if (options.url.endsWith('/v1/auth/session/refresh')) throw new AppError('AUTH', 'rotated')
      if (options.url.endsWith('/v1/auth/session/logout')) {
        loggedOut++
        return {}
      }
      assert(options.url.endsWith('/v1/account/rewards'))
      assert.equal(options.headers?.Authorization, 'Bearer rotated-access')
      return Rewards
    },
    fetch,
    {
      sessionAccess: access,
      tokens: {
        getDeviceId: () => store.getDeviceId(),
        load: () => store.load(),
        save: (value) => store.save(value),
        saveIfCurrent: (session, expected) => store.saveIfCurrent(session, expected),
        loadOfflineRuntime: () => store.loadOfflineRuntime(),
        saveOfflineRuntime: (runtime) => store.saveOfflineRuntime(runtime),
        consumeOfflineActiveSeconds: (seconds) => store.consumeOfflineActiveSeconds(seconds),
        loadProductAnalyticsLastAttemptAt: () => store.loadProductAnalyticsLastAttemptAt(),
        saveProductAnalyticsLastAttemptAt: (timestamp) =>
          store.saveProductAnalyticsLastAttemptAt(timestamp),
        clear: async (expectedSession?: CloudPasswordSession) => {
          entered.resolve()
          await release.promise
          return store.clear(expectedSession)
        },
      },
    }
  )
  try {
    await store.save({ ...Session, accessExpiresAt: '2000-01-01T00:00:00.000Z' })
    const request = service.getRewards().then(
      (value) => ({ value }),
      (error: unknown) => ({ error })
    )
    await entered.promise
    await other.save(rotated)
    release.resolve()
    const result = await request
    assert.deepEqual(await other.load(), rotated)
    assert.deepEqual(result, { value: Rewards })
    assert.equal(loggedOut, 0)
    access.assertAuthenticated()
  } finally {
    release.resolve()
    await rm(root, { recursive: true, force: true })
  }
})

for (const logoutAt of ['before-session-check', 'before-conditional-clear']) {
  void test(`a shared logout ${logoutAt} closes the stale local execution lease`, async () => {
    const root = await mkdtemp(join(tmpdir(), 'velaros-account-already-cleared-'))
    const secureStorage = {
      encryptString: (value: string) => Buffer.from(value),
      decryptString: (value: Buffer) => value.toString(),
    }
    const createStore = (name: string): SharedCloudAccountStore =>
      new SharedCloudAccountStore(
        new CloudAccountLocalStore({
          statePath: join(root, `${name}.bin`),
          secureStorage,
          readMachineIdentifier: async () => null,
        }),
        { productId: 'velaros.desktop', rootDir: join(root, 'shared'), secureStorage }
      )
    const store = createStore('first')
    const other = createStore('second')
    const entered = deferred<void>()
    const release = deferred<void>()
    const access = createSessionAccess()
    access.setAuthenticated(true)
    const lease = access.createLease()
    let closed = 0
    let snapshotsCleared = 0
    let loggedOut = 0
    const unsubscribe = access.subscribe(async (authenticated) => {
      if (!authenticated) {
        await nextTurn()
        closed++
      }
    })
    const service = createService(
      () => store.load(),
      async (options) => {
        if (options.url.endsWith('/v1/auth/session/refresh')) {
          if (logoutAt === 'before-session-check') {
            entered.resolve()
            await release.promise
          }
          throw new AppError('AUTH', 'The shared session was signed out')
        }
        assert(options.url.endsWith('/v1/auth/session/logout'))
        loggedOut++
        return {}
      },
      fetch,
      {
        sessionAccess: access,
        onAccountSnapshot: (snapshot) => {
          assert.equal(snapshot, null)
          snapshotsCleared++
        },
        tokens: {
          getDeviceId: () => store.getDeviceId(),
          load: () => store.load(),
          save: (value) => store.save(value),
          saveIfCurrent: (session, expected) => store.saveIfCurrent(session, expected),
          loadOfflineRuntime: () => store.loadOfflineRuntime(),
          saveOfflineRuntime: (runtime) => store.saveOfflineRuntime(runtime),
          consumeOfflineActiveSeconds: (seconds) => store.consumeOfflineActiveSeconds(seconds),
          loadProductAnalyticsLastAttemptAt: () => store.loadProductAnalyticsLastAttemptAt(),
          saveProductAnalyticsLastAttemptAt: (timestamp) =>
            store.saveProductAnalyticsLastAttemptAt(timestamp),
          clear: async (expectedSession?: CloudPasswordSession) => {
            if (logoutAt === 'before-conditional-clear') {
              entered.resolve()
              await release.promise
            }
            return store.clear(expectedSession)
          },
        },
      }
    )
    try {
      await store.save({ ...Session, accessExpiresAt: '2000-01-01T00:00:00.000Z' })
      const request = service.getRewards().then(
        (value) => ({ value }),
        (error: unknown) => ({ error })
      )
      await entered.promise
      await other.clear()
      release.resolve()
      const result = await request
      assert.equal(access.authenticated, false)
      assert.throws(
        () => lease.assertCurrent(),
        (error) => error instanceof AppError
      )
      assert.equal(closed, 1, 'wait for execution cleanup before returning')
      assert.equal(snapshotsCleared, 1)
      assert.equal(loggedOut, 0, 'another instance already removed the shared session')
      assert.equal(await store.load(), null)
      assert('error' in result && result.error instanceof AppError)
      assert.equal(result.error.code, 'AUTH')
      await other.save({ ...Session, accessToken: 'later-access', refreshToken: 'later-refresh' })
      await assert.rejects(
        service.getRewards(),
        (error) => error instanceof AppError && error.code === 'AUTH'
      )
    } finally {
      release.resolve()
      unsubscribe()
      await rm(root, { recursive: true, force: true })
    }
  })
}

void test('logout during the shared-session check cannot revive a late rotated credential', async () => {
  const entered = deferred<void>()
  const release = deferred<void>()
  const expired = { ...Session, accessExpiresAt: '2000-01-01T00:00:00.000Z' }
  const rotated = { ...Session, accessToken: 'rotated-access', refreshToken: 'rotated-refresh' }
  let reads = 0
  const load = async (): Promise<Nullable<CloudPasswordSession>> => {
    if (++reads === 1) return expired
    entered.resolve()
    await release.promise
    return rotated
  }
  const service = createService(load, async (options) => {
    if (options.url.endsWith('/v1/auth/session/refresh')) throw new AppError('AUTH', 'rotated')
    assert(options.url.endsWith('/v1/auth/session/logout'))
    return {}
  })
  const request = service.getRewards()
  const failed = assert.rejects(
    request,
    (error) => error instanceof AppError && error.code === 'STALE_SESSION'
  )
  await entered.promise
  await service.signOut()
  release.resolve()
  await failed
  await assert.rejects(
    service.getRewards(),
    (error) => error instanceof AppError && error.code === 'AUTH'
  )
  assert.equal(reads, 2, 'logout keeps stored credential loading closed')
})

void describe('CloudAccountService startup request sharing', () => {
  void test('同步完成不重复通知账号变化，真实内容变更和重新登录仍发布', async () => {
    let current = Snapshot
    let reads = 0
    const published: Array<Nullable<CloudAccountSnapshot>> = []
    const service = createService(
      async () => Session,
      async (options) => {
        if (options.url.endsWith('/v1/auth/password/session')) return Session
        if (!options.url.endsWith('/v1/account/runtime')) return {}
        reads += 1
        return accountRuntime(current, Session)
      },
      fetch,
      { onAccountSnapshot: (snapshot) => published.push(snapshot) }
    )

    await service.getSnapshot()
    assert.equal(published.length, 1)
    current = { ...current, updatedAt: '2026-11-11T00:01:00.000Z' }
    const receipt = await service.getSnapshot()
    assert.equal(reads, 2, '仍需完成后台授权同步')
    assert.equal(receipt.updatedAt, current.updatedAt, '读取回执仍返回本次同步结果')
    assert.equal(published.length, 1, '只有同步时间变化时不广播')

    current = { ...current, account: { ...current.account, displayName: '新名称' } }
    await service.getSnapshot()
    assert.equal(published.length, 2)
    current = { ...current, features: { experimentalFeatures: true } }
    await service.getSnapshot()
    assert.equal(published.length, 3)
    current = { ...current, managedModels: [] }
    await service.getSnapshot()
    assert.equal(published.length, 4)

    await service.signOut()
    assert.equal(published.at(-1), null)
    await service.signIn(Session.account.email, 'test-password')
    assert.equal(published.at(-1)?.account.id, Session.account.id, '新登录不能被旧快照去重')
    assert.equal(published.length, 7)
  })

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
        assert.equal(options.url, 'https://cloud.example.com/api/v1/account/runtime')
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

    snapshotRequest.resolve(accountRuntime(Snapshot, Session))
    assert.deepEqual(await mainRefresh, {
      ...Snapshot,
      runtime: { connection: 'online', endpoint: 'https://cloud.example.com/api' },
    })
    assert.deepEqual(await rendererRefresh, {
      ...Snapshot,
      runtime: { connection: 'online', endpoint: 'https://cloud.example.com/api' },
    })
  })

  void test('binds Desktop login and logout to the installation identity', async () => {
    const requests: JsonRequestOptions[] = []
    const service = createService(
      async () => null,
      async (options) => {
        requests.push(options)
        const path = new URL(options.url).pathname.replace(/^\/api/u, '')
        if (path === '/v1/auth/password/session') return Session
        if (path === '/v1/account/runtime') return accountRuntime(Snapshot, Session)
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
      async () => accountRuntime(Snapshot, Session),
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
        return accountRuntime({ ...Snapshot, managedModels: [] }, Session)
      }),
      tokens: createTokenStore(async () => Session),
      openExternal: async () => undefined,
      fetch: (async (): Promise<Response> =>
        new Response('forbidden', { status: 403 })) as typeof fetch,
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
      })
    } finally {
      Date.now = originalNow
    }
  })

  void test('limits product analytics uploads to one successful batch per rolling fifteen minutes across restarts', async () => {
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
      now += 60_000
      await restarted.flushProductAnalytics()
      assert.equal(requests.length, 1)

      for (let index = 0; index < 14; index++) {
        now += 60_000
        await restarted.flushProductAnalytics()
      }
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
          if (path === '/v1/account/runtime') return accountRuntime(Snapshot, Session)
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
      http: createHttp(async () => accountRuntime(internationalSnapshot, Session)),
      tokens: createTokenStore(async () => Session),
      openExternal: async (url) => {
        opened.push(url)
      },
      fetch,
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
      async () => accountRuntime(Snapshot, Session),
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

  for (const change of ['logout', 'account-change']) {
    void test(`feedback prepared for an old session is not uploaded after ${change}`, async () => {
      const entered = Promise.withResolvers<void>()
      const prepared = Promise.withResolvers<FormData>()
      const replacement: CloudPasswordSession = {
        ...Session,
        account: { ...Session.account, id: 'account-2' },
        sessionFamilyId: 'family-2',
        accessToken: 'replacement-access',
        refreshToken: 'replacement-refresh',
      }
      let stored: Nullable<CloudPasswordSession> = Session
      let uploads = 0
      const load = async (): Promise<Nullable<CloudPasswordSession>> => stored
      const service = createService(
        load,
        async (request) => {
          if (request.url.endsWith('/v1/auth/password/session')) return replacement
          if (request.url.endsWith('/v1/auth/session/logout')) return { signedOut: true }
          assert(request.url.endsWith('/v1/account/runtime'))
          assert(stored)
          return accountRuntime(
            { ...Snapshot, account: { ...Snapshot.account, ...stored.account } },
            stored
          )
        },
        (async () => {
          uploads++
          return Response.json({ id: 'unexpected-upload' })
        }) as typeof fetch,
        {
          tokens: {
            ...createTokenStore(load),
            save: async (session) => {
              stored = session
            },
            clear: async () => {
              stored = null
              return true
            },
          },
          prepareFeedback: () => {
            entered.resolve()
            return prepared.promise
          },
        }
      )
      await service.getSnapshot()
      const upload = service.submitFeedback({
        message: 'Prepared for the original account.',
        evidencePackage: {
          name: 'evidence.zip',
          mediaType: 'application/zip',
          bytes: new Uint8Array([1]),
        },
        appVersion: 'test',
        platform: 'test',
      })
      const rejected = assert.rejects(upload, { code: 'STALE_SESSION' })
      await entered.promise
      if (change === 'logout') await service.signOut()
      else
        assert.equal((await service.signIn('other@velaros.cn', 'password')).account.id, 'account-2')
      prepared.resolve(new FormData())
      await rejected
      assert.equal(uploads, 0)
      assert.equal(stored, change === 'logout' ? null : replacement)
      if (change === 'logout') await assert.rejects(service.getSnapshot(), { code: 'AUTH' })
      else assert.equal((await service.getSnapshot()).account.id, 'account-2')
    })
  }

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
        clear: async (): Promise<boolean> => {
          clearCount += 1
          return true
        },
      },
      openExternal: async () => undefined,
      fetch,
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
        clear: async (): Promise<boolean> => {
          clearCount += 1
          return true
        },
      },
      openExternal: async () => undefined,
      fetch,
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

  const updateArtifact = {
    id: 'artifact-1',
    softwareProduct: 'desktop',
    artifactRole: 'update-package',
    format: 'zip',
    version: '0.3.44',
    channel: 'stable',
    platform: 'darwin',
    arch: 'arm64',
    fileName: 'update.zip',
    sha256: 'a'.repeat(64),
    sizeBytes: 12,
    signatureStatus: 'notarized',
    attestationVerified: true,
    isCurrent: true,
    downloadPath: '/v1/releases/download/artifact-1',
  } as const

  void test('recovers a failed release handoff through the exact public asset without credentials', async () => {
    const baseUrl = 'https://cloud.example.com/api'
    for (const failure of ['redirect', 'gateway']) {
      const requests: string[] = []
      const service = createService(
        async () => null,
        async () => ({}),
        (async (url, init) => {
          requests.push(String(url))
          assert.equal(init?.credentials, 'omit')
          assert.equal(init?.redirect, 'follow')
          const headers = new Headers(init?.headers)
          assert.equal(headers.has('authorization'), false)
          assert.equal(headers.has('cookie'), false)
          assert.equal(headers.get('range'), 'bytes=5-')
          return new Response('package', { status: 206 })
        }) as typeof fetch,
        {
          fetchArtifact: async () => {
            if (failure === 'redirect') throw new Error('Redirect was cancelled')
            return new Response(null, { status: 502 })
          },
        }
      )
      const result = await service.fetchSoftwareReleaseArtifact(
        { baseUrl, artifact: updateArtifact },
        { headers: { Authorization: 'private', Cookie: 'private', Range: 'bytes=5-' } }
      )
      assert.equal(result.status, 206)
      assert.deepEqual(requests, [
        'https://github.com/VelarOS-AI/VelarOS-Releases/releases/download/desktop-v0.3.44/update.zip',
      ])
    }
  })

  void test('does not recover denied, revoked, cancelled or untrusted updates', async () => {
    let recovered = false
    const baseUrl = 'https://cloud.example.com/api'
    for (const status of [401, 403, 404, 410, 302, 503]) {
      const controller = new AbortController()
      const service = createService(
        async () => null,
        async () => ({}),
        (async () => {
          recovered = true
          return new Response('unexpected')
        }) as typeof fetch,
        {
          fetchArtifact: async () => {
            if (status === 503) controller.abort()
            return new Response(null, {
              status,
              headers: { Location: 'https://invalid.example/file' },
            })
          },
        }
      )
      await assert.rejects(
        service.fetchSoftwareReleaseArtifact(
          { baseUrl, artifact: updateArtifact },
          { signal: controller.signal }
        )
      )
    }
    assert.equal(recovered, false)
  })

  void test('Lite subscribes to the same Cloud release profile it checks for updates', async () => {
    const requests: URL[] = []
    const service = createService(
      async () => assert.fail('Public release access should not load an account'),
      async ({ url }) => {
        requests.push(new URL(url))
        return {
          product: 'desktop',
          profile: 'lite',
          channel: 'stable',
          updatePolicy: 'optional',
          artifacts: [],
        }
      },
      (async (input: string | URL | Request) => {
        requests.push(new URL(input instanceof Request ? input.url : String(input)))
        return new Response('event: release\ndata: {}\n\n', {
          headers: { 'Content-Type': 'text/event-stream' },
        })
      }) as typeof fetch
    )
    const response = await service.openSoftwareReleaseEvents(
      'stable',
      new AbortController().signal,
      'lite'
    )
    assert.equal(await response.text(), 'event: release\ndata: {}\n\n')
    await service.getCurrentSoftwareReleases({
      channel: 'stable',
      profile: 'lite',
      platform: 'linux',
      arch: 'x64',
    })
    assert.deepEqual(
      requests.map((url) => url.pathname),
      ['/api/v1/releases/events', '/api/v1/releases/current']
    )
    for (const url of requests) {
      assert.equal(url.searchParams.get('product'), 'desktop')
      assert.equal(url.searchParams.get('profile'), 'lite')
      assert.equal(url.searchParams.get('channel'), 'stable')
    }
  })

  void test('public preview updates need no account and retain range headers', async () => {
    const requests: JsonRequestOptions[] = []
    const fetchImpl = (async (_input: string | URL | Request, init?: RequestInit) => {
      const headers = new Headers(init?.headers)
      assert.equal(headers.get('range'), 'bytes=5-')
      assert.equal(headers.has('authorization'), false)
      return new Response('body', { status: 206 })
    }) as typeof fetch
    const service = createService(
      async () => {
        throw new Error('public update must not load an account')
      },
      async (options) => {
        requests.push(options)
        return { channel: 'canary', updatePolicy: 'optional', artifacts: [] }
      },
      fetchImpl
    )
    const catalog = await service.getCurrentSoftwareReleases({
      channel: 'canary',
      platform: 'darwin',
      arch: 'arm64',
    })
    assert.equal(requests.length, 1)
    assert.equal(requests[0]?.headers?.Authorization, undefined)
    const result = await service.fetchSoftwareReleaseArtifact(
      { baseUrl: catalog.baseUrl, artifact: { ...updateArtifact, channel: 'canary' } },
      { headers: { Range: 'bytes=5-' } }
    )
    assert.equal(result.status, 206)
  })

  void test('downloads an official plugin without loading an account', async () => {
    const file = 'markitdown-darwin-arm64-1.0.0.tar.gz'
    const cdn = 'https://release-assets.githubusercontent.com/velaros/markitdown'
    const requested: string[] = []
    const controller = new AbortController()
    const service = createService(
      async () => assert.fail('Public plugin download must not load account credentials'),
      async (options) => {
        assert.equal(
          options.url,
          'https://cloud.example.com/api/v1/plugins/manifest.json?desktopVersion=test'
        )
        assert.equal(options.headers?.Authorization, undefined)
        assert.equal(options.signal, controller.signal)
        return { plugins: {} }
      },
      (async (input: string | URL | Request, options?: RequestInit) => {
        const url = String(input)
        requested.push(url)
        assert.equal(options?.credentials, 'omit')
        assert.equal(options?.signal, controller.signal)
        assert.equal(new Headers(options?.headers).has('Authorization'), false)
        return url === cdn
          ? new Response('package')
          : new Response(null, { status: 302, headers: { Location: cdn } })
      }) as typeof fetch
    )
    const manifest = await service.getPluginManifest(controller.signal)
    const artifact = await service.fetchPluginArtifact(
      { baseUrl: manifest.baseUrl, file },
      controller.signal
    )
    assert.equal(await artifact.text(), 'package')
    assert.deepEqual(requested, [
      `https://cloud.example.com/api/v1/plugins/${file}?desktopVersion=test`,
      cdn,
    ])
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
      if (url.startsWith('https://cloud.example.com/api/') && !headers.has('authorization'))
        return new Response(null, { status: 401 })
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
        if (!options.headers?.Authorization) throw new AppError('AUTH', '需要登录')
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
      artifact: { ...updateArtifact, channel: 'canary' },
    })

    assert.equal(response.status, 200)
    assert.equal(jsonRequests[0]?.headers?.Authorization, undefined)
    assert.equal(jsonRequests[1]?.headers?.Authorization, `Bearer ${Session.accessToken}`)
    assert.deepEqual(fetchRequests, [
      { url: 'https://cloud.example.com/api/v1/releases/download/artifact-1', authorization: null },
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
