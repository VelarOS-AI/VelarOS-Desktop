import type { ChatProviderId } from '@velaros-ai/model'
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { createEmbeddingModelCatalogRequest } from '../../../../../../../src/mods/memory/renderer/hooks/useEmbeddingSettings'

void test('embedding settings request an embedding-only model catalog', () => {
  const request = createEmbeddingModelCatalogRequest({
    provider: 'openai' as ChatProviderId,
    apiKey: 'test-key',
    baseURL: 'https://api.openai.com/v1',
    defaultModel: 'text-embedding-3-large',
  })

  assert.equal(request.purpose, 'embedding')
  assert.equal(request.defaultModel, 'text-embedding-3-large')
})
