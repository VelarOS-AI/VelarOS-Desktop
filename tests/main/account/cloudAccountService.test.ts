import { describe, expect, test } from 'bun:test'

import type {
  CloudAccountSnapshot,
  CloudPasswordSession,
} from '../../../packages/core/src/types/cloudAccount'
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
  test('persists a password session and uses its bearer token for account reads', async () => {
    let stored: Nullable<CloudPasswordSession> = null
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
      }
    )

    await service.getSnapshot()
    expect(stored?.refreshToken).toBe('new-refresh-token')
  })
})
