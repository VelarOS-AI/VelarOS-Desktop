import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { modelAdapterRegistry } from '@velaros/model-runtime'

import { ChatProviderPresets } from '../../../shared/constants/chat'

test('model adapter registry supports every configured chat provider', () => {
  ChatProviderPresets.forEach((preset) => {
    assert.equal(
      modelAdapterRegistry.supportsProvider(preset.id),
      true,
      `${preset.id} should have a model adapter`
    )
  })
})
