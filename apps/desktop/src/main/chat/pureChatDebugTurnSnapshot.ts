/**
 * 纯净聊天模式的**调试面板每轮快照**。
 *
 * **命名消歧（本文件原名 `pureChatTurnContext.ts`，与环境回合上下文撞名）**：这里的
 * "turn context" 指的是 `StreamTurnContextPayload`——调试面板每轮拿到的那份提示词/消息/工具
 * 可见性快照（只读观测面）。它**不是**环境回合上下文协议（`TurnContextLedger` /
 * `TurnContextAppendHub` / delta+anchors 双投递点那一套，负责把环境变化真的注入模型输入）。
 * 两者只是共用了 "turn context" 这四个字：前者是给人看的每轮存档，后者是给模型看的每轮增量。
 * 文件与工厂函数按前者的语义命名，避免再有人顺着名字去这里找环境注入。
 */
import type { StreamTurnContextPayload } from '@velaros-ai/agent/protocol'
import { isString, toNullable } from '@velaros-ai/core'
import type { ChatProviderId } from '@velaros-ai/model'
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

function buildPureChatDebugTurnSnapshot(input: {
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

export { buildPureChatDebugTurnSnapshot, resolvePureChatTurn, serializePureChatDebugMessages }
