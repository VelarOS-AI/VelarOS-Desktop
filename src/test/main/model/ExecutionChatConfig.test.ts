/**
 * @test-meta
 * title: 执行聊天配置
 * summary: 主进程 · 模型：验证执行聊天配置的核心行为与回归场景。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { resolveExecutionChatConfig } from '../../../main/model/ExecutionChatConfig'
import type { ChatConfig, SystemConfig } from '../../../shared/types'

const openRouterChatConfig: ChatConfig = {
  provider: 'openrouter',
  apiKey: 'openrouter-key',
  baseURL: 'https://openrouter.ai/api/v1',
  model: 'openai/gpt-5',
  systemPromptAppend: '',
}

const systemRuntimeConfig = {
  providerRuntimeConfigs: [
    {
      provider: 'airjelly',
      enabled: true,
      apiKey: 'airjelly-dev',
      baseURL: 'https://airjelly.example.test',
      defaultModel: 'auto',
    },
    {
      provider: 'openrouter',
      enabled: true,
      apiKey: 'openrouter-key',
      baseURL: 'https://openrouter.ai/api/v1',
      defaultModel: 'openai/gpt-5',
    },
    {
      provider: 'anthropic',
      enabled: false,
      apiKey: 'disabled-anthropic-key',
      baseURL: 'https://api.anthropic.com/v1',
      defaultModel: 'claude-sonnet-4-6',
    },
  ],
} satisfies Pick<SystemConfig, 'providerRuntimeConfigs'>

test('resolveExecutionChatConfig uses provider runtime config when provider changes', () => {
  const result = resolveExecutionChatConfig(openRouterChatConfig, systemRuntimeConfig, {
    provider: 'airjelly',
    model: 'auto',
  })

  assert.equal(result.provider, 'airjelly')
  assert.equal(result.model, 'auto')
  assert.equal(result.apiKey, 'airjelly-dev')
  assert.equal(result.baseURL, 'https://airjelly.example.test')
})

test('resolveExecutionChatConfig keeps chat runtime when provider is unchanged', () => {
  const result = resolveExecutionChatConfig(openRouterChatConfig, systemRuntimeConfig, {
    provider: 'openrouter',
    model: 'anthropic/claude-sonnet-4.5',
  })

  assert.equal(result.provider, 'openrouter')
  assert.equal(result.model, 'anthropic/claude-sonnet-4.5')
  assert.equal(result.apiKey, 'openrouter-key')
  assert.equal(result.baseURL, 'https://openrouter.ai/api/v1')
})

test('resolveExecutionChatConfig rejects an explicitly requested disabled provider', () => {
  assert.throws(
    () =>
      resolveExecutionChatConfig(openRouterChatConfig, systemRuntimeConfig, {
        provider: 'anthropic',
        model: 'claude-sonnet-4-6',
      }),
    /未启用，不能作为本次执行的模型 provider/
  )
})

test('resolveExecutionChatConfig rejects an explicitly requested Custom Adapter provider without source', () => {
  assert.throws(
    () =>
      resolveExecutionChatConfig(
        openRouterChatConfig,
        {
          providerRuntimeConfigs: [
            ...systemRuntimeConfig.providerRuntimeConfigs,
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
          ],
        },
        {
          provider: 'custom',
          model: 'custom-model',
        }
      ),
    /Custom Adapter .*不能作为本次执行的模型 provider/
  )
})
