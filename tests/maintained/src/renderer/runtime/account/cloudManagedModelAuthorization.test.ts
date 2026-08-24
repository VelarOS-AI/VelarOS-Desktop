import { describe, expect, test } from 'bun:test'

import type { CloudAccountSnapshot, ManagedModelConfig } from '@/runtime/account/cloudAccountModel'
import {
  CloudAccountPreviewSnapshot,
  isVelarModelServiceAuthorized,
} from '@/runtime/account/cloudAccountModel'

const AuthorizedManagedModel: ManagedModelConfig = {
  enabled: true,
  access: 'admin-authorized',
  providerId: 'velar',
  displayName: 'VelarOS',
  managed: true,
  protocol: 'openai-chat-completions',
  endpointPath: '/v1/model',
  defaultModel: 'velar/auto',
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
  models: [{ id: 'velar/auto', label: 'Velar Auto', task: 'auto' }],
}

describe('Velar model service authorization', () => {
  test('does not infer authorization from official or administrator account roles', () => {
    const roleOnlySnapshot: CloudAccountSnapshot = {
      ...CloudAccountPreviewSnapshot,
      account: {
        ...CloudAccountPreviewSnapshot.account,
        official: true,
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
})
