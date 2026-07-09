import '../../setup/bunExtensions'

import { describe, expect, test } from 'bun:test'

import {
  buildEmbeddingProviderChangePatch,
  resolveEmbeddingModelControlState,
  resolveEmbeddingModelDraft,
} from '../../../src/renderer/src/hooks/settings/model/useEmbeddingModelSettings'

describe('embedding model settings', () => {
  test('keeps Auto as the visible provider selection while fixing the resolved model', () => {
    expect(
      buildEmbeddingProviderChangePatch({
        value: 'auto',
        currentProvider: 'openai',
        candidateModels: ['gpt-5.5', 'text-embedding-3-small'],
      })
    ).toEqual({
      provider: 'auto',
      model: 'text-embedding-3-small',
    })
  })

  test('returns direct provider patches with provider defaults for explicit embedding providers', () => {
    expect(
      buildEmbeddingProviderChangePatch({
        value: 'openai',
        currentProvider: 'airjelly',
        candidateModels: [],
      })
    ).toEqual({
      provider: 'openai',
      model: 'text-embedding-3-large',
    })
  })

  test('returns the AirJelly default embedding marker when selecting AirJelly directly', () => {
    expect(
      buildEmbeddingProviderChangePatch({
        value: 'airjelly',
        currentProvider: 'openai',
        candidateModels: [],
      })
    ).toEqual({
      provider: 'airjelly',
      model: 'airjelly/default-embedding',
    })
  })

  test('shows the current provider default model when Auto has no stored model yet', () => {
    expect(
      resolveEmbeddingModelDraft({
        providerSelection: 'auto',
        configuredModel: '',
        currentProvider: 'airjelly',
        candidateModels: [],
      })
    ).toBe('airjelly/default-embedding')
  })

  test('locks AirJelly model draft to its default marker even if stale config exists', () => {
    expect(
      resolveEmbeddingModelDraft({
        providerSelection: 'airjelly',
        configuredModel: 'text-embedding-3-large',
        currentProvider: 'openai',
        candidateModels: [],
      })
    ).toBe('airjelly/default-embedding')
  })

  test('hides the embedding model control for Auto provider selection', () => {
    expect(resolveEmbeddingModelControlState('auto')).toEqual({
      visible: false,
      disabled: true,
    })
  })

  test('locks the embedding model control for AirJelly provider selection', () => {
    expect(resolveEmbeddingModelControlState('airjelly')).toEqual({
      visible: true,
      disabled: true,
    })
  })

  test('keeps embedding model control editable for concrete non-AirJelly providers', () => {
    expect(resolveEmbeddingModelControlState('openai')).toEqual({
      visible: true,
      disabled: false,
    })
  })
})
