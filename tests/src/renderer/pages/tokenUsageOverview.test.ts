import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { StreamUsageTelemetryPayload } from '@velaros/ipc/protocol'

import type { ModelPricingCatalog } from '@velaros-ai/model/contracts'

import { BuiltInDesktopModelProviderPresets } from '@shared/model/DesktopModelCatalog'
import { buildTokenUsageOverview } from '@/pages/tokenUsagePage.model'

const now = new Date(2026, 8, 26, 18, 0).getTime()
const openAiLabel = BuiltInDesktopModelProviderPresets.find(
  (preset) => preset.id === 'openai'
)?.label

const pricingCatalog: ModelPricingCatalog = {
  currency: 'USD',
  version: 'test',
  updatedAt: '2026-09-01',
  expiresAt: '2026-12-31',
  entries: [
    {
      provider: 'openai',
      model: 'gpt-5.5',
      aliases: [],
      inputUsdPerMillion: 2,
      outputUsdPerMillion: 8,
      source: 'test',
    },
  ],
}

function usage(fields: Partial<StreamUsageTelemetryPayload>): StreamUsageTelemetryPayload {
  return {
    kind: 'usage-telemetry',
    timestamp: now - 60_000,
    turn: 1,
    model: 'openai/gpt-5.5',
    inputTokens: 1_000_000,
    outputTokens: 0,
    totalTokens: 1_000_000,
    reasoningTokens: null,
    source: 'provider',
    confidence: 'high',
    ...fields,
  }
}

function overview(usageTelemetry: StreamUsageTelemetryPayload[]) {
  return buildTokenUsageOverview({
    sessions: [
      {
        // 用默认模型的会话自己不记服务商
        selectedProvider: null,
        selectedModel: '',
        runtime: { usageTelemetry },
        turnContexts: [],
      },
    ],
    selection: { mode: 'month' },
    locale: 'zh-CN',
    now,
    pricingCatalog,
  })
}

void test('usage recorded with its provider is priced and labelled by that provider', () => {
  const result = overview([usage({ provider: 'openai' })])
  assert.equal(result.hasUnpricedUsage, false)
  assert.equal(result.costUsd, 2)
  assert.equal(result.models[0]?.provider, openAiLabel)
})

void test('older usage without a provider falls back to the prefix of its model id', () => {
  const result = overview([usage({})])
  assert.equal(result.hasUnpricedUsage, false)
  assert.equal(result.costUsd, 2)
  assert.equal(result.models[0]?.provider, openAiLabel)
})
