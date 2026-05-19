import type { ChatMessage } from '@shared/types'
import {
  ContextUsageCompactionPercent,
  type ContextUsageEstimate,
  ContextUsageHighWatermarkPercent,
  estimateContextUsage,
} from '@shared/utils/contextUsage'
import type {
  ChatRuntimeContextUsageEstimate,
  ChatTurnContextSnapshot,
} from '@hooks/chat/runtime/models/chatTypes'
import { serializeMessages } from '@hooks/chat/state/session/chatSessionMessageState'

export type ChatContextUsageTone = 'safe' | 'warning' | 'danger'

export interface ChatContextUsageSnapshot extends ContextUsageEstimate {
  model: string
  tone: ChatContextUsageTone
  isRuntimeBacked: boolean
  isEarlyEstimate: boolean
}

interface BuildChatContextUsageArgs {
  messages: ChatMessage[]
  turnContexts: ChatTurnContextSnapshot[]
  lastRuntimeEstimate?: LooseOptional<ChatRuntimeContextUsageEstimate>
  selectedModel: string
  systemPromptAppend: string
  includeEmpty?: boolean
}

export function buildChatContextUsageSnapshot({
  messages,
  turnContexts,
  lastRuntimeEstimate = null,
  selectedModel,
  systemPromptAppend,
  includeEmpty = false,
}: BuildChatContextUsageArgs): Nullable<ChatContextUsageSnapshot> {
  if (!messages.length && !includeEmpty) {
    return null
  }

  const latestTurnContext = turnContexts.last
  const systemPrompt = latestTurnContext?.systemPrompt ?? systemPromptAppend
  const toolSchemaReserveChars = latestTurnContext
    ? latestTurnContext.allowedTools.length * 800
    : 0
  const contextUsageToolOptions =
    latestTurnContext &&
    (!latestTurnContext.allowedTools.isEmpty ||
      !latestTurnContext.enabledToolCategories.isEmpty)
      ? {
          extraContext: {
            allowedTools: latestTurnContext.allowedTools,
            enabledToolCategories: latestTurnContext.enabledToolCategories,
          },
          extraEstimatedChars: toolSchemaReserveChars,
          extraEstimatedTokens: Math.ceil(toolSchemaReserveChars / 4),
        }
      : {}
  const usage = latestTurnContext
    ? estimateContextUsage(
        latestTurnContext.roleRuntimeModel?.model ?? selectedModel,
        systemPrompt,
        latestTurnContext.messages,
        {
          contextWindow: latestTurnContext.roleRuntimeModel?.contextWindow,
          ...contextUsageToolOptions,
        }
      )
    : lastRuntimeEstimate
      ? {
          estimatedTokens: lastRuntimeEstimate.estimatedTokens,
          estimatedChars: lastRuntimeEstimate.estimatedChars ?? 0,
          contextWindow: lastRuntimeEstimate.contextWindow,
          tokenPercent: lastRuntimeEstimate.tokenPercent ?? lastRuntimeEstimate.percent,
          payloadPercent: lastRuntimeEstimate.payloadPercent ?? 0,
          percent: lastRuntimeEstimate.percent,
        }
      : estimateContextUsage(selectedModel, systemPrompt, serializeMessages(messages))
  const isRuntimeBacked = !!latestTurnContext || !!lastRuntimeEstimate
  const model =
    latestTurnContext?.roleRuntimeModel?.model ?? lastRuntimeEstimate?.model ?? selectedModel

  return {
    ...usage,
    model,
    tone: resolveChatContextUsageTone(usage.percent),
    isRuntimeBacked,
    isEarlyEstimate: !isRuntimeBacked,
  }
}

function resolveChatContextUsageTone(percent: number): ChatContextUsageTone {
  if (percent >= ContextUsageCompactionPercent) {
    return 'danger'
  }

  if (percent >= ContextUsageHighWatermarkPercent) {
    return 'warning'
  }

  return 'safe'
}

export function formatChatContextUsagePercent(percent: number): string {
  if (percent >= 100) {
    return `${Math.round(percent)}%`
  }

  if (percent >= 10) {
    return `${Math.round(percent)}%`
  }

  return `${percent.toFixed(1)}%`
}
