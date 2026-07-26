import { isString, toNullable } from '@velaros-ai/core'
import type { StreamTurnContextPayload } from '@velaros-ai/core/types'
import type { ChatProviderId } from '@velaros-ai/model-runtime'
import type { ModelMessage } from 'ai'

function serializePureChatDebugMessages(
  messages: ModelMessage[]
): StreamTurnContextPayload['messages'] {
  return messages.flatMap((message) => {
    if (message.role !== 'user' && message.role !== 'assistant' && message.role !== 'system')
      return []

    return [
      {
        role: message.role,
        content: isString(message.content) ? message.content : JSON.stringify(message.content),
      },
    ]
  })
}

function resolvePureChatTurn(messages: ModelMessage[]): number {
  const completedAssistantTurns = messages.filter((message) => message.role === 'assistant').length
  return Math.max(1, completedAssistantTurns + 1)
}

function buildPureChatTurnContextPayload(input: {
  systemPrompt: string
  messages: ModelMessage[]
  provider: ChatProviderId
  model: string
  providerModel?: LooseOptional<string>
  contextWindow?: LooseOptional<number>
}): StreamTurnContextPayload {
  return {
    kind: 'turn-context',
    turn: resolvePureChatTurn(input.messages),
    roleId: 'chat',
    roleLabel: 'Chat',
    roleDescription: '纯净聊天模式',
    workflowType: 'chat',
    roleExpectedOutput: 'conversation',
    activeSkillMarkdown: '',
    roleRouteNote: 'pure-chat',
    roleRuntimeModel: {
      provider: input.provider,
      model: input.model,
      providerModel: toNullable(input.providerModel),
      contextWindow: input.contextWindow,
      resolutionSource: 'chat-config',
      resolutionTrace: [
        {
          provider: input.provider,
          model: input.model,
          providerModel: toNullable(input.providerModel),
          status: 'selected',
        },
      ],
    },
    systemPrompt: input.systemPrompt,
    devEnvironmentContext: null,
    stableCutoff: input.systemPrompt.length,
    promptSegments: [],
    skippedPromptSegments: [],
    capabilityContextAudit: [],
    messages: serializePureChatDebugMessages(input.messages),
    allowedTools: [],
    enabledToolCategories: [],
    contextPhaseTelemetry: {
      phase: 'operational',
      reason: 'pure-chat',
      systemPromptChars: input.systemPrompt.length,
      allowedToolCount: 0,
      toolSchemaChars: 0,
      estimatedToolSchemaTokens: 0,
    },
  }
}

export { buildPureChatTurnContextPayload, resolvePureChatTurn, serializePureChatDebugMessages }
