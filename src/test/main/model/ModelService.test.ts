/**
 * @test-meta
 * title: 模型服务
 * summary: 主进程 · 模型：验证 provider runtime 校验的网络超时与取消行为。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { ModelService } from '../../../main/model/Service'

test('ModelService loads OpenAI provider models from the configured runtime', async () => {
  Reflect.set(globalThis, 'Log', {
    tag: () => ({
      debug: () => undefined,
      info: () => undefined,
      warn: () => undefined,
    }),
  })

  const originalFetch = globalThis.fetch
  let requestedUrl = ''
  let requestedAuthorization = ''

  globalThis.fetch = (async (input, init) => {
    requestedUrl = String(input)
    requestedAuthorization = String(
      init?.headers instanceof Headers
        ? init.headers.get('Authorization')
        : ((init?.headers as Array<[string, string]> | undefined)?.find(
            ([name]) => name === 'Authorization'
          )?.[1] ?? '')
    )

    return new Response(
      JSON.stringify({
        data: [{ id: 'gpt-5.1' }, { id: 'gpt-5.1' }, { id: 'gpt-5.1-mini' }, { id: '' }],
      }),
      {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }
    )
  }) as typeof fetch

  try {
    const service = new ModelService()
    const result = await service.listProviderModels({
      provider: 'openai',
      apiKey: 'sk-test-openai',
      baseURL: 'https://api.openai.example.test/v1/',
      defaultModel: 'gpt-5.1',
    })

    assert.equal(requestedUrl, 'https://api.openai.example.test/v1/models')
    assert.equal(requestedAuthorization, 'Bearer sk-test-openai')
    assert.equal(result.provider, 'openai')
    assert.equal(result.source, 'remote')
    assert.deepEqual(
      result.models.map((model) => model.id),
      ['gpt-5.1', 'gpt-5.1-mini']
    )
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('ModelService does not fall back to maintained OpenAI model catalogs', async () => {
  Reflect.set(globalThis, 'Log', {
    tag: () => ({
      debug: () => undefined,
      info: () => undefined,
      warn: () => undefined,
    }),
  })

  const originalFetch = globalThis.fetch
  let fetchCalled = false
  globalThis.fetch = (async () => {
    fetchCalled = true
    throw new Error('fetch should not be called without an OpenAI key')
  }) as typeof fetch

  try {
    const service = new ModelService()
    const result = await service.listProviderModels({
      provider: 'openai',
      apiKey: '',
      baseURL: 'https://api.openai.example.test/v1',
    })

    assert.equal(fetchCalled, false)
    assert.equal(result.provider, 'openai')
    assert.equal(result.source, 'remote')
    assert.deepEqual(result.models, [])
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('ModelService aborts provider validation fetch when the timeout elapses', async () => {
  Reflect.set(globalThis, 'Log', {
    tag: () => ({
      debug: () => undefined,
      info: () => undefined,
      warn: () => undefined,
    }),
  })

  const originalFetch = globalThis.fetch
  let observedSignal: AbortSignal | undefined

  globalThis.fetch = (async (_input, init) => {
    observedSignal = init?.signal ?? undefined
    return new Promise<Response>((_resolve, reject) => {
      observedSignal?.addEventListener(
        'abort',
        () => reject(observedSignal?.reason ?? new Error('aborted')),
        { once: true }
      )
    })
  }) as typeof fetch

  try {
    const service = new ModelService({ providerValidationTimeoutMs: 5 })
    const result = await Promise.race([
      service.validateProviderRuntime({
        provider: 'openai',
        apiKey: 'test-openai-key',
        baseURL: 'https://api.openai.example.test/v1',
      }),
      new Promise<never>((_resolve, reject) => {
        setTimeout(() => reject(new Error('provider validation did not abort')), 50)
      }),
    ])

    assert.equal(result.ok, false)
    assert.match(result.message ?? '', /超时|timeout/i)
    assert.equal(observedSignal?.aborted, true)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('ModelService validates custom JS adapter source instead of accepting any non-empty source', async () => {
  const service = new ModelService()

  const result = await service.validateProviderRuntime({
    provider: 'custom',
    apiKey: 'test-key',
    baseURL: 'https://example.test/v1',
    defaultModel: 'custom-model',
    adapter: {
      kind: 'js',
      providerId: 'custom',
      filename: 'broken-adapter.js',
      source: 'module.exports.createLanguageModelFactory = () => 123',
    },
  })

  assert.equal(result.ok, false)
  assert.match(result.message ?? '', /createLanguageModelFactory must return a function/i)
})
