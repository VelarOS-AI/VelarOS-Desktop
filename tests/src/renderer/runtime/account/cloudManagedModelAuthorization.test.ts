import type { CloudAccountSnapshot, CloudManagedModelConfig } from '@velaros/ipc'
import { describe, expect, test } from 'bun:test'

import {
  CloudAccountPreviewSnapshot,
  getAuthorizedCloudManagedModels,
} from '@/runtime/account/cloudAccountModel'

const AuthorizedManagedModel: CloudManagedModelConfig = {
  enabled: true,
  access: 'admin-authorized',
  providerId: 'velaros',
  displayName: 'VelarOS',
  managed: true,
  protocol: 'openai-chat-completions',
  endpointPath: '/v1/model',
  defaultModel: 'velaros/auto',
  routePolicy: {
    selectedTier: 'balance',
    selectedModel: 'VelarOS/openai/gpt-5.6-terra',
    defaults: { project: 'VelarOS/openai/gpt-5.6-terra' },
    tiers: [
      { tier: 'free', displayName: 'Free', status: 'available' },
      { tier: 'lite', displayName: 'Lite', status: 'available' },
      { tier: 'balance', displayName: 'Balance', status: 'available' },
      { tier: 'pro', displayName: 'Pro', status: 'available' },
      { tier: 'extra', displayName: 'Extra', status: 'available' },
    ],
    models: [
      {
        id: 'VelarOS/openai/gpt-5.6-terra',
        label: 'VelarOS/openai/gpt-5.6-terra',
        rank: 1,
        useCases: ['project'],
        status: 'available',
      },
    ],
  },
  models: [{ id: 'velaros/auto', label: 'Velar Auto', task: 'auto' }],
}

const AuthorizedDevManagedModel: CloudManagedModelConfig = {
  enabled: true,
  access: 'admin-authorized',
  providerId: 'velar-dev',
  displayName: 'Velar Dev',
  managed: true,
  protocol: 'openai-chat-completions',
  endpointPath: '/v1/velar-dev',
  defaultModel: 'velar-dev/Z3B0LTUuNg',
  models: [
    {
      id: 'velar-dev/Z3B0LTUuNg',
      label: 'GPT-5.6',
      status: 'available',
      ownedBy: 'openai',
    },
  ],
}

describe('Velar model service authorization', () => {
  test('a current model list cannot regain a removed provider from a scalar field', () => {
    const snapshot = {
      ...CloudAccountPreviewSnapshot,
      managedModels: [AuthorizedDevManagedModel],
      managedModel: AuthorizedManagedModel,
    }
    expect(getAuthorizedCloudManagedModels(snapshot)).toEqual([AuthorizedDevManagedModel])
    expect(
      getAuthorizedCloudManagedModels(snapshot).find((config) => config.providerId === 'velaros')
    ).toBeUndefined()
  })

  test('does not infer authorization from the administrator account role', () => {
    const roleOnlySnapshot: CloudAccountSnapshot = {
      ...CloudAccountPreviewSnapshot,
      account: {
        ...CloudAccountPreviewSnapshot.account,
        administrator: true,
      },
    }

    expect(
      getAuthorizedCloudManagedModels(roleOnlySnapshot).find(
        (config) => config.providerId === 'velaros'
      )
    ).toBeUndefined()
  })

  test('uses the managed model authorization returned in the Cloud snapshot', () => {
    const serverAuthorizedSnapshot: CloudAccountSnapshot = {
      ...CloudAccountPreviewSnapshot,
      managedModels: [AuthorizedManagedModel],
    }

    expect(
      getAuthorizedCloudManagedModels(serverAuthorizedSnapshot).find(
        (config) => config.providerId === 'velaros'
      )
    ).toBeDefined()
    expect(
      getAuthorizedCloudManagedModels({
        ...serverAuthorizedSnapshot,
        managedModels: [
          {
            ...AuthorizedManagedModel,
            enabled: false,
            unavailableReason: 'disabled',
            models: [],
          },
        ],
      }).find((config) => config.providerId === 'velaros')
    ).toBeDefined()
    expect(
      getAuthorizedCloudManagedModels({
        ...serverAuthorizedSnapshot,
        managedModels: [
          {
            ...AuthorizedManagedModel,
            enabled: false,
            unavailableReason: 'not-configured',
            models: [],
          },
        ],
      }).find((config) => config.providerId === 'velaros')
    ).toBeDefined()
    expect(
      getAuthorizedCloudManagedModels({
        ...serverAuthorizedSnapshot,
        managedModels: [
          {
            ...AuthorizedManagedModel,
            enabled: false,
            unavailableReason: 'not-authorized',
            models: [],
          },
        ],
      }).find((config) => config.providerId === 'velaros')
    ).toBeUndefined()
  })

  test('normalizes managedModels without inheriting Velar authorization', () => {
    const devOnlySnapshot: CloudAccountSnapshot = {
      ...CloudAccountPreviewSnapshot,
      managedModels: [AuthorizedDevManagedModel],
    }

    expect(getAuthorizedCloudManagedModels(devOnlySnapshot)).toEqual([AuthorizedDevManagedModel])
    expect(
      getAuthorizedCloudManagedModels(devOnlySnapshot).find(
        (config) => config.providerId === 'velar-dev'
      )
    ).toEqual(AuthorizedDevManagedModel)
    expect(
      getAuthorizedCloudManagedModels(devOnlySnapshot).find(
        (config) => config.providerId === 'velaros'
      )
    ).toBeUndefined()
  })

  test('omits explicitly unauthorized managed providers', () => {
    const snapshot: CloudAccountSnapshot = {
      ...CloudAccountPreviewSnapshot,
      managedModels: [
        {
          ...AuthorizedDevManagedModel,
          enabled: true,
          unavailableReason: 'not-authorized',
          models: [],
        },
      ],
    }

    expect(
      getAuthorizedCloudManagedModels(snapshot).find((config) => config.providerId === 'velar-dev')
    ).toBeUndefined()
  })

  test('does not expose managed providers from an offline lease', () => {
    const snapshot: CloudAccountSnapshot = {
      ...CloudAccountPreviewSnapshot,
      managedModels: [AuthorizedDevManagedModel],
      runtime: { connection: 'offline-grace' },
    }

    expect(getAuthorizedCloudManagedModels(snapshot)).toEqual([])
    expect(
      getAuthorizedCloudManagedModels(snapshot).find((config) => config.providerId === 'velar-dev')
    ).toBeUndefined()
  })
})
