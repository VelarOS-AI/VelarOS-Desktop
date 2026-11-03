import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { createModelRuntimeComposition } from '@velaros-ai/velaros/model'

import { ModelService } from '../../../../src/main/application/services/ModelService'

void describe('installed Platform model input modalities', () => {
  void test('lets an OpenAI-compatible gateway attempt images when model metadata is unknown', async () => {
    const composition = createModelRuntimeComposition({
      providerScripts: { configPaths: [] },
      // 空目录明确模拟未知元数据，不访问保留测试域名或依赖网络超时。
      providerCatalog: {
        fetch: async (input) => {
          assert.equal(String(input), 'https://gateway.example.test/v1/models')
          return Response.json({ data: [] })
        },
      },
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

void test('settings discovery and chat resolution share the current Model catalog and validation transport', async () => {
  const requests: string[] = []
  const composition = createModelRuntimeComposition({
    providerScripts: { configPaths: [] },
    providerCatalog: {
      fetch: async (input) => {
        const url = String(input)
        requests.push(url)
        return url.endsWith('/key')
          ? Response.json({ error: { message: 'invalid api key' } }, { status: 401 })
          : Response.json({ data: [{ id: 'fixture-model', context_length: 64000 }] })
      },
    },
  })
  const service = new ModelService({
    websiteOrigin: 'https://desktop.example',
    providerCollection: composition.providerCollection,
    providerModelCatalogService: composition.providerModelCatalogService,
  })
  const selection = {
    provider: 'openai-compatible-gateway' as const,
    model: 'fixture-model',
    apiKey: 'fixture',
    baseURL: 'https://provider.example/v1',
  }
  const catalog = await service.listProviderModels({
    ...selection,
    defaultModel: selection.model,
    purpose: 'chat',
  })
  assert.equal(catalog.models[0]?.contextWindow, 64000)
  const model = await composition.agentModelResolver.resolve(selection, {
    providerRuntimeConfigs: [{ ...selection, enabled: true, defaultModel: selection.model }],
    openRouter: { useFreeModelsForDebug: false },
  })
  assert.equal(model.contextWindow, 64000)
  // 凭据验证与目录获取均经当前 Model 传输；后续聊天复用目录，不再发第三次查询。
  assert.deepEqual(requests, [
    'https://provider.example/v1/models',
    'https://provider.example/v1/models',
  ])
  const validation = await service.validateProviderRuntime({
    provider: 'openrouter',
    apiKey: 'invalid',
    baseURL: '',
  })
  assert.equal(validation.ok, false)
  assert.equal(requests.at(-1), 'https://openrouter.ai/api/v1/key')
})
