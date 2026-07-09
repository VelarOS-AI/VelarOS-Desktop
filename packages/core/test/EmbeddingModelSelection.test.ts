import { describe, expect, test } from 'bun:test'

import {
  resolveAutoEmbeddingSelection,
  resolveDefaultEmbeddingModelForProvider,
} from '../src/utils/EmbeddingModelSelection'

describe('EmbeddingModelSelection', () => {
  test('leaves AirJelly embedding model to the gateway', () => {
    expect(resolveAutoEmbeddingSelection({ provider: 'airjelly' })).toEqual({
      provider: 'airjelly',
      model: '',
    })
  })

  test('prefers the strongest embedding-looking remote catalog candidate', () => {
    expect(
      resolveAutoEmbeddingSelection({
        provider: 'openai',
        candidateModels: ['gpt-5.5', 'text-embedding-3-small', 'text-embedding-3-large'],
      })
    ).toEqual({
      provider: 'openai',
      model: 'text-embedding-3-large',
    })
  })

  test('falls back to the provider default embedding model when no candidate is available', () => {
    expect(resolveDefaultEmbeddingModelForProvider('openai')).toBe('text-embedding-3-large')
    expect(resolveAutoEmbeddingSelection({ provider: 'openai', candidateModels: [] })).toEqual({
      provider: 'openai',
      model: 'text-embedding-3-large',
    })
  })
})
