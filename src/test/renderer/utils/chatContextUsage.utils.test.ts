/**
 * @test-meta
 * title: 聊天上下文工具函数
 * summary: 渲染层 · 工具函数工具函数：聊天上下文的纯函数逻辑、输入输出与边界条件。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import type { ChatMessage, DebugModelMessage } from '@velaros/core/types'
import { estimateContextUsage } from '@velaros/core/utils/contextUsage'

import type {
  ChatRuntimeContextUsageEstimate,
  ChatTurnContextSnapshot,
} from '../../../renderer/src/hooks/chat/runtime/models/chatTypes'
import { serializeMessages } from '../../../renderer/src/hooks/chat/state/session/chatSessionMessageState'
import {
  buildChatContextUsageDisplayMetrics,
  buildChatContextUsageSnapshot,
  resolveChatContextUsageIndicatorActionState,
} from '../../../renderer/src/utils/chat/chatContextUsage.utils'
import { readMessage } from '../../../renderer/src/i18n/core/i18n.shared'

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

function createTurnContext(
  messages: DebugModelMessage[],
  runtimeModel: Partial<NonNullable<ChatTurnContextSnapshot['roleRuntimeModel']>> = {}
): ChatTurnContextSnapshot {
  return {
    id: 'turn-context-1',
    timestamp: 10,
    turn: 1,
    roleId: 'chat',
    roleLabel: 'Chat',
    roleDescription: '',
    workflowType: 'chat',
    roleExpectedOutput: 'conversation',
    roleSkillMarkdown: '',
    roleRouteNote: '',
    roleRuntimeModel: {
      provider: runtimeModel.provider ?? 'openai',
      model: runtimeModel.model ?? 'gpt-5.4',
      contextWindow: runtimeModel.contextWindow,
      resolutionSource: 'chat-config',
      resolutionTrace: [
        {
          provider: 'openai',
          model: runtimeModel.model ?? 'gpt-5.4',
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
    messages,
    allowedTools: [],
    enabledToolCategories: [],
    clientRequest: null,
    assistantResponse: null,
  }
}

function createRuntimeEstimate(
  overrides: Partial<ChatRuntimeContextUsageEstimate> = {}
): ChatRuntimeContextUsageEstimate {
  return {
    model: 'gpt-5.4',
    turn: null,
    estimatedTokens: 1,
    estimatedChars: 1,
    contextWindow: 1_000_000,
    usableContextWindow: 1_000_000,
    reservedOutputTokens: 0,
    tokenPercent: 0.01,
    payloadPercent: 0.01,
    percent: 0.01,
    source: 'provider-request-compiler',
    pressureKind: 'none',
    ledger: [],
    timestamp: 10,
    ...overrides,
  }
}

test('chat context usage prefers runtime turn context over visible full history', () => {
  const visibleMessages = Array.from({ length: 20 }, (_, index) =>
    createChatMessage(
      index % 2 === 0 ? 'user' : 'assistant',
      `visible stale history ${index} `.repeat(1_000),
      index
    )
  )
  const runtimeMessages: DebugModelMessage[] = [
    {
      role: 'assistant',
      content: '[自动压缩的早期上下文]\n早期对话已压缩为摘要。',
    },
    {
      role: 'user',
      content: '继续处理当前任务。',
    },
  ]

  const snapshot = buildChatContextUsageSnapshot({
    messages: visibleMessages,
    turnContexts: [createTurnContext(runtimeMessages)],
    selectedModel: 'gpt-5.4',
    systemPromptAppend: 'fallback system prompt',
  })

  assert.ok(snapshot)
  const runtimeUsage = estimateContextUsage('gpt-5.4', 'runtime system prompt', runtimeMessages)
  const visibleUsage = estimateContextUsage(
    'gpt-5.4',
    'runtime system prompt',
    serializeMessages(visibleMessages)
  )

  assert.equal(snapshot.isRuntimeBacked, true)
  assert.equal(snapshot.isEarlyEstimate, false)
  assert.equal(snapshot.estimatedTokens, runtimeUsage.estimatedTokens)
  assert.ok(snapshot.estimatedTokens < visibleUsage.estimatedTokens)
})

test('chat context usage accepts runtime context window overrides', () => {
  const runtimeMessages: DebugModelMessage[] = [
    {
      role: 'user',
      content: '使用 AirJelly auto 的真实路由模型窗口。',
    },
  ]

  const snapshot = buildChatContextUsageSnapshot({
    messages: [createChatMessage('user', 'hello', 1)],
    turnContexts: [
      createTurnContext(runtimeMessages, {
        provider: 'airjelly',
        model: 'provider/model-not-in-catalog',
        contextWindow: 200_000,
      }),
    ],
    selectedModel: 'auto',
    systemPromptAppend: 'fallback system prompt',
  })

  assert.ok(snapshot)
  assert.equal(snapshot.contextWindow, 200_000)
})

test('chat context usage uses tool schema telemetry instead of tool count fallback', () => {
  const runtimeMessages: DebugModelMessage[] = [
    {
      role: 'user',
      content: '读取当前工具 schema 遥测。',
    },
  ]
  const turnContext = createTurnContext(runtimeMessages)
  turnContext.allowedTools = ['compact_tool', 'direct_tool']
  turnContext.enabledToolCategories = ['general']
  turnContext.toolSchemaTelemetry = {
    currentProfile: 'preset',
    baselineProfile: 'direct',
    currentSerializedChars: 120,
    baselineSerializedChars: 1_600,
    savedChars: 1_480,
    overheadChars: 0,
    savedPercent: 92.5,
    currentEstimatedTokens: 30,
    baselineEstimatedTokens: 400,
    savedTokens: 370,
  }

  const snapshot = buildChatContextUsageSnapshot({
    messages: [createChatMessage('user', 'hello', 1)],
    turnContexts: [turnContext],
    selectedModel: 'gpt-5.4',
    systemPromptAppend: 'fallback system prompt',
  })
  const expected = estimateContextUsage('gpt-5.4', 'runtime system prompt', runtimeMessages, {
    extraContext: {
      allowedTools: turnContext.allowedTools,
      enabledToolCategories: turnContext.enabledToolCategories,
      toolSchemaTelemetry: turnContext.toolSchemaTelemetry,
    },
    extraEstimatedChars: 120,
    extraEstimatedTokens: 30,
  })
  const fallback = estimateContextUsage('gpt-5.4', 'runtime system prompt', runtimeMessages, {
    extraContext: {
      allowedTools: turnContext.allowedTools,
      enabledToolCategories: turnContext.enabledToolCategories,
    },
    extraEstimatedChars: turnContext.allowedTools.length * 800,
    extraEstimatedTokens: Math.ceil((turnContext.allowedTools.length * 800) / 4),
  })

  assert.ok(snapshot)
  assert.equal(snapshot.estimatedChars, expected.estimatedChars)
  assert.ok(snapshot.estimatedChars < fallback.estimatedChars)
})

test('chat context usage uses persisted runtime estimate after restoring a session', () => {
  const visibleMessages = Array.from({ length: 20 }, (_, index) =>
    createChatMessage(
      index % 2 === 0 ? 'user' : 'assistant',
      `visible stale history ${index} `.repeat(1_000),
      index
    )
  )
  const runtimeMessages: DebugModelMessage[] = [
    {
      role: 'assistant',
      content: '[自动压缩的早期上下文]\n早期对话已压缩为摘要。',
    },
    {
      role: 'user',
      content: '继续处理当前任务。',
    },
  ]
  const runtimeUsage = estimateContextUsage('gpt-5.4', 'runtime system prompt', runtimeMessages)

  const snapshot = buildChatContextUsageSnapshot({
    messages: visibleMessages,
    turnContexts: [],
    lastRuntimeEstimate: createRuntimeEstimate({
      ...runtimeUsage,
      model: 'gpt-5.4',
      timestamp: 10,
    }),
    selectedModel: 'gpt-5.4',
    systemPromptAppend: 'fallback system prompt',
  })
  const visibleUsage = estimateContextUsage(
    'gpt-5.4',
    'fallback system prompt',
    serializeMessages(visibleMessages)
  )

  assert.ok(snapshot)
  assert.equal(snapshot.isRuntimeBacked, true)
  assert.equal(snapshot.isEarlyEstimate, false)
  assert.equal(snapshot.estimatedTokens, runtimeUsage.estimatedTokens)
  assert.ok(snapshot.estimatedTokens < visibleUsage.estimatedTokens)
})

test('chat context usage prefers newer persisted compaction estimate over stale turn context', () => {
  const turnContext = createTurnContext([
    {
      role: 'user',
      content: 'stale large runtime context '.repeat(4_000),
    },
  ])
  turnContext.timestamp = 10
  const compactedUsage = estimateContextUsage('gpt-5.4', 'runtime system prompt', [
    {
      role: 'assistant',
      content: '[自动压缩的早期上下文]\n保留当前任务摘要。',
    },
  ])

  const snapshot = buildChatContextUsageSnapshot({
    messages: [createChatMessage('user', 'visible transcript remains long '.repeat(2_000), 1)],
    turnContexts: [turnContext],
    lastRuntimeEstimate: createRuntimeEstimate({
      ...compactedUsage,
      model: 'gpt-5.4',
      source: 'context-view-compaction',
      timestamp: 20,
    }),
    selectedModel: 'gpt-5.4',
    systemPromptAppend: 'fallback system prompt',
  })

  assert.ok(snapshot)
  assert.equal(snapshot.estimatedTokens, compactedUsage.estimatedTokens)
  assert.ok(snapshot.percent < 50)
})

test('chat context usage keeps persisted payload pressure out of the overall token percent', () => {
  const snapshot = buildChatContextUsageSnapshot({
    messages: [createChatMessage('user', 'hello', 1)],
    turnContexts: [],
    lastRuntimeEstimate: createRuntimeEstimate({
      model: 'gpt-5.4',
      timestamp: 10,
      estimatedTokens: 100_000,
      estimatedChars: 500_000,
      contextWindow: 1_000_000,
      usableContextWindow: 1_000_000,
      reservedOutputTokens: 0,
      tokenPercent: 10,
      payloadPercent: 95,
      percent: 10,
    }),
    selectedModel: 'gpt-5.4',
    systemPromptAppend: 'fallback system prompt',
  })

  assert.ok(snapshot)
  assert.equal(snapshot.percent, 10)
  assert.equal(snapshot.tone, 'safe')
})

test('chat context usage preserves runtime usable window and output reserve', () => {
  const snapshot = buildChatContextUsageSnapshot({
    messages: [createChatMessage('user', 'hello', 1)],
    turnContexts: [],
    lastRuntimeEstimate: createRuntimeEstimate({
      model: 'ultra',
      timestamp: 10,
      estimatedTokens: 147_644,
      estimatedChars: 590_576,
      contextWindow: 200_000,
      usableContextWindow: 180_000,
      reservedOutputTokens: 20_000,
      tokenPercent: 82.02,
      payloadPercent: 0,
      percent: 82.02,
      source: 'provider-request-compiler',
    }),
    selectedModel: 'gpt-5.4',
    systemPromptAppend: 'fallback system prompt',
  })

  assert.ok(snapshot)
  assert.equal(snapshot.contextWindow, 200_000)
  assert.equal(snapshot.usableContextWindow, 180_000)
  assert.equal(snapshot.reservedOutputTokens, 20_000)
  assert.equal(snapshot.percent, 82.02)
})

test('chat context usage display uses one token occupancy percent', () => {
  const metrics = buildChatContextUsageDisplayMetrics(
    {
      estimatedTokens: 72_000,
      contextWindow: 200_000,
      usableContextWindow: 200_000,
      tokenPercent: 36,
      percent: 36,
    },
    'en-US'
  )

  assert.equal(metrics.pressurePercentLabel, '36%')
  assert.equal(metrics.tokenPercentLabel, '36%')
  assert.equal('payloadPercentLabel' in metrics, false)
  assert.equal(metrics.usedTokenLabel, '72k')
  assert.equal(metrics.totalTokenLabel, '200k')
  assert.equal(metrics.zoneBreakdownLabel, null)
  assert.deepEqual(metrics.zoneRows, [])
})

test('chat context usage display labels the same usable window used by token percent', () => {
  const metrics = buildChatContextUsageDisplayMetrics(
    {
      estimatedTokens: 90_000,
      contextWindow: 200_000,
      usableContextWindow: 180_000,
      tokenPercent: 50,
      percent: 50,
    },
    'en-US'
  )

  assert.equal(metrics.tokenPercentLabel, '50%')
  assert.equal(metrics.usedTokenLabel, '90k')
  assert.equal(metrics.totalTokenLabel, '180k')
})

test('chat context usage indicator remains read-only outside automatic compaction states', () => {
  assert.deepEqual(
    resolveChatContextUsageIndicatorActionState({
      percent: 60,
      status: 'idle',
      isCompacting: false,
    }),
    {
      isInteractive: false,
      stateLabelKey: null,
    }
  )
  assert.deepEqual(
    resolveChatContextUsageIndicatorActionState({
      percent: 85,
      status: 'failed',
      isCompacting: false,
    }),
    {
      isInteractive: false,
      stateLabelKey: null,
    }
  )
  assert.equal(
    resolveChatContextUsageIndicatorActionState({
      percent: 85,
      status: 'auto-armed',
      isCompacting: false,
    }).stateLabelKey,
    'topBar.contextUsageAutoArmed'
  )
  assert.doesNotMatch(readMessage('zh-CN', 'topBar.contextUsageThresholds'), /手动|50%/u)
  assert.doesNotMatch(readMessage('en-US', 'topBar.contextUsageThresholds'), /manual|50%/iu)
})

test('chat context usage display builds categorized zone rows', () => {
  const metrics = buildChatContextUsageDisplayMetrics(
    {
      estimatedTokens: 72_000,
      contextWindow: 200_000,
      usableContextWindow: 200_000,
      tokenPercent: 36,
      percent: 36,
    },
    'zh-CN',
    {
      pressureKind: 'tokens',
      zoneDiagnostics: [
        {
          zone: 'recentTurns',
          usedTokens: 40_000,
          effectiveLimitTokens: 30_000,
          overBudgetTokens: 10_000,
          reclaimOrder: ['micro-compact'],
        },
        {
          zone: 'toolSchemas',
          usedTokens: 5_000,
          effectiveLimitTokens: 8_000,
          overBudgetTokens: 0,
          reclaimOrder: [],
        },
      ],
    }
  )

  assert.equal(metrics.zoneRows.length, 2)
  assert.equal(metrics.zoneRows[0]?.zone, 'recentTurns')
  assert.equal(metrics.zoneRows[0]?.pressureLabel, '超预算 +10000')
  assert.match(metrics.zoneBreakdownLabel ?? '', /recentTurns/)
})

test('serializeMessages omits display-only assistant error text from model history', () => {
  const visibleMessages: ChatMessage[] = [
    createChatMessage('user', '继续处理当前任务。', 1),
    {
      id: 'message-error',
      role: 'assistant',
      blocks: [
        {
          type: 'text',
          text: '模型返回了空响应。请稍后重试。',
          tone: 'error',
        },
      ],
      timestamp: 2,
    },
    createChatMessage('assistant', '已生成报告。', 3),
  ]

  const serialized = serializeMessages(visibleMessages)

  assert.deepEqual(serialized[1], {
    role: 'assistant',
    textBlocks: [],
    toolCalls: [],
  })
  assert.deepEqual(serialized[2]?.textBlocks, ['已生成报告。'])
})

test('serializeMessages dedupes replayed assistant text and tool calls', () => {
  const visibleMessages: ChatMessage[] = [
    {
      id: 'message-assistant',
      role: 'assistant',
      blocks: [
        { type: 'text', text: '阶段一' },
        { type: 'text', text: '阶段二' },
        { type: 'text', text: '阶段一' },
        { type: 'text', text: '阶段二' },
        {
          type: 'tool-call',
          toolCallId: 'tool-1',
          toolName: 'run_command',
          args: { cmd: 'pwd' },
          result: { stdout: 'old' },
          serializedResult: '{"stdout":"old"}',
          isRunning: false,
        },
        {
          type: 'tool-call',
          toolCallId: 'tool-1',
          toolName: 'run_command',
          args: { cmd: 'pwd' },
          result: { stdout: 'new' },
          serializedResult: '{"stdout":"new"}',
          isRunning: false,
        },
      ],
      timestamp: 1,
    },
  ]

  const serialized = serializeMessages(visibleMessages)

  assert.deepEqual(serialized[0]?.textBlocks, ['阶段一', '阶段二'])
  assert.equal(serialized[0]?.toolCalls.length, 1)
  assert.equal(serialized[0]?.toolCalls[0]?.toolCallId, 'tool-1')
  assert.equal(serialized[0]?.toolCalls[0]?.serializedResult, '{"stdout":"new"}')
})

test('serializeMessages omits internal nested tool display blocks from model history', () => {
  const visibleMessages: ChatMessage[] = [
    {
      id: 'message-assistant',
      role: 'assistant',
      blocks: [
        {
          type: 'tool-call',
          toolCallId: 'wrapper-1',
          toolName: 'tool_reflect',
          args: { toolName: 'search_memories' },
          result: { ok: true },
          serializedResult: '{"ok":true}',
          isRunning: false,
        },
        {
          type: 'tool-call',
          toolCallId: 'wrapper-1:nested',
          toolName: 'search_memories',
          args: { mode: 'browse', kind: 'project' },
          result: { count: 0 },
          serializedResult: '{"count":0}',
          isRunning: false,
        },
        {
          type: 'tool-call',
          toolCallId: 'chain-1:step-1',
          toolName: 'tool_find',
          args: { query: 'memory' },
          result: { pages: [] },
          serializedResult: '{"pages":[]}',
          isRunning: false,
        },
        {
          type: 'tool-call',
          toolCallId: 'worker:tool-1',
          toolName: 'run_command',
          args: { cmd: 'pwd' },
          result: { stdout: '/repo' },
          serializedResult: '{"stdout":"/repo"}',
          isRunning: false,
        },
      ],
      timestamp: 1,
    },
  ]

  const serialized = serializeMessages(visibleMessages)

  assert.deepEqual(
    serialized[0]?.toolCalls.map((toolCall) => toolCall.toolCallId),
    ['wrapper-1']
  )
})
