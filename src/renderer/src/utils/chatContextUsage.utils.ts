import type { ChatMessage } from '@shared/types'
import type { ChatTurnContextSnapshot } from '@/hooks/chat'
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
  selectedModel: string
  systemPromptAppend: string
}

export function buildChatContextUsageSnapshot({
  messages,
  turnContexts,
  selectedModel,
  systemPromptAppend,
}: BuildChatContextUsageArgs): ChatContextUsageSnapshot | null {
  if (!messages.length) {
    return null
  }

  const latestTurnContext = turnContexts.last
  const model = latestTurnContext?.roleRuntimeModel?.model ?? selectedModel
  const contextWindow = latestTurnContext?.roleRuntimeModel?.contextWindow
  const systemPrompt = latestTurnContext?.systemPrompt ?? systemPromptAppend
  const history = latestTurnContext?.messages ?? serializeMessages(messages)
  const usage = estimateContextUsage(model, systemPrompt, history, { contextWindow })

  return {
    ...usage,
    model,
    tone: resolveChatContextUsageTone(usage.percent),
    isRuntimeBacked: !!latestTurnContext,
    isEarlyEstimate: !latestTurnContext,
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
