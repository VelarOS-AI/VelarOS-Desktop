import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { OllamaEnvNames } from '../../../packages/core/src/constants/localModelEnv'

const RemovedEmbeddingEnvName = ['VELAROS', 'OLLAMA', 'EMBEDDING', 'MODEL'].join('_')

test('Ollama local model env no longer exposes embedding model fallback', () => {
  assert.equal(Object.hasOwn(OllamaEnvNames, 'embeddingModel'), false)
  assert.equal(Object.values(OllamaEnvNames).includes(RemovedEmbeddingEnvName), false)
})
