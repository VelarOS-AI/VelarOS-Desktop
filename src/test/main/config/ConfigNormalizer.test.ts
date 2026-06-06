/**
 * @test-meta
 * title: 配置归一化器
 * summary: 主进程 · 配置：验证 provider runtime 启用状态不会被当前聊天配置反向强制开启。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { ConfigStoreNormalizer } from '../../../main/config/Normalizer'

test('ConfigStoreNormalizer preserves disabled state for the current chat provider runtime', () => {
  const normalizer = new ConfigStoreNormalizer()
  const normalized = normalizer.normalizeStore({
    chat: {
      provider: 'anthropic',
      apiKey: 'chat-anthropic-key',
      baseURL: 'https://api.anthropic.com/v1',
      model: 'claude-sonnet-4-6',
      systemPromptAppend: '',
    },
    system: {
      providerRuntimeConfigs: [
        {
          provider: 'anthropic',
          enabled: false,
          apiKey: '',
          baseURL: 'https://api.anthropic.com/v1',
          defaultModel: 'claude-sonnet-4-6',
        },
      ],
    },
  } as any)
  const runtimeConfig = normalized.system.providerRuntimeConfigs.find(
    (config) => config.provider === 'anthropic'
  )

  assert.equal(runtimeConfig?.enabled, false)
  assert.equal(runtimeConfig?.apiKey, 'chat-anthropic-key')
})
