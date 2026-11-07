import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { StreamUsageTelemetryPayload } from '@velaros/ipc/protocol'

import type { ModelPricingCatalog } from '@velaros-ai/velaros/model/contracts'

import { BuiltInDesktopModelProviderPresets } from '@shared/DesktopModelCatalog'
import { createUsageLedger, updateUsageLedger } from '@/hooks/chat/state/session/chatUsageLedger'
import {
  buildTokenUsageOverview,
  createTokenUsageOverviewBuilder,
} from '@/pages/tokenUsagePage.model'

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

let usageRequest = 0

function usage(fields: Partial<StreamUsageTelemetryPayload>): StreamUsageTelemetryPayload {
  return {
    kind: 'usage-telemetry',
    requestId: `fixture-${++usageRequest}`,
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

void test('missing provider usage keeps complete cost unknown while retaining known totals', () => {
  const result = overview([
    usage({ requestId: 'known', provider: 'openai' }),
    usage({
      requestId: 'lost',
      provider: 'openai',
      inputTokens: null,
      outputTokens: null,
      totalTokens: null,
      coverage: 'unknown',
    }),
  ])
  assert.equal(result.hasUnpricedUsage, true)
  assert.equal(result.inputTokens, 1_000_000)
  assert.equal(result.costUsd, 2)
  assert.equal(result.unknownRequests, 1)
})

void test('a live overview corrects old usage, removes unknown totals and keeps its earlier result immutable', () => {
  const session = {
    selectedProvider: null,
    selectedModel: '',
    turnContexts: [],
    runtime: {
      usageTelemetry: createUsageLedger([
        usage({ requestId: 'known', provider: 'openai' }),
        usage({
          requestId: 'late',
          provider: 'openai',
          coverage: 'unknown',
          inputTokens: null,
          outputTokens: null,
          totalTokens: null,
        }),
      ]),
    },
  }
  const build = createTokenUsageOverviewBuilder({
    selection: { mode: 'month' },
    locale: 'zh-CN',
    now,
    pricingCatalog,
  })
  const before = build([session])
  session.runtime.usageTelemetry = updateUsageLedger(
    session.runtime.usageTelemetry,
    usage({
      requestId: 'late',
      provider: 'openai',
      timestamp: now + 86400000,
      coverage: 'known',
      costUsd: 1.5,
    })
  )
  const after = build([session])
  assert.equal(after.inputTokens, 2_000_000)
  assert.equal(after.costUsd, 3.5)
  assert.equal(after.unknownRequests, 0)
  assert.equal(after.hasUnpricedUsage, false)
  assert.equal(after.models[0].totalTokens, 2_000_000)
  assert.equal(
    after.buckets.reduce((sum, bucket) => sum + bucket.totalTokens, 0),
    2_000_000
  )
  assert.equal(before.inputTokens, 1_000_000)
  assert.equal(before.unknownRequests, 1)
  assert.equal(before.hasUnpricedUsage, true)
  assert.deepEqual(after, build([session]))
})

void test('reported request model survives a later same-turn model selection and catalog changes rebuild estimates', () => {
  const session = {
    selectedProvider: null,
    selectedModel: 'different-model',
    turnContexts: [
      {
        id: 'later-model-context',
        turn: 1,
        timestamp: now - 60000,
        roleRuntimeModel: {
          provider: 'openai',
          model: 'different-model',
          providerModel: 'different-model',
          contextWindow: 64000,
          resolutionSource: 'chat-config' as const,
          resolutionTrace: [],
          fallbackReason: null,
        },
      },
    ],
    runtime: {
      usageTelemetry: createUsageLedger([usage({ requestId: 'cost', provider: 'openai' })]),
    },
  }
  const common = { selection: { mode: 'month' as const }, locale: 'en-US' as const, now }
  const first = createTokenUsageOverviewBuilder({ ...common, pricingCatalog })([session])
  const nextCatalog = {
    ...pricingCatalog,
    entries: pricingCatalog.entries.map((entry) => ({ ...entry, inputUsdPerMillion: 4 })),
  }
  const second = createTokenUsageOverviewBuilder({ ...common, pricingCatalog: nextCatalog })([
    session,
  ])
  assert.equal(first.models[0].model, 'openai/gpt-5.5')
  assert.equal(first.costUsd, 2)
  assert.equal(second.costUsd, 4)
})

void test('known costs survive missing pricing and unknown usage in model and daily totals', () => {
  const result = overview([
    usage({ requestId: 'priced', provider: 'openai' }),
    usage({ requestId: 'unpriced', provider: 'openai', model: 'unknown-model' }),
    usage({ requestId: 'reported', provider: 'openai', costUsd: 0.5 }),
    usage({
      requestId: 'missing',
      provider: 'openai',
      coverage: 'unknown',
      inputTokens: null,
      outputTokens: null,
      totalTokens: null,
    }),
  ])
  assert.equal(result.costUsd, 2.5)
  assert.equal(
    result.models.reduce((sum, model) => sum + model.costUsd, 0),
    2.5
  )
  assert.equal(
    result.buckets.reduce((sum, bucket) => sum + bucket.costUsd, 0),
    2.5
  )
  assert.equal(result.totalTokens, 3_000_000)
  assert.equal(result.hasUnpricedUsage, true)
})

void test('missing costs contribute zero without inventing charges', () => {
  assert.equal(overview([]).costUsd, 0)
  assert.equal(overview([usage({ provider: 'openai', model: 'unknown-model' })]).costUsd, 0)
  assert.equal(overview([usage({ provider: 'openai', costUsd: 0 })]).costUsd, 0)
})
