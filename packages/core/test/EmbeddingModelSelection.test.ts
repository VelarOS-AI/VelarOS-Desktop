import { describe, expect, test } from 'bun:test'

import { DefaultSystemConfig } from '../src/constants/config'
import {
  AirJellyDefaultEmbeddingModelId,
  resolveAutoEmbeddingSelection,
  resolveDefaultEmbeddingModelForProvider,
} from '../src/utils/EmbeddingModelSelection'

describe('EmbeddingModelSelection', () => {
  test('defaults embedding provider selection to Auto', () => {
    expect(DefaultSystemConfig.knowledgeEmbedding.provider).toBe('auto')
  })

  test('uses the AirJelly default embedding model marker for visible config', () => {
    expect(resolveDefaultEmbeddingModelForProvider('airjelly')).toBe(
      AirJellyDefaultEmbeddingModelId
    )
    expect(resolveAutoEmbeddingSelection({ provider: 'airjelly' })).toEqual({
      provider: 'airjelly',
      model: AirJellyDefaultEmbeddingModelId,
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
