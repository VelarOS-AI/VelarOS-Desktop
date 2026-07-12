import { describe, expect, test } from 'bun:test'

import type {
  CloudAccountSnapshot,
  CloudPasswordSession,
} from '../../../packages/core/src/types/cloudAccount'
import type { ModelPricingCatalog } from '../../../packages/core/src/types/modelPricing'
import { CloudAccountService } from '../../../src/main/account/CloudAccountService'

const Snapshot: CloudAccountSnapshot = {
  account: {
    id: 'account-1',
    displayName: 'User',
    email: 'user@example.com',
    initials: 'U',
  },
  software: {
    offerLabel: 'VelarOS 兑换码',
    billingInterval: 'one-time',
    accessKind: 'redeem-code',
    status: 'active',
    validUntil: '2099-01-01T00:00:00.000Z',
  },
  features: {
    workbenchEditor: true,
    pluginMarketplace: true,
    experimentalFeatures: true,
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
  updatedAt: '2026-07-11T00:00:00.000Z',
}

function createSession(overrides: Partial<CloudPasswordSession> = {}): CloudPasswordSession {
  return {
    account: { id: 'account-1', displayName: 'User', email: 'user@example.com' },
    accessToken: 'access-token',
    accessExpiresAt: '2099-01-01T00:00:00.000Z',
    refreshToken: 'refresh-token',
    refreshExpiresAt: '2099-02-01T00:00:00.000Z',
    ...overrides,
  }
}

describe('CloudAccountService', () => {
  test('does not synthesize default pricing when the first catalog request fails', async () => {
    const service = new CloudAccountService(
      'https://api.velaros.cn',
      {
        postJson: async <T>(): Promise<T> => createSession() as T,
        requestJson: async <T>(): Promise<T> => {
          throw new Error('offline')
        },
      },
      {
        load: async () => null,
        save: async () => undefined,
        clear: async () => undefined,
      },
      async () => undefined
    )

    await expect(service.getModelPricing()).rejects.toThrow('offline')
  })

  test('loads the public server pricing catalog without a session and caches it', async () => {
    const catalog: ModelPricingCatalog = {
      currency: 'USD',
      version: 'v1',
      updatedAt: '2026-07-11T00:00:00.000Z',
      expiresAt: '2099-01-01T00:00:00.000Z',
      entries: [],
    }
    let requests = 0
    const service = new CloudAccountService(
      'https://api.velaros.cn',
      {
        postJson: async <T>(): Promise<T> => createSession() as T,
        requestJson: async <T>(options): Promise<T> => {
          requests += 1
          expect(options.url).toBe('https://api.velaros.cn/v1/model-pricing')
          expect(options.headers).toBeUndefined()
          return catalog as T
        },
      },
      {
        load: async () => null,
        save: async () => undefined,
        clear: async () => undefined,
      },
      async () => undefined
    )

    await expect(service.getModelPricing()).resolves.toBe(catalog)
    await expect(service.getModelPricing()).resolves.toBe(catalog)
    expect(requests).toBe(1)
  })

  test('persists a password session and uses its bearer token for account reads', async () => {
    let stored: Nullable<CloudPasswordSession> = null
    let pluginMarketplaceAllowed: Nullable<boolean> = null
    const requests: Array<{ url: string; authorization?: string }> = []
    const service = new CloudAccountService(
      'https://api.velaros.cn/',
      {
        postJson: async <T>(): Promise<T> => createSession() as T,
        requestJson: async <T>(options): Promise<T> => {
          requests.push({ url: options.url, authorization: options.headers?.Authorization })
          return Snapshot as T
        },
      },
      {
        load: async () => stored,
        save: async (value) => {
          stored = value
        },
        clear: async () => {
          stored = null
        },
      },
      async () => undefined,
      fetch,
      (features) => {
        pluginMarketplaceAllowed = features?.pluginMarketplace ?? null
      }
    )

    await expect(service.signIn('user@example.com', 'password')).resolves.toEqual(Snapshot)
    expect(stored?.refreshToken).toBe('refresh-token')
    expect(requests).toEqual([
      {
        url: 'https://api.velaros.cn/v1/account/usage',
        authorization: 'Bearer access-token',
      },
    ])
    expect(pluginMarketplaceAllowed).toBe(true)
    await service.signOut()
    expect(pluginMarketplaceAllowed).toBeNull()
  })

  test('rotates an expired access token before reading account data', async () => {
    let stored: Nullable<CloudPasswordSession> = createSession({
      accessExpiresAt: '2020-01-01T00:00:00.000Z',
    })
    const refreshed = createSession({
      accessToken: 'new-access-token',
      refreshToken: 'new-refresh-token',
    })
    const service = new CloudAccountService(
      'https://api.velaros.cn',
      {
        postJson: async <T>(): Promise<T> => refreshed as T,
        requestJson: async <T>(options): Promise<T> => {
          expect(options.headers?.Authorization).toBe('Bearer new-access-token')
          return Snapshot as T
        },
      },
      {
        load: async () => stored,
        save: async (value) => {
          stored = value
        },
        clear: async () => {
          stored = null
        },
      },
      async () => undefined
    )

    await service.getSnapshot()
    expect(stored?.refreshToken).toBe('new-refresh-token')
  })

  test('sends AI support questions through the authenticated support endpoint', async () => {
    const response = {
      answer: '请重新登录。',
      outcome: 'answered' as const,
      sources: [{ id: 'account#1', title: '登录与账户' }],
      quota: {
        used: 1,
        limit: 100,
        remaining: 99,
        resetsAt: '2026-08-01T00:00:00.000Z',
      },
    }
    const service = new CloudAccountService(
      'https://api.velaros.cn',
      {
        postJson: async <T>(): Promise<T> => createSession() as T,
        requestJson: async <T>(options): Promise<T> => {
          expect(options).toMatchObject({
            url: 'https://api.velaros.cn/v1/support/chat',
            method: 'POST',
            headers: { Authorization: 'Bearer access-token' },
            body: { message: 'VelarOS 登录失败怎么办？' },
          })
          return response as T
        },
      },
      {
        load: async () => createSession(),
        save: async () => undefined,
        clear: async () => undefined,
      },
      async () => undefined
    )

    await expect(
      service.askSupport({ message: 'VelarOS 登录失败怎么办？' })
    ).resolves.toEqual(response)
  })

  test('opens a trusted Google authorization page and stores the exchanged desktop session', async () => {
    let stored: Nullable<CloudPasswordSession> = null
    let openedUrl = ''
    const service = new CloudAccountService(
      'https://api.velaros.cn',
      {
        postJson: async <T>(url): Promise<T> => {
          if (url.endsWith('/desktop/start'))
            return {
              authorizationUrl: 'https://accounts.google.com/o/oauth2/v2/auth?state=state',
              attemptId: 'attempt-1',
              exchangeToken: 'exchange-1',
              expiresAt: '2099-01-01T00:00:00.000Z',
              pollAfterMs: 1,
            } as T
          return { status: 'complete', session: createSession() } as T
        },
        requestJson: async <T>(): Promise<T> => Snapshot as T,
      },
      {
        load: async () => stored,
        save: async (value) => {
          stored = value
        },
        clear: async () => {
          stored = null
        },
      },
      async (url) => {
        openedUrl = url
      }
    )

    await expect(service.signInWithGoogle()).resolves.toEqual(Snapshot)
    expect(openedUrl.startsWith('https://accounts.google.com/')).toBe(true)
    expect(stored?.refreshToken).toBe('refresh-token')
  })

  test('downloads plugins only through the authenticated Cloud endpoint', async () => {
    let requestedUrl = ''
    let authorization = ''
    const service = new CloudAccountService(
      'https://api.velaros.cn',
      {
        postJson: async <T>(): Promise<T> => createSession() as T,
        requestJson: async <T>(): Promise<T> => Snapshot as T,
      },
      {
        load: async () => createSession(),
        save: async () => undefined,
        clear: async () => undefined,
      },
      async () => undefined,
      (async (input, init) => {
        requestedUrl = input.toString()
        authorization = new Headers(init?.headers).get('Authorization') ?? ''
        return new Response('{}', { status: 200 })
      }) as typeof fetch
    )

    expect(service.getPluginArtifactBaseUrl()).toBe('https://api.velaros.cn/v1/plugins/')
    await expect(
      service.fetchPluginResource('https://api.velaros.cn/v1/plugins/manifest.json')
    ).resolves.toBeInstanceOf(Response)
    expect(requestedUrl).toBe('https://api.velaros.cn/v1/plugins/manifest.json')
    expect(authorization).toBe('Bearer access-token')
    await expect(
      service.fetchPluginResource(
        'https://github.com/Error-Zhang/VelarOS-Desktop/releases/latest/download/manifest.json'
      )
    ).rejects.toMatchObject({ code: 'SECURITY' })
  })
})
