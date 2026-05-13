import assert from 'node:assert/strict'
import test from 'node:test'
import '../../../shared/extensions'
import { ChatProviderPresets } from '../../../shared/constants/chat'
import { modelAdapterRegistry } from '@velaros/model-runtime'

test('model adapter registry supports every configured chat provider', () => {
  ChatProviderPresets.forEach((preset) => {
    assert.equal(
      modelAdapterRegistry.supportsProvider(preset.id),
      true,
      `${preset.id} should have a model adapter`
    )
  })
})
