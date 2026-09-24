import { describe, expect, test } from 'bun:test'

import type { CloudAccountSnapshot, ManagedModelConfig } from '@/runtime/account/cloudAccountModel'
import {
  CloudAccountPreviewSnapshot,
  getAuthorizedCloudManagedModel,
  getCloudManagedModels,
  isVelarModelServiceAuthorized,
} from '@/runtime/account/cloudAccountModel'

const AuthorizedManagedModel: ManagedModelConfig = {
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

const AuthorizedDevManagedModel: ManagedModelConfig = {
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
  test('does not infer authorization from the administrator account role', () => {
    const roleOnlySnapshot: CloudAccountSnapshot = {
      ...CloudAccountPreviewSnapshot,
      account: {
        ...CloudAccountPreviewSnapshot.account,
        administrator: true,
      },
    }

    expect(isVelarModelServiceAuthorized(roleOnlySnapshot)).toBeFalse()
  })

  test('uses the managed model authorization returned in the Cloud snapshot', () => {
    const serverAuthorizedSnapshot: CloudAccountSnapshot = {
      ...CloudAccountPreviewSnapshot,
      managedModel: AuthorizedManagedModel,
    }

    expect(isVelarModelServiceAuthorized(serverAuthorizedSnapshot)).toBeTrue()
    expect(
      isVelarModelServiceAuthorized({
        ...serverAuthorizedSnapshot,
        managedModel: {
          ...AuthorizedManagedModel,
          enabled: false,
          unavailableReason: 'disabled',
          models: [],
        },
      })
    ).toBeTrue()
    expect(
      isVelarModelServiceAuthorized({
        ...serverAuthorizedSnapshot,
        managedModel: {
          ...AuthorizedManagedModel,
          enabled: false,
          unavailableReason: 'not-configured',
          models: [],
        },
      })
    ).toBeTrue()
    expect(
      isVelarModelServiceAuthorized({
        ...serverAuthorizedSnapshot,
        managedModel: {
          ...AuthorizedManagedModel,
          enabled: false,
          unavailableReason: 'not-authorized',
          models: [],
        },
      })
    ).toBeFalse()
  })

  test('normalizes managedModels without inheriting Velar authorization', () => {
    const devOnlySnapshot: CloudAccountSnapshot = {
      ...CloudAccountPreviewSnapshot,
      managedModels: [AuthorizedDevManagedModel],
    }

    expect(getCloudManagedModels(devOnlySnapshot)).toEqual([AuthorizedDevManagedModel])
    expect(getAuthorizedCloudManagedModel(devOnlySnapshot, 'velar-dev')).toEqual(
      AuthorizedDevManagedModel
    )
    expect(isVelarModelServiceAuthorized(devOnlySnapshot)).toBeFalse()

    const rollingSnapshot: CloudAccountSnapshot = {
      ...devOnlySnapshot,
      managedModel: AuthorizedManagedModel,
    }
    expect(getCloudManagedModels(rollingSnapshot).map((config) => config.providerId)).toEqual([
      'velar-dev',
      'velaros',
    ])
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

    expect(getAuthorizedCloudManagedModel(snapshot, 'velar-dev')).toBeUndefined()
  })

  test('does not expose managed providers from an offline lease', () => {
    const snapshot: CloudAccountSnapshot = {
      ...CloudAccountPreviewSnapshot,
      managedModels: [AuthorizedDevManagedModel],
      runtime: { connection: 'offline-grace' },
    }

    expect(getCloudManagedModels(snapshot)).toEqual([])
    expect(getAuthorizedCloudManagedModel(snapshot, 'velar-dev')).toBeUndefined()
  })
})
