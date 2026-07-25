import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { resolveProviderModelContextWindow } from '@velaros-ai/core/constants/chat'

void describe('provider model context window resolution', () => {
  void test('resolves the concrete Bedrock inference profile model', () => {
    assert.equal(
      resolveProviderModelContextWindow('bedrock', 'global.anthropic.claude-sonnet-4-6'),
      1_000_000
    )
  })

  void test('returns null for an unknown concrete provider model', () => {
    assert.equal(resolveProviderModelContextWindow('unknown', 'unknown-model'), null)
  })
})
