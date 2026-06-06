/**
 * @test-meta
 * title: Team model router
 * summary: 主进程 · Agent：验证子智能体模型路由与主模型 provider fallback 语义一致。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { TeamRouter } from '@velaros/agent-runtime'
import { DefaultSystemConfig } from '@velaros/core/constants/config'
import type { ChatConfig, SystemConfig } from '@velaros/core/types'

const anthropicChatConfig: ChatConfig = {
  provider: 'anthropic',
  model: 'claude-sonnet-4-6',
  apiKey: '',
  baseURL: 'https://api.anthropic.com/v1',
  systemPromptAppend: '',
}

const openRouterChatConfig: ChatConfig = {
  provider: 'openrouter',
  model: 'openai/gpt-5.5',
  apiKey: 'active-openrouter-key',
  baseURL: 'https://openrouter.ai/api/v1',
  systemPromptAppend: '',
}

test('TeamRouter falls back before creating a sub-agent runtimeOverride when the shared chat provider is unavailable', () => {
  const router = new TeamRouter()
  const systemConfig = {
    providerRuntimeConfigs: [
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
    ],
    thinkingDepth: 'balanced',
    teamModelMatrix: DefaultSystemConfig.teamModelMatrix,
    openRouter: DefaultSystemConfig.openRouter,
  } satisfies Pick<
    SystemConfig,
    'providerRuntimeConfigs' | 'thinkingDepth' | 'teamModelMatrix' | 'openRouter'
  >

  const route = router.resolve('coder', 'writer', anthropicChatConfig, systemConfig)

  assert.equal(route.runtimeOverride.provider, 'openai')
  assert.equal(route.runtimeOverride.model, 'openai/gpt-5.5')
  assert.equal(route.runtimeOverride.apiKey, 'fallback-openai-key')
  assert.match(route.trace.reason, /provider-pool fallback/)
})

test('TeamRouter keeps the active chat OpenRouter runtime over stale provider settings', () => {
  const router = new TeamRouter()
  const systemConfig = {
    providerRuntimeConfigs: [
      {
        provider: 'openrouter',
        enabled: true,
        apiKey: 'stale-openrouter-key',
        baseURL: 'https://stale-openrouter.example.test/api/v1',
        defaultModel: 'anthropic/claude-stale',
      },
    ],
    thinkingDepth: 'balanced',
    teamModelMatrix: DefaultSystemConfig.teamModelMatrix,
    openRouter: DefaultSystemConfig.openRouter,
  } satisfies Pick<
    SystemConfig,
    'providerRuntimeConfigs' | 'thinkingDepth' | 'teamModelMatrix' | 'openRouter'
  >

  const route = router.resolve('planner', 'planner', openRouterChatConfig, systemConfig)

  assert.equal(route.runtimeOverride.provider, 'openrouter')
  assert.equal(route.runtimeOverride.apiKey, 'active-openrouter-key')
  assert.equal(route.runtimeOverride.baseURL, 'https://openrouter.ai/api/v1')
})

test('TeamRouter does not treat a Custom Adapter provider without source as configured', () => {
  const router = new TeamRouter()
  const systemConfig = {
    providerRuntimeConfigs: [
      {
        provider: 'custom',
        enabled: true,
        apiKey: '',
        baseURL: '',
        defaultModel: 'custom-model',
        adapter: {
          kind: 'js',
          providerId: 'custom',
          filename: 'custom-adapter.js',
          source: '',
        },
      },
      {
        provider: 'openai',
        enabled: true,
        apiKey: 'fallback-openai-key',
        baseURL: 'https://api.openai.com/v1',
        defaultModel: 'openai/gpt-5.5',
      },
    ],
    thinkingDepth: 'balanced',
    teamModelMatrix: DefaultSystemConfig.teamModelMatrix,
    openRouter: DefaultSystemConfig.openRouter,
  } satisfies Pick<
    SystemConfig,
    'providerRuntimeConfigs' | 'thinkingDepth' | 'teamModelMatrix' | 'openRouter'
  >

  const route = router.resolve(
    'coder',
    'writer',
    {
      provider: 'custom',
      model: 'custom-model',
      apiKey: '',
      baseURL: '',
      systemPromptAppend: '',
    },
    systemConfig
  )

  assert.equal(route.runtimeOverride.provider, 'openai')
  assert.match(route.trace.reason, /provider-pool fallback from custom to openai/)
})
