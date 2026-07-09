import '../../setup/bunExtensions'

import { describe, expect, test } from 'bun:test'

import { ConfigNormalizer } from '../../../src/main/config/Normalizer'

describe('ConfigNormalizer memory embedding config', () => {
  test('preserves automatic embedding provider selection from persisted config', () => {
    const store = new ConfigNormalizer().normalizeStore({
      system: {
        memoryEmbedding: {
          provider: 'auto',
          model: 'text-embedding-3-large',
        },
      },
    })

    expect(store.system.memoryEmbedding).toEqual({
      provider: 'auto',
      model: 'text-embedding-3-large',
    })
  })
})
