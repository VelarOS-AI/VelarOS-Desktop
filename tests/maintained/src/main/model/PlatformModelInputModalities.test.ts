import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { createModelRuntimeComposition } from '@velaros-ai/model/node'

void describe('installed Platform model input modalities', () => {
  void test('lets an OpenAI-compatible gateway attempt images when model metadata is unknown', async () => {
    const composition = createModelRuntimeComposition({
      providerScripts: { configPaths: [] },
    })
    const runtime = await composition.agentModelResolver.resolve(
      {
        provider: 'openai-compatible-gateway',
        model: 'gpt-5.6-sol',
        apiKey: 'test-key',
        baseURL: 'https://gateway.example.test/v1',
      },
      {
        providerRuntimeConfigs: [
          {
            provider: 'openai-compatible-gateway',
            enabled: true,
            apiKey: 'test-key',
            baseURL: 'https://gateway.example.test/v1',
            defaultModel: 'gpt-5.6-sol',
          },
        ],
        openRouter: { useFreeModelsForDebug: false },
      }
    )

    assert.deepEqual(runtime.supportedInputModalities, ['text', 'image', 'audio'])
  })
})
