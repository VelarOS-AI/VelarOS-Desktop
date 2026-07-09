import { describe, expect, test } from 'bun:test'

import { EmbeddingApi } from '../src/memory/storage/EmbeddingApi'

describe('EmbeddingApi', () => {
  test('passes AirJelly visible default embedding model to the provider script', () => {
    let receivedModel = 'not-called'
    const api = new EmbeddingApi({
      createEmbeddingRequest: (_config, model, _texts) => {
        receivedModel = model
        return {
          url: 'https://gateway.test/api/ai/embedding',
          headers: {},
          body: {},
        }
      },
    })

    api.buildEmbeddingRequest(
      {
        provider: 'airjelly',
        apiKey: 'airjelly-dev',
        baseURL: 'https://gateway.test',
        model: 'airjelly/default-embedding',
      },
      ['hello']
    )

    expect(receivedModel).toBe('airjelly/default-embedding')
  })
})
