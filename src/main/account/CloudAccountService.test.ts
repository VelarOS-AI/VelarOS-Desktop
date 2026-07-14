import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { AppError } from '@velaros/core/error'
import type {
  CloudAccountBenefitsSnapshot,
  CloudAccountSnapshot,
  CloudPasswordSession,
} from '@velaros/core/types'

import type { HttpClient, JsonRequestOptions } from '../storage/core/HttpClient'

import { CloudAccountService } from './CloudAccountService'
import { CloudSessionAccess } from './CloudSessionAccess'

const AccountSnapshot: CloudAccountSnapshot = {
  account: {
    id: 'account-1',
    displayName: 'Velar User',
    email: 'user@velaros.cn',
    initials: 'VU',
  },
  software: {
    offerLabel: 'VelarOS Free',
    billingInterval: 'none',
    accessKind: 'none',
    status: 'none',
  },
  features: {
    workbenchEditor: false,
    pluginMarketplace: false,
    experimentalFeatures: false,
  },
  api: {
    currency: 'USD',
    included: { remainingMicros: 0 },
    purchased: { remainingMicros: 0 },
    promotional: { remainingMicros: 0 },
    totalRemainingMicros: 0,
  },
  links: {
    manageSubscription: 'https://velaros.cn/account',
    topUpApiBalance: 'https://velaros.cn/account',
  },
  updatedAt: '2026-07-14T00:00:00.000Z',
}

const BenefitsSnapshot: CloudAccountBenefitsSnapshot = {
  referral: {
    code: 'VELAR',
    inviteUrl: 'https://velaros.cn/register?ref=VELAR',
    registeredCount: 0,
    purchasedCount: 0,
    rewardedDays: 0,
    maxRewardedInvites: 10,
    remainingRewardSlots: 10,
    registrationRewardDays: 7,
    purchaseRewardDays: 14,
  },
  updatedAt: '2026-07-14T00:00:00.000Z',
}

function createSession(overrides: Partial<CloudPasswordSession> = {}): CloudPasswordSession {
  const now = Date.now()
  return {
    account: {
      id: 'account-1',
      displayName: 'Velar User',
      email: 'user@velaros.cn',
    },
    accessToken: 'access-old',
    accessExpiresAt: new Date(now + 30_000).toISOString(),
    refreshToken: 'refresh-old',
    refreshExpiresAt: new Date(now + 30 * 24 * 60 * 60_000).toISOString(),
    ...overrides,
  }
}

class MemorySessionStore {
  public clearCount = 0
  public loadCount = 0
  public saveCount = 0

  public constructor(public session: CloudPasswordSession | null) {}

  public async load(): Promise<CloudPasswordSession | null> {
    this.loadCount += 1
    return this.session
  }

  public async save(session: CloudPasswordSession): Promise<void> {
    this.saveCount += 1
    this.session = session
  }

  public async clear(): Promise<void> {
    this.clearCount += 1
    this.session = null
  }
}

class BlockingClearSessionStore extends MemorySessionStore {
  public readonly clearStarted: Promise<void>
  public releaseClear: () => void = () => undefined
  readonly #markClearStarted: () => void

  public constructor(session: CloudPasswordSession) {
    super(session)
    let markStarted: () => void = () => undefined
    this.clearStarted = new Promise((resolve) => {
      markStarted = resolve
    })
    this.#markClearStarted = markStarted
  }

  public override async clear(): Promise<void> {
    this.clearCount += 1
    this.#markClearStarted()
    await new Promise<void>((resolve) => {
      this.releaseClear = resolve
    })
    this.session = null
  }
}

class RefreshingHttpClient implements Pick<HttpClient, 'postJson' | 'requestJson'> {
  public refreshCount = 0
  public readonly authorizationHeaders: string[] = []
  public refreshFailure: AppError | null = null

  public constructor(private readonly refreshedSession: CloudPasswordSession) {}

  public async postJson<TResponse>(
    url: string,
    _options: Omit<JsonRequestOptions, 'method' | 'url'> = {}
  ): Promise<TResponse> {
    if (!url.endsWith('/v1/auth/session/refresh')) throw new Error(`Unexpected POST ${url}`)
    this.refreshCount += 1
    await Promise.resolve()
    if (this.refreshFailure) throw this.refreshFailure
    return this.refreshedSession as TResponse
  }

  public async requestJson<TResponse>(options: JsonRequestOptions): Promise<TResponse> {
    this.authorizationHeaders.push(options.headers?.Authorization ?? '')
    if (options.url.endsWith('/v1/account/usage')) return AccountSnapshot as TResponse
    if (options.url.endsWith('/v1/account/benefits')) return BenefitsSnapshot as TResponse
    throw new Error(`Unexpected request ${options.url}`)
  }
}

class SnapshotHttpClient implements Pick<HttpClient, 'postJson' | 'requestJson'> {
  public constructor(private readonly snapshot: CloudAccountSnapshot) {}

  public async postJson<TResponse>(url: string): Promise<TResponse> {
    throw new Error(`Unexpected POST ${url}`)
  }

  public async requestJson<TResponse>(options: JsonRequestOptions): Promise<TResponse> {
    if (options.url.endsWith('/v1/account/usage')) return this.snapshot as TResponse
    throw new Error(`Unexpected request ${options.url}`)
  }
}

class ReplacedSessionHttpClient implements Pick<HttpClient, 'postJson' | 'requestJson'> {
  public rejectOldRequest: Nullable<(error: AppError) => void> = null
  public resolveOldRequest: Nullable<(snapshot: CloudAccountSnapshot) => void> = null
  public readonly oldRequestStarted: Promise<void>
  readonly #markOldRequestStarted: () => void

  public constructor(private readonly replacementSession: CloudPasswordSession) {
    let markStarted: () => void = () => undefined
    this.oldRequestStarted = new Promise((resolve) => {
      markStarted = resolve
    })
    this.#markOldRequestStarted = markStarted
  }

  public async postJson<TResponse>(
    url: string,
    _options: Omit<JsonRequestOptions, 'method' | 'url'> = {}
  ): Promise<TResponse> {
    if (!url.endsWith('/v1/auth/password/session')) throw new Error(`Unexpected POST ${url}`)
    return this.replacementSession as TResponse
  }

  public async requestJson<TResponse>(options: JsonRequestOptions): Promise<TResponse> {
    const authorization = options.headers?.Authorization
    if (authorization === 'Bearer access-new') return AccountSnapshot as TResponse
    if (authorization !== 'Bearer access-old') {
      throw new Error(`Unexpected authorization ${authorization ?? '<none>'}`)
    }
    this.#markOldRequestStarted()
    return new Promise<TResponse>((resolve, reject) => {
      this.rejectOldRequest = reject
      this.resolveOldRequest = (snapshot) => resolve(snapshot as TResponse)
    })
  }
}

class ReplacedRefreshHttpClient implements Pick<HttpClient, 'postJson' | 'requestJson'> {
  public rejectOldRefresh: Nullable<(error: AppError) => void> = null
  public resolveOldRefresh: Nullable<(session: CloudPasswordSession) => void> = null
  public readonly oldRefreshStarted: Promise<void>
  readonly #markOldRefreshStarted: () => void

  public constructor(private readonly replacementSession: CloudPasswordSession) {
    let markStarted: () => void = () => undefined
    this.oldRefreshStarted = new Promise((resolve) => {
      markStarted = resolve
    })
    this.#markOldRefreshStarted = markStarted
  }

  public async postJson<TResponse>(
    url: string,
    _options: Omit<JsonRequestOptions, 'method' | 'url'> = {}
  ): Promise<TResponse> {
    if (url.endsWith('/v1/auth/password/session')) return this.replacementSession as TResponse
    if (!url.endsWith('/v1/auth/session/refresh')) throw new Error(`Unexpected POST ${url}`)
    this.#markOldRefreshStarted()
    return new Promise<TResponse>((resolve, reject) => {
      this.rejectOldRefresh = reject
      this.resolveOldRefresh = (session) => resolve(session as TResponse)
    })
  }

  public async requestJson<TResponse>(options: JsonRequestOptions): Promise<TResponse> {
    if (options.headers?.Authorization === 'Bearer access-new') return AccountSnapshot as TResponse
    throw new Error(`Unexpected authorization ${options.headers?.Authorization ?? '<none>'}`)
  }
}

function createService(http: RefreshingHttpClient, store: MemorySessionStore): CloudAccountService {
  return new CloudAccountService(
    'https://velaros.cn/api',
    'https://velaros.cn',
    http,
    store,
    async () => undefined
  )
}

void describe('CloudAccountService session refresh', () => {
  void test('shares one refresh-token rotation across concurrent account requests', async () => {
    const store = new MemorySessionStore(createSession())
    const refreshedSession = createSession({
      accessToken: 'access-new',
      accessExpiresAt: new Date(Date.now() + 15 * 60_000).toISOString(),
      refreshToken: 'refresh-new',
    })
    const http = new RefreshingHttpClient(refreshedSession)
    const service = createService(http, store)

    const [snapshot, benefits] = await Promise.all([service.getSnapshot(), service.getBenefits()])

    assert.deepEqual(snapshot, AccountSnapshot)
    assert.deepEqual(benefits, BenefitsSnapshot)
    assert.equal(http.refreshCount, 1)
    assert.deepEqual(http.authorizationHeaders, ['Bearer access-new', 'Bearer access-new'])
    assert.equal(store.saveCount, 1)
    assert.equal(store.clearCount, 0)
    assert.deepEqual(store.session, refreshedSession)
  })

  void test('keeps the encrypted local session after a temporary refresh outage', async () => {
    const originalSession = createSession()
    const store = new MemorySessionStore(originalSession)
    const http = new RefreshingHttpClient(createSession())
    http.refreshFailure = new AppError('NETWORK', 'temporary outage')
    const service = createService(http, store)

    await assert.rejects(
      service.getSnapshot(),
      (error: unknown) => error instanceof AppError && error.code === 'NETWORK'
    )

    assert.equal(store.clearCount, 0)
    assert.deepEqual(store.session, originalSession)
  })

  void test('clears the encrypted local session when Cloud rejects the refresh token', async () => {
    const store = new MemorySessionStore(createSession())
    const http = new RefreshingHttpClient(createSession())
    http.refreshFailure = new AppError('AUTH', 'session revoked')
    const service = createService(http, store)

    await assert.rejects(
      service.getSnapshot(),
      (error: unknown) => error instanceof AppError && error.code === 'AUTH'
    )

    assert.equal(store.clearCount, 1)
    assert.equal(store.session, null)
  })

  void test('does not let a late 401 from an old request erase a newer explicit login', async () => {
    const oldSession = createSession({
      accessExpiresAt: new Date(Date.now() + 15 * 60_000).toISOString(),
    })
    const replacementSession = createSession({
      accessToken: 'access-new',
      accessExpiresAt: new Date(Date.now() + 15 * 60_000).toISOString(),
      refreshToken: 'refresh-new',
    })
    const store = new MemorySessionStore(oldSession)
    const http = new ReplacedSessionHttpClient(replacementSession)
    const featureAccessEvents: Array<typeof AccountSnapshot.features | null> = []
    const sessionAccess = new CloudSessionAccess()
    sessionAccess.setAuthenticated(true)
    const oldCapabilityLease = sessionAccess.createLease()
    const service = new CloudAccountService(
      'https://velaros.cn/api',
      'https://velaros.cn',
      http,
      store,
      async () => undefined,
      fetch,
      (features) => featureAccessEvents.push(features),
      sessionAccess
    )

    const oldRequest = service.getSnapshot()
    await http.oldRequestStarted
    await service.signIn('user@velaros.cn', 'password')
    http.rejectOldRequest?.(new AppError('AUTH', 'old access token rejected'))

    await assert.rejects(
      oldRequest,
      (error: unknown) => error instanceof AppError && error.code === 'STALE_SESSION'
    )
    assert.equal(store.clearCount, 0)
    assert.deepEqual(store.session, replacementSession)
    assert.deepEqual(featureAccessEvents, [AccountSnapshot.features])
    assert.equal(sessionAccess.authenticated, true)
    assert.throws(
      () => oldCapabilityLease.assertCurrent(),
      (error: unknown) => error instanceof AppError && error.code === 'AUTH'
    )
  })

  void test('does not let a late successful request restore access after explicit sign-out', async () => {
    const oldSession = createSession({
      accessExpiresAt: new Date(Date.now() + 15 * 60_000).toISOString(),
    })
    const store = new MemorySessionStore(oldSession)
    const http = new ReplacedSessionHttpClient(createSession())
    const featureAccessEvents: Array<typeof AccountSnapshot.features | null> = []
    const service = new CloudAccountService(
      'https://velaros.cn/api',
      'https://velaros.cn',
      http,
      store,
      async () => undefined,
      fetch,
      (features) => featureAccessEvents.push(features)
    )

    const oldRequest = service.getSnapshot()
    await http.oldRequestStarted
    await service.signOut()
    http.resolveOldRequest?.(AccountSnapshot)

    await assert.rejects(
      oldRequest,
      (error: unknown) => error instanceof AppError && error.code === 'STALE_SESSION'
    )
    assert.equal(store.clearCount, 1)
    assert.equal(store.session, null)
    assert.deepEqual(featureAccessEvents, [null])
  })

  void test('does not let a late successful request overwrite a newer explicit login', async () => {
    const oldSession = createSession({
      accessExpiresAt: new Date(Date.now() + 15 * 60_000).toISOString(),
    })
    const replacementSession = createSession({
      accessToken: 'access-new',
      accessExpiresAt: new Date(Date.now() + 15 * 60_000).toISOString(),
      refreshToken: 'refresh-new',
    })
    const store = new MemorySessionStore(oldSession)
    const http = new ReplacedSessionHttpClient(replacementSession)
    const featureAccessEvents: Array<typeof AccountSnapshot.features | null> = []
    const service = new CloudAccountService(
      'https://velaros.cn/api',
      'https://velaros.cn',
      http,
      store,
      async () => undefined,
      fetch,
      (features) => featureAccessEvents.push(features)
    )

    const oldRequest = service.getSnapshot()
    await http.oldRequestStarted
    await service.signIn('user@velaros.cn', 'password')
    http.resolveOldRequest?.(AccountSnapshot)

    await assert.rejects(
      oldRequest,
      (error: unknown) => error instanceof AppError && error.code === 'STALE_SESSION'
    )
    assert.equal(store.clearCount, 0)
    assert.deepEqual(store.session, replacementSession)
    assert.deepEqual(featureAccessEvents, [AccountSnapshot.features])
  })

  void test('does not let a rejected old refresh erase a newer explicit login', async () => {
    const replacementSession = createSession({
      accessToken: 'access-new',
      accessExpiresAt: new Date(Date.now() + 15 * 60_000).toISOString(),
      refreshToken: 'refresh-new',
    })
    const store = new MemorySessionStore(createSession())
    const http = new ReplacedRefreshHttpClient(replacementSession)
    const service = new CloudAccountService(
      'https://velaros.cn/api',
      'https://velaros.cn',
      http,
      store,
      async () => undefined
    )

    const oldRequest = service.getSnapshot()
    await http.oldRefreshStarted
    await service.signIn('user@velaros.cn', 'password')
    http.rejectOldRefresh?.(new AppError('AUTH', 'old refresh token rejected'))

    await assert.rejects(
      oldRequest,
      (error: unknown) => error instanceof AppError && error.code === 'STALE_SESSION'
    )
    assert.equal(store.clearCount, 0)
    assert.deepEqual(store.session, replacementSession)
  })

  void test('does not let a successful old refresh overwrite a newer explicit login', async () => {
    const replacementSession = createSession({
      accessToken: 'access-new',
      accessExpiresAt: new Date(Date.now() + 15 * 60_000).toISOString(),
      refreshToken: 'refresh-new',
    })
    const store = new MemorySessionStore(createSession())
    const http = new ReplacedRefreshHttpClient(replacementSession)
    const service = new CloudAccountService(
      'https://velaros.cn/api',
      'https://velaros.cn',
      http,
      store,
      async () => undefined
    )

    const oldRequest = service.getSnapshot()
    await http.oldRefreshStarted
    await service.signIn('user@velaros.cn', 'password')
    http.resolveOldRefresh?.(
      createSession({
        accessToken: 'access-from-old-refresh',
        accessExpiresAt: new Date(Date.now() + 15 * 60_000).toISOString(),
      })
    )

    await assert.rejects(
      oldRequest,
      (error: unknown) => error instanceof AppError && error.code === 'STALE_SESSION'
    )
    assert.equal(store.clearCount, 0)
    assert.deepEqual(store.session, replacementSession)
  })

  void test('waits for persistent sign-out before attempting to reload a local session', async () => {
    const store = new BlockingClearSessionStore(
      createSession({
        accessExpiresAt: new Date(Date.now() + 15 * 60_000).toISOString(),
      })
    )
    const http = new RefreshingHttpClient(createSession())
    const service = createService(http, store)

    const signOut = service.signOut()
    await store.clearStarted
    const snapshot = service.getSnapshot()
    await Promise.resolve()

    assert.equal(store.loadCount, 0)
    store.releaseClear()
    await signOut
    await assert.rejects(
      snapshot,
      (error: unknown) => error instanceof AppError && error.code === 'AUTH'
    )
    assert.equal(store.loadCount, 0)
    assert.equal(store.session, null)
  })
})

void describe('CloudAccountService configured website links', () => {
  void test('builds fixed public pages from the configured international origin', async () => {
    const opened: string[] = []
    const service = new CloudAccountService(
      'https://global.velaros.cn/api',
      'https://global.velaros.cn',
      new SnapshotHttpClient(AccountSnapshot),
      new MemorySessionStore(null),
      async (url) => {
        opened.push(url)
      }
    )

    await service.openWebsitePage('register')
    await service.openWebsitePage('pricing')

    assert.deepEqual(opened, [
      'https://global.velaros.cn/register',
      'https://global.velaros.cn/pricing',
    ])
  })

  void test('opens Cloud account links only when their origin exactly matches configuration', async () => {
    const opened: string[] = []
    const session = createSession({
      accessExpiresAt: new Date(Date.now() + 15 * 60_000).toISOString(),
    })
    const service = new CloudAccountService(
      'https://velaros.cn/api',
      'https://velaros.cn',
      new SnapshotHttpClient(AccountSnapshot),
      new MemorySessionStore(session),
      async (url) => {
        opened.push(url)
      }
    )

    await service.openAccountPage('manageSubscription')
    assert.deepEqual(opened, ['https://velaros.cn/account'])
  })

  void test('rejects sibling and attacker domains returned by Cloud', async () => {
    const session = createSession({
      accessExpiresAt: new Date(Date.now() + 15 * 60_000).toISOString(),
    })
    const snapshot: CloudAccountSnapshot = {
      ...AccountSnapshot,
      links: {
        ...AccountSnapshot.links,
        manageSubscription: 'https://account.velaros.cn/subscription',
        topUpApiBalance: 'https://velaros.cn.evil.example/top-up',
      },
    }
    const service = new CloudAccountService(
      'https://velaros.cn/api',
      'https://velaros.cn',
      new SnapshotHttpClient(snapshot),
      new MemorySessionStore(session),
      async () => undefined
    )

    await assert.rejects(
      service.openAccountPage('manageSubscription'),
      (error: unknown) => error instanceof AppError && error.code === 'SECURITY'
    )
    await assert.rejects(
      service.openAccountPage('topUpApiBalance'),
      (error: unknown) => error instanceof AppError && error.code === 'SECURITY'
    )
  })
})
