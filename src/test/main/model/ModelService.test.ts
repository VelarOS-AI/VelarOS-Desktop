/**
 * @test-meta
 * title: 模型服务
 * summary: 主进程 · 模型：验证 provider runtime 校验的网络超时与取消行为。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { ModelService } from '../../../main/model/Service'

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
