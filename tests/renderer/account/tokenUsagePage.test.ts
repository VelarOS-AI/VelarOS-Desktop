import { describe, expect, test } from 'bun:test'

import type { ModelPricingCatalog, StreamUsageTelemetryPayload } from '@velaros/core/types'

import type { ChatTurnContextSnapshot } from '../../../src/renderer/src/hooks/chat'
import {
  buildTokenUsageOverview,
  inferTokenUsageRangeMode,
  type TokenUsageSourceSession,
} from '../../../src/renderer/src/pages/tokenUsagePage.model'

function timestamp(day: number, hour = 12): number {
  return new Date(2026, 6, day, hour).getTime()
}

function usage(overrides: Partial<StreamUsageTelemetryPayload>): StreamUsageTelemetryPayload {
  return {
    kind: 'usage-telemetry',
    turn: 1,
    model: 'auto',
    inputTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    reasoningTokens: null,
    source: 'provider',
    confidence: 'high',
    timestamp: timestamp(12),
    ...overrides,
  }
}

function turnContext(overrides: Partial<ChatTurnContextSnapshot>): ChatTurnContextSnapshot {
  return {
    id: 'context-1',
    timestamp: timestamp(12),
    turn: 1,
    roleId: null,
    roleLabel: null,
    roleDescription: null,
    workflowType: null,
    roleExpectedOutput: null,
    roleSkillMarkdown: null,
    roleRouteNote: null,
    roleRuntimeModel: null,
    systemPrompt: '',
    devEnvironmentContext: null,
    stableCutoff: 0,
    promptSegments: [],
    skippedPromptSegments: [],
    recalledMemories: [],
    messages: [],
    allowedTools: [],
    enabledToolCategories: [],
    clientRequest: null,
    assistantResponse: null,
    ...overrides,
  }
}

function session(
  entries: StreamUsageTelemetryPayload[],
  contexts: ChatTurnContextSnapshot[] = []
): TokenUsageSourceSession {
  return {
    selectedProvider: null,
    selectedModel: '',
    runtime: { usageTelemetry: entries },
    turnContexts: contexts,
  }
}

const PricingCatalog: ModelPricingCatalog = {
  currency: 'USD',
  version: 'test',
  updatedAt: '2026-07-11T00:00:00.000Z',
  expiresAt: '2026-07-12T00:00:00.000Z',
  entries: [
    {
      provider: 'deepseek',
      model: 'deepseek/deepseek-v4-pro',
      aliases: ['deepseek-v4-pro'],
      inputUsdPerMillion: 0.435,
      outputUsdPerMillion: 0.87,
      source: 'server-override',
    },
  ],
}

describe('token usage page model', () => {
  test('aggregates persisted telemetry and estimates missing gateway cost from providerModel', () => {
    const overview = buildTokenUsageOverview({
      locale: 'zh-CN',
      now: timestamp(12),
      selection: { mode: 'month', anchorDate: '2026-07-12' },
      pricingCatalog: PricingCatalog,
      sessions: [
        session(
          [
            usage({
              timestamp: timestamp(12, 10),
              inputTokens: 1_000_000,
              outputTokens: 1_000_000,
              totalTokens: 2_000_000,
            }),
            usage({
              turn: 2,
              timestamp: timestamp(11, 18),
              provider: 'openai',
              model: 'openai/gpt-5.4',
              inputTokens: 1_000,
              outputTokens: 500,
              totalTokens: 1_500,
              costUsd: 0.25,
            }),
            usage({
              timestamp: timestamp(1),
              inputTokens: 10,
              outputTokens: 5,
              totalTokens: 15,
            }),
          ],
          [
            turnContext({
              timestamp: timestamp(12, 10),
              roleRuntimeModel: {
                provider: 'airjelly',
                model: 'auto',
                providerModel: 'deepseek/deepseek-v4-pro',
                resolutionSource: 'chat-config',
                resolutionTrace: [],
              },
            }),
          ]
        ),
      ],
    })

    expect(overview.inputTokens).toBe(1_001_010)
    expect(overview.outputTokens).toBe(1_000_505)
    expect(overview.totalTokens).toBe(2_001_515)
    expect(overview.costUsd).toBeCloseTo(1.555, 3)
    expect(overview.hasEstimatedCost).toBe(true)
    expect(overview.hasUnpricedUsage).toBe(true)
    expect(overview.models.map((model) => model.label)).toEqual([
      'DeepSeek V4 Pro',
      'GPT 5.4',
      '自动选择',
    ])
  })

  test('does not represent missing server pricing as zero cost', () => {
    const overview = buildTokenUsageOverview({
      locale: 'en-US',
      now: timestamp(12),
      selection: { mode: 'day', anchorDate: '2026-07-12' },
      sessions: [
        session([
          usage({
            provider: 'openai',
            model: 'openai/unpriced-model',
            inputTokens: 100,
            outputTokens: 50,
            totalTokens: 150,
          }),
        ]),
      ],
      pricingCatalog: PricingCatalog,
    })

    expect(overview.costUsd).toBe(0)
    expect(overview.hasEstimatedCost).toBe(false)
    expect(overview.hasUnpricedUsage).toBe(true)
    expect(overview.models[0]?.hasUnpricedUsage).toBe(true)
  })

  test('builds 24 hourly buckets for the selected day', () => {
    const overview = buildTokenUsageOverview({
      locale: 'en-US',
      now: timestamp(12, 17),
      selection: { mode: 'day', anchorDate: '2026-07-12' },
      sessions: [
        session([
          usage({
            timestamp: timestamp(12, 9),
            provider: 'openai',
            model: 'openai/gpt-5.4',
            inputTokens: 80,
            outputTokens: 20,
            totalTokens: 100,
          }),
        ]),
      ],
    })

    expect(overview.buckets).toHaveLength(24)
    expect(overview.buckets[9]?.totalTokens).toBe(100)
    expect(overview.buckets[8]?.totalTokens).toBe(0)
    expect(overview.hasUnpricedUsage).toBe(true)
  })

  test('builds a Monday-to-Sunday range for the selected week', () => {
    const overview = buildTokenUsageOverview({
      locale: 'en-US',
      now: timestamp(12),
      selection: { mode: 'week', anchorDate: '2026-07-12' },
      sessions: [],
    })

    expect(overview.buckets.map((bucket) => bucket.key)).toEqual([
      '2026-07-06',
      '2026-07-07',
      '2026-07-08',
      '2026-07-09',
      '2026-07-10',
      '2026-07-11',
      '2026-07-12',
    ])
  })

  test('uses an explicitly selected custom date range', () => {
    const overview = buildTokenUsageOverview({
      locale: 'zh-CN',
      now: timestamp(12),
      selection: {
        mode: 'custom',
        startDate: '2026-07-08',
        endDate: '2026-07-12',
      },
      sessions: [],
    })

    expect(overview.buckets.map((bucket) => bucket.key)).toEqual([
      '2026-07-08',
      '2026-07-09',
      '2026-07-10',
      '2026-07-11',
      '2026-07-12',
    ])
  })

  test('recognizes preset-aligned ranges selected from the calendar', () => {
    expect(inferTokenUsageRangeMode('2026-07-12', '2026-07-12')).toBe('day')
    expect(inferTokenUsageRangeMode('2026-07-06', '2026-07-12')).toBe('week')
    expect(inferTokenUsageRangeMode('2026-07-01', '2026-07-31')).toBe('month')
    expect(inferTokenUsageRangeMode('2026-07-08', '2026-07-12')).toBe('custom')
  })

  test('caps presets at today and starts no earlier than account registration', () => {
    const overview = buildTokenUsageOverview({
      locale: 'zh-CN',
      now: timestamp(12),
      minimumDate: '2026-07-10',
      selection: { mode: 'month', anchorDate: '2026-07-12' },
      sessions: [],
    })

    expect(overview.buckets.map((bucket) => bucket.key)).toEqual([
      '2026-07-10',
      '2026-07-11',
      '2026-07-12',
    ])
  })
})
