/**
 * @test-meta
 * title: Context Semantic Summarizer
 * summary: 主进程 · Agent：验证语义摘要模型选择复用统一 provider 可用性规则。
 * area: main
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'
import type { LanguageModel } from 'ai'

import { resolveSummarizerLanguageModel } from '@velaros/agent-runtime'

function createLanguageModel(id: string): LanguageModel {
  return { modelId: id } as unknown as LanguageModel
}

test('resolveSummarizerLanguageModel falls back to main model when the configured provider is disabled', async () => {
  const mainModel = createLanguageModel('main-model')
  let resolveCalls = 0

  const result = await resolveSummarizerLanguageModel({
    mainModel: () => mainModel,
    summarizer: { provider: 'anthropic', model: 'claude-sonnet-4-6' },
    providerRuntimeConfigs: [
      {
        provider: 'anthropic',
        enabled: false,
        apiKey: 'disabled-anthropic-key',
        baseURL: 'https://api.anthropic.com/v1',
        defaultModel: 'claude-sonnet-4-6',
      },
    ],
    resolveConfigured: async () => {
      resolveCalls += 1
      return {
        provider: () => createLanguageModel('disabled-provider-model'),
        model: 'claude-sonnet-4-6',
        resolutionSource: 'chat-config',
      }
    },
    log: { warn: () => {} },
  })

  assert.equal(result, mainModel)
  assert.equal(resolveCalls, 0)
})

test('resolveSummarizerLanguageModel falls back to main model when Custom Adapter has no source', async () => {
  const mainModel = createLanguageModel('main-model')
  let resolveCalls = 0

  const result = await resolveSummarizerLanguageModel({
    mainModel: () => mainModel,
    summarizer: { provider: 'custom', model: 'custom-model' },
    providerRuntimeConfigs: [
      {
        provider: 'custom',
        enabled: true,
        apiKey: 'custom-key',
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
    resolveConfigured: async () => {
      resolveCalls += 1
      return {
        provider: () => createLanguageModel('custom-provider-model'),
        model: 'custom-model',
        resolutionSource: 'chat-config',
      }
    },
    log: { warn: () => {} },
  })

  assert.equal(result, mainModel)
  assert.equal(resolveCalls, 0)
})
