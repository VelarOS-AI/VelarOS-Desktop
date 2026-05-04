import type { ChatMessage } from '@shared/types'
import type { ChatRuntimeContextUsageEstimate, ChatTurnContextSnapshot } from '@/hooks/chat'
import {
  ContextUsageCompactionPercent,
  ContextUsageHighWatermarkPercent,
  estimateContextUsage,
  type ContextUsageEstimate,
} from '@shared/utils/contextUsage'
import { serializeMessages } from '@/hooks/chat/state/session/chatSessionState'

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
  lastRuntimeEstimate?: ChatRuntimeContextUsageEstimate | null
  selectedModel: string
  systemPromptAppend: string
}

export function buildChatContextUsageSnapshot({
  messages,
  turnContexts,
  lastRuntimeEstimate = null,
  selectedModel,
  systemPromptAppend,
}: BuildChatContextUsageArgs): ChatContextUsageSnapshot | null {
  if (!messages.length) {
    return null
  }

  const latestTurnContext = turnContexts.last
  const systemPrompt = latestTurnContext?.systemPrompt ?? systemPromptAppend
  const usage = latestTurnContext
    ? estimateContextUsage(
        latestTurnContext.roleRuntimeModel?.model ?? selectedModel,
        systemPrompt,
        latestTurnContext.messages,
        { contextWindow: latestTurnContext.roleRuntimeModel?.contextWindow }
      )
    : lastRuntimeEstimate
      ? {
          estimatedTokens: lastRuntimeEstimate.estimatedTokens,
          contextWindow: lastRuntimeEstimate.contextWindow,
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
