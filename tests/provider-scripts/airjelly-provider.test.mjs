import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, test } from 'bun:test'

const require = createRequire(import.meta.url)
const createAirJellyProvider = require('../../scripts/provider-scripts/airjelly-provider.js')
const OriginalRefreshToken = process.env.VELAROS_EVAL_AIRJELLY_REFRESH_TOKEN

afterEach(() => {
  if (OriginalRefreshToken === undefined) delete process.env.VELAROS_EVAL_AIRJELLY_REFRESH_TOKEN
  else process.env.VELAROS_EVAL_AIRJELLY_REFRESH_TOKEN = OriginalRefreshToken
})

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

function createProvider(fetch) {
  process.env.VELAROS_EVAL_AIRJELLY_REFRESH_TOKEN = 'refresh-token'
  return createAirJellyProvider({
    helpers: {
      fetch,
      require,
      log: {
        debug: () => undefined,
        info: () => undefined,
        warn: () => undefined,
        error: () => undefined,
      },
      host: {
        openExternal: async () => undefined,
        getUserDataPath: () => join(tmpdir(), 'velaros-airjelly-provider-test'),
        getAppVersion: () => 'test',
      },
    },
  })
}

describe('airjelly provider script', () => {
  test('lists only the default embedding model for embedding purpose', async () => {
    const provider = createProvider(async (input) => {
      throw new Error(`unexpected fetch: ${String(input)}`)
    })

    await expect(
      provider.listModels({
        baseURL: 'https://gateway.test',
        purpose: 'embedding',
      })
    ).resolves.toEqual([
      {
        id: 'airjelly/default-embedding',
        label: 'AirJelly Default Embedding',
        available: true,
      },
    ])
  })

  test('provides a default embedding model marker for embedding requests', () => {
    const provider = createProvider(async (input) => {
      throw new Error(`unexpected fetch: ${String(input)}`)
    })

    const request = provider.createEmbeddingRequest({
      config: {
        provider: 'airjelly',
        apiKey: 'airjelly-dev',
        baseURL: 'https://gateway.test',
      },
      model: '',
      texts: ['hello'],
    })

    expect(request.body).toEqual({
      model: 'airjelly/default-embedding',
      texts: ['hello'],
    })
  })

  test('adapts non-standard model tier payloads into provider model entries', async () => {
    const provider = createProvider(async (input) => {
      const url = String(input)
      if (url.includes('/auth/v1/token'))
        return jsonResponse({
          access_token: 'access-token',
          refresh_token: 'refresh-token',
          expires_at: Math.floor(Date.now() / 1000) + 3600,
        })

      if (url.includes('/api/ai/model-tiers'))
        return jsonResponse({
          models: [
            { id: 'lite', display_name: 'Starter', min_plan: 'free' },
            { model: 'pro', enabled: false, plan: 'pro' },
            { name: 'ultra', disabled: false, title: 'Max' },
            { id: 'unknown' },
          ],
          default_tier: 'lite',
          highest_available_tier: 'ultra',
        })

      throw new Error(`unexpected fetch: ${url}`)
    })

    await expect(provider.listModels({ baseURL: 'https://gateway.test' })).resolves.toEqual([
      {
        id: 'auto',
        label: 'Auto',
        contextWindow: 200000,
        available: true,
      },
      {
        id: 'lite',
        label: 'Starter',
        contextWindow: 200000,
        available: true,
        minPlan: 'free',
      },
      {
        id: 'pro',
        label: 'Pro',
        contextWindow: 200000,
        available: false,
        minPlan: 'pro',
      },
      {
        id: 'ultra',
        label: 'Max',
        contextWindow: 200000,
        available: true,
        minPlan: 'free',
      },
    ])
  })
})
