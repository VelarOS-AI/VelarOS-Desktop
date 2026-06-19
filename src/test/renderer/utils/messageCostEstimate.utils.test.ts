/**
 * @test-meta
 * title: 成本估算工具函数
 * summary: 渲染层 · 工具函数工具函数：成本估算的纯函数逻辑、输入输出与边界条件。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import type { ChatMessage, DebugModelMessage } from '@velaros/core/types'
import { estimateContextUsage } from '@velaros/core/utils/contextUsage'

import type { ChatTurnContextSnapshot } from '../../../renderer/src/hooks/chat'
import {
  estimateAssistantMessageCost,
  estimateSessionCost,
  formatMessageCostEstimate,
  resolveLatestRuntimeCostModel,
} from '../../../renderer/src/utils/chat/messageCostEstimate.utils'

function createChatMessage(role: ChatMessage['role'], text: string, index: number): ChatMessage {
  return {
    id: `message-${index}`,
    role,
    blocks: [
      {
        type: 'text',
        text,
      },
    ],
    timestamp: index,
  }
}

function createTurnContext(input: {
  id?: string
  timestamp?: number
  turn?: number
  messages: DebugModelMessage[]
  assistantResponse: unknown
  runtimeModel?: Partial<NonNullable<ChatTurnContextSnapshot['roleRuntimeModel']>>
}): ChatTurnContextSnapshot {
  const runtimeModel = input.runtimeModel ?? {}

  return {
    id: input.id ?? 'turn-context-1',
    timestamp: input.timestamp ?? 10,
    turn: input.turn ?? 1,
    roleId: 'chat',
    roleLabel: 'Chat',
    roleDescription: '',
    workflowType: 'chat',
    roleExpectedOutput: 'conversation',
    roleSkillMarkdown: '',
    roleRouteNote: '',
    roleRuntimeModel: {
      provider: runtimeModel.provider ?? 'openai',
      model: runtimeModel.model ?? 'gpt-5.4-mini',
      contextWindow: runtimeModel.contextWindow ?? 128_000,
      resolutionSource: 'chat-config',
      resolutionTrace: [
        {
          provider: runtimeModel.provider ?? 'openai',
          model: runtimeModel.model ?? 'gpt-5.4-mini',
          status: 'selected',
        },
      ],
      fallbackReason: null,
    },
    systemPrompt: 'runtime system prompt',
    devEnvironmentContext: null,
    stableCutoff: 0,
    promptSegments: [],
    skippedPromptSegments: [],
    recalledMemories: [],
    messages: input.messages,
    allowedTools: [],
    enabledToolCategories: [],
    clientRequest: null,
    assistantResponse: input.assistantResponse,
  }
}

test('session cost estimate sums visible assistant answers and formats locale currency', () => {
  const estimate = estimateSessionCost({
    provider: 'openai',
    model: 'gpt-5.4-mini',
    messages: [
      createChatMessage('user', 'hello', 1),
      createChatMessage('assistant', 'hi there', 2),
    ],
  })

  assert.ok(estimate)
  assert.equal(estimate.turnCount, 1)
  assert.equal(estimate.isRuntimeBacked, false)
  assert.ok(estimate.usd > 0)
  assert.match(formatMessageCostEstimate('en-US', estimate.usd), /^\$/u)
  assert.match(formatMessageCostEstimate('zh-CN', estimate.usd), /^¥/u)
})

test('session cost estimate prefers provider token usage when available', () => {
  const estimate = estimateSessionCost({
    provider: 'openai',
    model: 'gpt-5.4-mini',
    messages: [
      createChatMessage('user', 'hello', 1),
      createChatMessage('assistant', 'hi there', 2),
    ],
    usageTelemetry: [
      {
        kind: 'usage-telemetry',
        turn: 1,
        provider: 'openai',
        model: 'gpt-5.4-mini',
        inputTokens: 1_000,
        outputTokens: 500,
        totalTokens: 1_500,
        reasoningTokens: null,
        cachedInputTokens: null,
        source: 'provider',
        confidence: 'high',
        timestamp: 10,
      },
    ],
  })

  assert.ok(estimate)
  assert.equal(estimate.isRuntimeBacked, true)
  assert.equal(estimate.usageSource, 'provider')
  assert.equal(estimate.confidence, 'high')
  assert.equal(estimate.inputTokens, 1_000)
  assert.equal(estimate.outputTokens, 500)
  assert.equal(estimate.turnCount, 1)
})

test('session cost estimate prefers runtime visible output tokens when available', () => {
  const estimate = estimateSessionCost({
    provider: 'openai',
    model: 'gpt-5.4-mini',
    messages: [
      createChatMessage('user', 'hello', 1),
      createChatMessage('assistant', 'hi there', 2),
    ],
    usageTelemetry: [
      {
        kind: 'usage-telemetry',
        turn: 1,
        provider: 'openai',
        model: 'gpt-5.4-mini',
        inputTokens: 1_000,
        outputTokens: 500,
        visibleOutputTokens: 25,
        totalTokens: 1_500,
        reasoningTokens: 475,
        cachedInputTokens: null,
        source: 'provider',
        confidence: 'high',
        timestamp: 10,
      },
    ],
  })

  assert.ok(estimate)
  assert.equal(estimate.isRuntimeBacked, true)
  assert.equal(estimate.outputTokens, 25)
})

test('session cost estimate uses provider-reported cost when available', () => {
  const estimate = estimateSessionCost({
    provider: 'openai',
    model: 'gpt-5.4-mini',
    messages: [
      createChatMessage('user', 'hello', 1),
      createChatMessage('assistant', 'hi there', 2),
    ],
    usageTelemetry: [
      {
        kind: 'usage-telemetry',
        turn: 1,
        provider: 'openai',
        model: 'gpt-5.4-mini',
        inputTokens: 1,
        outputTokens: 1,
        totalTokens: 2,
        reasoningTokens: null,
        cachedInputTokens: null,
        costUsd: 0.42,
        source: 'gateway-cost',
        confidence: 'high',
        timestamp: 10,
      },
    ],
  })

  assert.ok(estimate)
  assert.equal(estimate.isRuntimeBacked, true)
  assert.equal(estimate.usageSource, 'gateway-cost')
  assert.equal(estimate.usd, 0.42)
})

test('session cost estimate keeps the visible-message token scope', () => {
  const runtimeMessages: DebugModelMessage[] = [
    {
      role: 'user',
      content: 'runtime prompt '.repeat(100),
    },
  ]
  const estimate = estimateSessionCost({
    provider: 'openai',
    model: 'gpt-5.4-mini',
    messages: [
      createChatMessage('user', 'short visible question', 1),
      createChatMessage('assistant', 'short visible answer', 2),
    ],
    turnContexts: [
      createTurnContext({
        messages: runtimeMessages,
        assistantResponse: 'runtime answer',
      }),
    ],
  })

  assert.ok(estimate)
  assert.equal(estimate.isRuntimeBacked, false)
  assert.equal(
    estimate.inputTokens,
    estimateContextUsage('gpt-5.4-mini', '', [{ role: 'user', content: 'short visible question' }])
      .estimatedTokens
  )
})

test('assistant message cost uses runtime turn context when selected model is automatic', () => {
  const runtimeMessages: DebugModelMessage[] = [
    {
      role: 'user',
      content: 'runtime prompt '.repeat(100),
    },
  ]
  const estimate = estimateAssistantMessageCost({
    provider: 'airjelly',
    model: 'auto',
    question: 'short visible question',
    answer: 'short visible answer',
    turnContexts: [
      createTurnContext({
        messages: runtimeMessages,
        assistantResponse: 'runtime answer',
      }),
    ],
  })

  assert.ok(estimate)
  assert.equal(
    estimate.inputTokens,
    estimateContextUsage('gpt-5.4-mini', '', [{ role: 'user', content: 'short visible question' }])
      .estimatedTokens
  )
})

test('assistant message cost resolves AirJelly gateway model ids', () => {
  const estimate = estimateAssistantMessageCost({
    provider: 'airjelly',
    model: 'anthropic/us.anthropic.claude-sonnet-4-6',
    question: 'short visible question',
    answer: 'short visible answer',
  })

  assert.ok(estimate)
  assert.ok(estimate.usd > 0)
})

test('assistant message cost resolves AirJelly runtime gateway model ids', () => {
  const runtimeMessages: DebugModelMessage[] = [
    {
      role: 'user',
      content: 'runtime prompt',
    },
  ]
  const estimate = estimateAssistantMessageCost({
    provider: 'airjelly',
    model: 'auto',
    question: 'short visible question',
    answer: 'short visible answer',
    turnContexts: [
      createTurnContext({
        messages: runtimeMessages,
        assistantResponse: 'runtime answer',
        runtimeModel: {
          provider: 'airjelly',
          model: 'anthropic/us.anthropic.claude-sonnet-4-6',
        },
      }),
    ],
  })

  assert.ok(estimate)
  assert.ok(estimate.usd > 0)
})

test('runtime cost model resolution picks the newest priced context without sorting input', () => {
  const contexts = [
    createTurnContext({
      id: 'older-priced',
      turn: 1,
      timestamp: 100,
      messages: [],
      assistantResponse: '',
      runtimeModel: {
        provider: 'openai',
        model: 'gpt-5.4-mini',
      },
    }),
    createTurnContext({
      id: 'latest-unpriced',
      turn: 3,
      timestamp: 50,
      messages: [],
      assistantResponse: '',
      runtimeModel: {
        provider: 'openai',
        model: 'not-priced-model',
      },
    }),
    createTurnContext({
      id: 'newest-priced',
      turn: 2,
      timestamp: 10,
      messages: [],
      assistantResponse: '',
      runtimeModel: {
        provider: 'anthropic',
        model: 'claude-sonnet-latest',
      },
    }),
  ]

  const model = resolveLatestRuntimeCostModel({
    provider: 'openai',
    model: 'gpt-5.4-mini',
    turnContexts: contexts,
  })

  assert.deepEqual(model, {
    provider: 'anthropic',
    model: 'claude-sonnet-latest',
  })
  assert.deepEqual(contexts.map((context) => context.id), [
    'older-priced',
    'latest-unpriced',
    'newest-priced',
  ])
})
