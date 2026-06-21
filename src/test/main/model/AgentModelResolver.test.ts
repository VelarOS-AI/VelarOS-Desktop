/**
 * @test-meta
 * title: Agent model resolver
 * summary: 主进程 · 模型：验证模型运行时解析和 run profile 派生请求参数一致。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { ChatProviderPresets, getDefaultProviderRuntimeConfig } from '@velaros/core/constants/chat'
import { DefaultSystemConfig } from '@velaros/core/constants/config'
import type { AgentProviderRuntimeConfig } from '@velaros/core/types'
import { AgentModelResolver, airJellyGatewayClient } from '@velaros/model-runtime'

async function withTemporaryEnvUnset<T>(name: string, action: () => Promise<T>): Promise<T> {
  const previous = process.env[name]
  delete process.env[name]

  try {
    return await action()
  } finally {
    if (previous === undefined) {
      delete process.env[name]
    } else {
      process.env[name] = previous
    }
  }
}

test('AgentModelResolver derives provider reasoning from auto run profile before model calls', async () => {
  const resolver = new AgentModelResolver()

  const runtime = await resolver.resolve(
    {
      provider: 'anthropic',
      model: 'claude-sonnet-4-6',
      apiKey: 'test-key',
      baseURL: '',
      runProfile: 'auto',
    },
    {
      providerRuntimeConfigs: DefaultSystemConfig.providerRuntimeConfigs,
      openRouter: DefaultSystemConfig.openRouter,
    }
  )

  const anthropicOptions = runtime.modelRequestOptions?.providerOptions?.anthropic as
    | { effort?: string }
    | undefined

  assert.equal(runtime.runProfilePolicy?.profile, 'expanded')
  assert.equal(runtime.runProfilePolicy?.defaults.thinkingDepth, 'deep')
  assert.deepEqual(runtime.modelRequestOptions?.requestPolicy, {
    temperature: 0.25,
    topP: 0.95,
    maxOutputTokens: 16_384,
  })
  assert.equal(anthropicOptions?.effort, 'high')
})

test('AgentModelResolver honors explicit thinking depth over run profile defaults', async () => {
  const resolver = new AgentModelResolver()

  const runtime = await resolver.resolve(
    {
      provider: 'anthropic',
      model: 'claude-sonnet-4-6',
      apiKey: 'test-key',
      baseURL: '',
      thinkingDepth: 'fast',
      runProfile: 'expanded',
    },
    {
      providerRuntimeConfigs: DefaultSystemConfig.providerRuntimeConfigs,
      openRouter: DefaultSystemConfig.openRouter,
    }
  )

  const anthropicOptions = runtime.modelRequestOptions?.providerOptions?.anthropic as
    | { effort?: string }
    | undefined

  assert.equal(runtime.runProfilePolicy?.profile, 'expanded')
  assert.equal(runtime.runProfilePolicy?.defaults.thinkingDepth, 'deep')
  assert.equal(anthropicOptions?.effort, 'low')
})

test('AgentModelResolver keeps the configured OpenAI-compatible gateway and custom model', async () => {
  const resolver = new AgentModelResolver()
  const providerRuntimeConfigs: AgentProviderRuntimeConfig[] = [
    {
      provider: 'freellmapi',
      enabled: true,
      apiKey: 'gateway-key',
      baseURL: 'http://localhost:3001/v1',
      defaultModel: 'gateway/custom-model',
    },
    {
      provider: 'openai',
      enabled: true,
      apiKey: 'fallback-openai-key',
      baseURL: 'https://api.openai.com/v1',
      defaultModel: 'gpt-5.5',
    },
  ]

  const runtime = await resolver.resolve(
    {
      provider: 'freellmapi',
      model: 'gateway/custom-model',
      apiKey: 'gateway-key',
      baseURL: 'http://localhost:3001/v1',
      runProfile: 'auto',
    },
    {
      providerRuntimeConfigs,
      openRouter: DefaultSystemConfig.openRouter,
    }
  )

  assert.equal(runtime.providerId, 'freellmapi')
  assert.equal(runtime.model, 'gateway/custom-model')
  assert.equal(runtime.providerModel, 'gateway/custom-model')
  assert.equal(runtime.resolutionSource, 'chat-config')
  assert.deepEqual(runtime.resolutionTrace, [
    {
      provider: 'freellmapi',
      model: 'gateway/custom-model',
      providerModel: 'gateway/custom-model',
      status: 'selected',
    },
  ])
})

test('AgentModelResolver rejects instead of falling back when current chat provider is unavailable', async () => {
  const resolver = new AgentModelResolver()
  const providerRuntimeConfigs: AgentProviderRuntimeConfig[] = [
    {
      provider: 'anthropic',
      enabled: true,
      apiKey: '',
      baseURL: 'https://api.anthropic.com/v1',
      defaultModel: 'claude-sonnet-4-6',
    },
    {
      provider: 'openai',
      enabled: true,
      apiKey: 'fallback-openai-key',
      baseURL: 'https://api.openai.com/v1',
      defaultModel: 'openai/gpt-5.5',
    },
  ]

  await assert.rejects(
    () =>
      withTemporaryEnvUnset('ANTHROPIC_API_KEY', () =>
        resolver.resolve(
          {
            provider: 'anthropic',
            model: 'claude-sonnet-4-6',
            apiKey: '',
            baseURL: 'https://api.anthropic.com/v1',
            runProfile: 'auto',
          },
          {
            providerRuntimeConfigs,
            openRouter: DefaultSystemConfig.openRouter,
          }
        )
      ),
    /系统不会自动切换到其它 provider/
  )
})

test('AgentModelResolver treats disabled current chat provider as unavailable', async () => {
  const resolver = new AgentModelResolver()
  const providerRuntimeConfigs: AgentProviderRuntimeConfig[] = [
    {
      provider: 'anthropic',
      enabled: false,
      apiKey: 'disabled-anthropic-key',
      baseURL: 'https://api.anthropic.com/v1',
      defaultModel: 'claude-sonnet-4-6',
    },
    {
      provider: 'openai',
      enabled: true,
      apiKey: 'fallback-openai-key',
      baseURL: 'https://api.openai.com/v1',
      defaultModel: 'openai/gpt-5.5',
    },
  ]

  await assert.rejects(
    () =>
      resolver.resolve(
        {
          provider: 'anthropic',
          model: 'claude-sonnet-4-6',
          apiKey: 'disabled-anthropic-key',
          baseURL: 'https://api.anthropic.com/v1',
          runProfile: 'auto',
        },
        {
          providerRuntimeConfigs,
          openRouter: DefaultSystemConfig.openRouter,
        }
      ),
    /系统不会自动切换到其它 provider/
  )
})

test('AgentModelResolver fails before model calls when current provider is unavailable', async () => {
  const resolver = new AgentModelResolver()
  const providerRuntimeConfigs: AgentProviderRuntimeConfig[] = ChatProviderPresets.map(
    ({ id: provider }) => ({
      ...getDefaultProviderRuntimeConfig(provider),
      enabled: false,
      apiKey: '',
    })
  )

  await assert.rejects(
    () =>
      resolver.resolve(
        {
          provider: 'anthropic',
          model: 'claude-sonnet-4-6',
          apiKey: 'disabled-anthropic-key',
          baseURL: 'https://api.anthropic.com/v1',
          runProfile: 'auto',
        },
        {
          providerRuntimeConfigs,
          openRouter: DefaultSystemConfig.openRouter,
        }
      ),
    /当前聊天 provider 不可用。请检查当前 provider 是否启用/
  )
})

test('AgentModelResolver uses provider runtime config apiKey for the current chat provider', async () => {
  const resolver = new AgentModelResolver()
  const providerRuntimeConfigs: AgentProviderRuntimeConfig[] = [
    {
      provider: 'openai',
      enabled: true,
      apiKey: 'runtime-openai-key',
      baseURL: 'https://api.openai.com/v1',
      defaultModel: 'openai/gpt-5.5',
    },
  ]

  const runtime = await withTemporaryEnvUnset('OPENAI_API_KEY', () =>
    resolver.resolve(
      {
        provider: 'openai',
        model: 'openai/gpt-5.5',
        apiKey: '',
        baseURL: '',
        runProfile: 'auto',
      },
      {
        providerRuntimeConfigs,
        openRouter: DefaultSystemConfig.openRouter,
      }
    )
  )

  assert.equal(runtime.providerId, 'openai')
  assert.doesNotThrow(() => runtime.provider(runtime.model))
})

test('AgentModelResolver reuses AirJelly Gateway config for the resolved runtime call', async () => {
  const resolver = new AgentModelResolver()
  const originalGetAgentModelConfig =
    airJellyGatewayClient.getAgentModelConfig.bind(airJellyGatewayClient)
  let gatewayConfigReads = 0

  airJellyGatewayClient.getAgentModelConfig = (async () => {
    gatewayConfigReads += 1
    return {
      provider: 'unknown-provider',
      model: 'unstable-runtime-model',
      contextWindow: 123_456,
    }
  }) as typeof airJellyGatewayClient.getAgentModelConfig

  try {
    const runtime = await resolver.resolve(
      {
        provider: 'airjelly',
        model: 'pro',
        apiKey: '',
        baseURL: 'https://gateway.example.test',
        runProfile: 'auto',
      },
      {
        providerRuntimeConfigs: [
          {
            provider: 'airjelly',
            enabled: true,
            apiKey: '',
            baseURL: 'https://gateway.example.test',
            defaultModel: 'pro',
          },
        ],
        openRouter: DefaultSystemConfig.openRouter,
      }
    )

    assert.equal(runtime.providerId, 'airjelly')
    assert.equal(runtime.model, 'pro')
    assert.equal(runtime.providerModel, 'unstable-runtime-model')
    assert.equal(runtime.contextWindow, 123_456)
    assert.deepEqual(runtime.resolutionTrace, [
      {
        provider: 'airjelly',
        model: 'pro',
        providerModel: 'unstable-runtime-model',
        status: 'selected',
      },
    ])

    const model = runtime.provider(runtime.model) as unknown as {
      doGenerate: (options: unknown) => Promise<unknown>
    }
    await assert.rejects(() => model.doGenerate({}), /未知 provider/)
    assert.equal(gatewayConfigReads, 1)
  } finally {
    airJellyGatewayClient.getAgentModelConfig = originalGetAgentModelConfig
  }
})

test('AgentModelResolver surfaces AirJelly Gateway metadata fallback in runtime diagnostics', async () => {
  const resolver = new AgentModelResolver()
  const originalGetAgentModelConfig =
    airJellyGatewayClient.getAgentModelConfig.bind(airJellyGatewayClient)

  airJellyGatewayClient.getAgentModelConfig = (async () => {
    throw new Error('gateway metadata unavailable')
  }) as typeof airJellyGatewayClient.getAgentModelConfig

  try {
    const runtime = await resolver.resolve(
      {
        provider: 'airjelly',
        model: 'pro',
        apiKey: '',
        baseURL: 'https://gateway.example.test',
        runProfile: 'auto',
      },
      {
        providerRuntimeConfigs: [
          {
            provider: 'airjelly',
            enabled: true,
            apiKey: '',
            baseURL: 'https://gateway.example.test',
            defaultModel: 'pro',
          },
        ],
        openRouter: DefaultSystemConfig.openRouter,
      }
    )

    assert.match(runtime.fallbackReason ?? '', /AirJelly Gateway metadata unavailable/)
    assert.equal(runtime.providerModel, 'pro')
    assert.match(runtime.fallbackReason ?? '', /gateway metadata unavailable/)
    assert.match(runtime.resolutionTrace[0]?.reason ?? '', /AirJelly Gateway metadata unavailable/)
  } finally {
    airJellyGatewayClient.getAgentModelConfig = originalGetAgentModelConfig
  }
})
