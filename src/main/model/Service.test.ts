import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { ModelService } from './Service'

void describe('ModelService distribution identity', () => {
  void test('uses the configured website origin as the OpenRouter referer', async () => {
    const originalFetch = globalThis.fetch
    let referer: string | null = null
    globalThis.fetch = async (_input, init): Promise<Response> => {
      referer = new Headers(init?.headers).get('HTTP-Referer')
      return new Response('{}', { status: 200 })
    }

    try {
      const service = new ModelService({ websiteOrigin: 'https://global.velaros.cn' })
      const result = await service.validateProviderRuntime({
        provider: 'openrouter',
        apiKey: 'test-key',
        baseURL: 'https://openrouter.ai/api/v1',
      })

      assert.deepEqual(result, { ok: true, message: null })
      assert.equal(referer, 'https://global.velaros.cn')
    } finally {
      globalThis.fetch = originalFetch
    }
  })
})
