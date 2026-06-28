/**
 * @test-meta
 * title: 模型适配器
 * summary: 主进程 · 模型：验证模型适配器的核心行为与回归场景。
 * area: main
 */
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { test } from 'bun:test'

import type { ReasoningLevel, ThinkingDepth } from '@velaros/core/types'
import type { AirJellyAgentModelConfig } from '@velaros/model-runtime'
import {
  applyAirJellyOpenRouterReasoningRequestBody,
  buildAirJellyAgentModelUrl,
  createAirJellyReasoningProviderOptions,
  resolveAirJellyGatewayTier,
  resolveAirJellyMaxOutputTokens,
  shouldEnableAirJellyReasoning,
} from '@velaros/model-runtime'

import { AirJellyGatewayClient } from '../../../../packages/model-runtime/src/AirJellyGatewayClient'

function createConfig(
  overrides: Partial<AirJellyAgentModelConfig> & {
    thinkingDepth?: ThinkingDepth
    reasoningLevel?: ReasoningLevel
  } = {}
): AirJellyAgentModelConfig & { thinkingDepth?: ThinkingDepth; reasoningLevel?: ReasoningLevel } {
  return {
    provider: 'anthropic',
    model: 'anthropic/us.anthropic.claude-sonnet-4-6',
    ...overrides,
  }
}

test('AirJelly reasoning falls back to model capability inference', () => {
  assert.equal(shouldEnableAirJellyReasoning(createConfig()), true)
  assert.equal(
    shouldEnableAirJellyReasoning(
      createConfig({
        provider: 'google',
        model: 'google/gemini-2.5-pro',
      })
    ),
    true
  )
  assert.equal(
    shouldEnableAirJellyReasoning(
      createConfig({
        provider: 'deepseek',
        model: 'deepseek-reasoner',
      })
    ),
    true
  )
  assert.equal(
    shouldEnableAirJellyReasoning(
      createConfig({
        provider: 'openrouter',
        model: 'anthropic/claude-sonnet-4.6',
      })
    ),
    true
  )
  assert.equal(
    shouldEnableAirJellyReasoning(
      createConfig({
        provider: 'bedrock',
        model: 'us.anthropic.claude-haiku-4-5-20251001-v1:0',
      })
    ),
    true
  )
  assert.equal(
    shouldEnableAirJellyReasoning(
      createConfig({
        model: 'claude-3-5-haiku-20241022',
      })
    ),
    false
  )
})

test('AirJelly reasoning honors an explicit gateway flag', () => {
  assert.equal(shouldEnableAirJellyReasoning(createConfig({ reasoning: true })), true)
  assert.equal(shouldEnableAirJellyReasoning(createConfig({ reasoning: false })), false)
})

test('AirJelly output token limit ignores unknown legacy maxTokens fields', () => {
  const config = {
    ...createConfig({
      provider: 'openrouter',
      model: 'moonshotai/kimi-k2.5',
      contextWindow: 262_144,
    }),
    maxTokens: 12_000,
  } as unknown as AirJellyAgentModelConfig

  assert.equal(resolveAirJellyMaxOutputTokens(config), undefined)
})

test('AirJelly output token limit keeps an explicit maxOutputTokens generation cap', () => {
  assert.equal(resolveAirJellyMaxOutputTokens(createConfig({ maxOutputTokens: 12_000 })), 12_000)
})

test('AirJelly output token limit uses explicit maxOutputTokens without consulting legacy fields', () => {
  const config = {
    ...createConfig({
      contextWindow: 262_144,
      maxOutputTokens: 8192,
    }),
    maxTokens: 262_144,
  } as unknown as AirJellyAgentModelConfig

  assert.equal(resolveAirJellyMaxOutputTokens(config), 8192)
})

test('AirJelly output token limit clamps oversized explicit generation caps', () => {
  assert.equal(
    resolveAirJellyMaxOutputTokens(
      createConfig({
        contextWindow: 262_144,
        maxOutputTokens: 262_144,
      })
    ),
    32_000
  )
})

test('AirJelly reasoning derives provider thinking budget from maxOutputTokens', () => {
  const providerOptions = createAirJellyReasoningProviderOptions(
    createConfig({
      provider: 'vertex',
      model: 'gemini-2.5-pro',
      reasoning: true,
      maxOutputTokens: 10_000,
    })
  ) as Record<string, { thinkingConfig: { includeThoughts: boolean; thinkingBudget: number } }>

  assert.equal(
    providerOptions.vertex.thinkingConfig.thinkingBudget,
    3500
  )
})

test('AirJelly reasoning matches pi-ai adaptive thinking for Claude 4.6 gateway streams', () => {
  const providerOptions = createAirJellyReasoningProviderOptions(
    createConfig({ reasoning: true, maxOutputTokens: 12_000 })
  ) as Record<string, { thinking: { type: string; display?: string }; effort?: string }>

  assert.deepEqual(providerOptions.anthropic, {
    sendReasoning: true,
    thinking: {
      type: 'adaptive',
      display: 'summarized',
    },
    effort: 'medium',
  })
  assert.deepEqual(providerOptions.airjelly, providerOptions.anthropic)
})

test('AirJelly reasoning enables Gemini thoughts when the gateway marks it supported', () => {
  const providerOptions = createAirJellyReasoningProviderOptions(
    createConfig({
      provider: 'vertex',
      model: 'gemini-2.5-pro',
      reasoning: true,
      maxOutputTokens: 10_000,
    })
  ) as Record<string, { thinkingConfig: { includeThoughts: boolean; thinkingBudget: number } }>

  assert.deepEqual(providerOptions.vertex, {
    thinkingConfig: {
      includeThoughts: true,
      thinkingBudget: 3500,
    },
  })
  assert.deepEqual(providerOptions.google, providerOptions.vertex)
})

test('AirJelly reasoning maps thinking depth to OpenAI-compatible reasoning effort', () => {
  const providerOptions = createAirJellyReasoningProviderOptions(
    createConfig({
      provider: 'deepseek',
      model: 'deepseek-reasoner',
      thinkingDepth: 'fast',
    })
  ) as Record<string, { reasoningEffort: string }>

  assert.deepEqual(providerOptions.openai, { reasoningEffort: 'low' })
  assert.deepEqual(providerOptions.airjelly, providerOptions.openai)

  const deepProviderOptions = createAirJellyReasoningProviderOptions(
    createConfig({
      provider: 'deepseek',
      model: 'deepseek-reasoner',
      thinkingDepth: 'deep',
    })
  ) as Record<string, { reasoningEffort: string }>

  assert.equal(deepProviderOptions.openai.reasoningEffort, 'high')
})

test('AirJelly reasoning adds OpenRouter reasoning effort to request bodies', () => {
  const init = {
    method: 'POST',
    body: JSON.stringify({
      model: 'anthropic/claude-sonnet-4.6',
      messages: [],
      reasoning: {
        max_tokens: 2048,
      },
    }),
  }

  const next = applyAirJellyOpenRouterReasoningRequestBody(
    init,
    createConfig({
      provider: 'openrouter',
      model: 'anthropic/claude-sonnet-4.6',
    })
  ) as typeof init

  assert.notEqual(next, init)
  assert.deepEqual(JSON.parse(next.body).reasoning, {
    max_tokens: 2048,
    effort: 'medium',
  })
})

test('AirJelly reasoning level "off" disables reasoning regardless of model capability', () => {
  assert.equal(
    shouldEnableAirJellyReasoning(createConfig({ reasoningLevel: 'off' })),
    false
  )
  // model 默认会开 reasoning，但 off 档优先级更高
  assert.equal(
    shouldEnableAirJellyReasoning(createConfig({ reasoning: true, reasoningLevel: 'off' })),
    false
  )

  // off 档下 OpenRouter 请求体不应被注入 reasoning。
  const init = {
    method: 'POST',
    body: JSON.stringify({ model: 'anthropic/claude-sonnet-4.6', messages: [] }),
  }
  const next = applyAirJellyOpenRouterReasoningRequestBody(
    init,
    createConfig({
      provider: 'openrouter',
      model: 'anthropic/claude-sonnet-4.6',
      reasoningLevel: 'off',
    })
  )
  assert.equal(next, init)
})

test('AirJelly reasoning level maps low/high to OpenRouter effort', () => {
  const build = (reasoningLevel: ReasoningLevel): Record<string, unknown> => {
    const init = {
      method: 'POST',
      body: JSON.stringify({ model: 'anthropic/claude-sonnet-4.6', messages: [] }),
    }
    const next = applyAirJellyOpenRouterReasoningRequestBody(
      init,
      createConfig({ provider: 'openrouter', model: 'anthropic/claude-sonnet-4.6', reasoningLevel })
    ) as typeof init
    return JSON.parse(next.body).reasoning
  }

  assert.deepEqual(build('low'), { effort: 'low' })
  assert.deepEqual(build('high'), { effort: 'high' })
})

test('AirJelly reasoning level "ultra" lifts OpenRouter budget above plain high', () => {
  const init = {
    method: 'POST',
    body: JSON.stringify({ model: 'anthropic/claude-sonnet-4.6', messages: [] }),
  }
  const next = applyAirJellyOpenRouterReasoningRequestBody(
    init,
    createConfig({
      provider: 'openrouter',
      model: 'anthropic/claude-sonnet-4.6',
      reasoningLevel: 'ultra',
    })
  ) as typeof init

  const reasoning = JSON.parse(next.body).reasoning
  assert.equal(reasoning.effort, 'high')
  assert.equal(typeof reasoning.max_tokens, 'number')
  assert.ok(reasoning.max_tokens > 0)
})

test('AirJelly reasoning maps run strategy to OpenRouter effort', () => {
  const init = {
    method: 'POST',
    body: JSON.stringify({
      model: 'anthropic/claude-sonnet-4.6',
      messages: [],
    }),
  }

  const next = applyAirJellyOpenRouterReasoningRequestBody(
    init,
    createConfig({
      provider: 'openrouter',
      model: 'anthropic/claude-sonnet-4.6',
      thinkingDepth: 'deep',
    })
  ) as typeof init

  assert.deepEqual(JSON.parse(next.body).reasoning, {
    effort: 'high',
  })
})

test('AirJelly reasoning leaves non-reasoning OpenRouter request bodies untouched', () => {
  const init = {
    method: 'POST',
    body: JSON.stringify({
      model: 'gpt-4o-mini',
      messages: [],
    }),
  }

  const next = applyAirJellyOpenRouterReasoningRequestBody(
    init,
    createConfig({
      provider: 'openrouter',
      model: 'gpt-4o-mini',
    })
  )

  assert.equal(next, init)
})

test('AirJelly Gateway agent-model URL only receives explicit tier selections', () => {
  assert.equal(
    buildAirJellyAgentModelUrl('https://gateway.test/', 'pro'),
    'https://gateway.test/api/ai/agent-model?tier=pro'
  )
  assert.equal(
    buildAirJellyAgentModelUrl('https://gateway.test/', 'auto'),
    'https://gateway.test/api/ai/agent-model'
  )
  assert.equal(
    buildAirJellyAgentModelUrl('https://gateway.test/', 'anthropic/claude-sonnet-4.6'),
    'https://gateway.test/api/ai/agent-model'
  )
})

test('AirJelly Gateway agent-model cache expires by TTL and can be cleared explicitly', async () => {
  const originalFetch = globalThis.fetch
  let now = 1_000
  let gatewayCalls = 0

  globalThis.fetch = (async (input) => {
    const url = String(input)
    if (!url.includes('/api/ai/agent-model')) return new Response('unexpected request', { status: 500 })

    gatewayCalls += 1
    return new Response(
      JSON.stringify({
        provider: 'openrouter',
        model: `gateway-model-${gatewayCalls}`,
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    )
  }) as typeof fetch

  try {
    const client = new AirJellyGatewayClient(
      {
        getUserDataPath: () => tmpdir(),
        getAppVersion: () => 'test',
      },
      {
        configCacheTtlMs: 10,
        now: () => now,
      }
    )
    ;(client as any).accessToken = 'test-access'

    const first = await client.getAgentModelConfig('https://gateway.example.test', 'pro')
    const second = await client.getAgentModelConfig('https://gateway.example.test', 'pro')
    assert.equal(first.model, 'gateway-model-1')
    assert.equal(second.model, 'gateway-model-1')
    assert.equal(gatewayCalls, 1)

    now += 11
    const afterTtl = await client.getAgentModelConfig('https://gateway.example.test', 'pro')
    assert.equal(afterTtl.model, 'gateway-model-2')
    assert.equal(gatewayCalls, 2)

    client.clearRuntimeConfigCache()
    const afterClear = await client.getAgentModelConfig('https://gateway.example.test', 'pro')
    assert.equal(afterClear.model, 'gateway-model-3')
    assert.equal(gatewayCalls, 3)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('AirJelly Gateway aborts agent-model requests when the request timeout elapses', async () => {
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
    const client = new AirJellyGatewayClient(
      {
        getUserDataPath: () => tmpdir(),
        getAppVersion: () => 'test',
      },
      {
        configCacheTtlMs: 0,
        requestTimeoutMs: 5,
      }
    )
    ;(client as any).accessToken = 'test-access'

    await assert.rejects(
      Promise.race([
        client.getAgentModelConfig('https://gateway.example.test', 'pro'),
        new Promise((_resolve, reject) => {
          setTimeout(() => reject(new Error('client did not abort gateway request')), 50)
        }),
      ]),
      /请求超时|timeout|did not abort/i
    )
    assert.equal(observedSignal?.aborted, true)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('AirJelly Gateway clears cached agent-model config when headless session changes', async () => {
  const originalFetch = globalThis.fetch
  const gatewayAuthHeaders: string[] = []
  let gatewayCalls = 0
  let refreshCalls = 0

  globalThis.fetch = (async (input, init) => {
    const url = String(input)
    if (url.includes('/auth/v1/token?grant_type=refresh_token')) {
      refreshCalls += 1
      assert.equal(JSON.parse(String(init?.body)).refresh_token, 'second-refresh')
      return new Response(
        JSON.stringify({
          access_token: 'second-access',
          refresh_token: 'second-refresh',
          expires_in: 3600,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    }

    if (!url.includes('/api/ai/agent-model')) return new Response('unexpected request', { status: 500 })

    gatewayCalls += 1
    gatewayAuthHeaders.push(new Headers(init?.headers).get('Authorization') ?? '')
    return new Response(
      JSON.stringify({
        provider: 'openrouter',
        model: `gateway-model-${gatewayCalls}`,
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    )
  }) as typeof fetch

  try {
    const client = new AirJellyGatewayClient({
      getUserDataPath: () => tmpdir(),
      getAppVersion: () => 'test',
    })
    ;(client as any).accessToken = 'first-access'
    ;(client as any).refreshToken = 'first-refresh'

    const first = await client.getAgentModelConfig('https://gateway.example.test', 'pro')
    assert.equal(first.model, 'gateway-model-1')

    client.configureHeadlessSession('second-refresh')
    const afterSessionChange = await client.getAgentModelConfig(
      'https://gateway.example.test',
      'pro'
    )
    assert.equal(afterSessionChange.model, 'gateway-model-2')

    assert.equal(gatewayCalls, 2)
    assert.equal(refreshCalls, 1)
    assert.deepEqual(gatewayAuthHeaders, ['Bearer first-access', 'Bearer second-access'])
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('AirJelly Gateway stops reusing cached invalid issuer sessions after refresh fails', async () => {
  const userDataPath = await mkdtemp(join(tmpdir(), 'velaros-airjelly-session-'))
  const originalFetch = globalThis.fetch
  const gatewayAuthHeaders: string[] = []
  let refreshCalls = 0

  await writeFile(
    join(userDataPath, 'airjelly-session.json'),
    JSON.stringify({
      access_token: 'bad-access',
      refresh_token: 'bad-refresh',
      expires_at: Math.floor(Date.now() / 1000) + 3600,
    })
  )

  globalThis.fetch = (async (input, init) => {
    const url = String(input)
    if (url.includes('/auth/v1/token?grant_type=refresh_token')) {
      refreshCalls += 1
      return new Response('invalid refresh', { status: 400 })
    }

    gatewayAuthHeaders.push(new Headers(init?.headers).get('Authorization') ?? '')
    return new Response('Your authentication token is not from a valid issuer.', { status: 401 })
  }) as typeof fetch

  try {
    const client = new AirJellyGatewayClient({
      getUserDataPath: () => userDataPath,
      getAppVersion: () => 'test',
      openExternal: async () => undefined,
    }, {
      airJellyAuthStoragePath: join(userDataPath, 'isolated-airjelly-auth.json'),
    })
    ;(client as any).interactiveLoginAllowed = false

    const firstResponse = await client.fetch(
      'https://gateway.example.test',
      'https://gateway.example.test/api/ai/agent-model',
      { method: 'GET' }
    )
    assert.equal(firstResponse.status, 401)

    await assert.rejects(
      () =>
        client.fetch('https://gateway.example.test', 'https://gateway.example.test/api/ai/agent-model', {
          method: 'GET',
        }),
      /AirJelly 无头 session 不可用/
    )

    assert.deepEqual(gatewayAuthHeaders, ['Bearer bad-access'])
    assert.ok(refreshCalls >= 1)
  } finally {
    globalThis.fetch = originalFetch
    await rm(userDataPath, { recursive: true, force: true })
  }
})

test('AirJelly dynamic adapter maps selected models to Gateway tiers', () => {
  assert.equal(resolveAirJellyGatewayTier('lite'), 'lite')
  assert.equal(resolveAirJellyGatewayTier('pro'), 'pro')
  assert.equal(resolveAirJellyGatewayTier('ultra'), 'ultra')
  assert.equal(resolveAirJellyGatewayTier('auto'), null)
  assert.equal(resolveAirJellyGatewayTier('anthropic/claude-sonnet-4.6'), null)
})
