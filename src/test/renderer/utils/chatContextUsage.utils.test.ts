import assert from 'node:assert/strict'
import test from 'node:test'
import '../../../shared/extensions'
import type { ChatMessage, DebugModelMessage } from '../../../shared/types'
import type { ChatTurnContextSnapshot } from '../../../renderer/src/hooks/chat'
import { estimateContextUsage } from '../../../shared/utils/contextUsage'
import { serializeMessages } from '../../../renderer/src/hooks/chat/state/session/chatSessionState'
import { buildChatContextUsageSnapshot } from '../../../renderer/src/utils/chatContextUsage.utils'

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
    messages,
    allowedTools: [],
    enabledToolCategories: [],
    clientRequest: null,
    assistantResponse: null,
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
    lastRuntimeEstimate: {
      ...runtimeUsage,
      model: 'gpt-5.4',
      timestamp: 10,
    },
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
