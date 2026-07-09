import '../../setup/bunExtensions'

import { describe, expect, test } from 'bun:test'

import { buildProviderSuggestedModelOptions } from '../../../src/renderer/src/hooks/settings/model/useProviderModelSettings'

describe('provider model settings options', () => {
  test('keeps AirJelly Auto selectable before script catalog loads', () => {
    expect(
      buildProviderSuggestedModelOptions({
        provider: 'airjelly',
        currentModel: 'lite',
        catalog: null,
      })
    ).toEqual([
      { value: 'lite', label: 'Lite' },
      { value: 'auto', label: 'Auto' },
      { value: 'pro', label: 'Pro' },
      { value: 'ultra', label: 'Ultra' },
    ])
  })
})
