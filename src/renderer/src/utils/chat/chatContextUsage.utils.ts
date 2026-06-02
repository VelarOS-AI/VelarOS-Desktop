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
import { formatRoundedKNumber } from '@utils/format/numberFormat.utils'

export type ChatContextUsageTone = 'safe' | 'warning' | 'danger'

export interface ChatContextUsageSnapshot extends ContextUsageEstimate {
  model: string
  tone: ChatContextUsageTone
  isRuntimeBacked: boolean
  isEarlyEstimate: boolean
}

export interface ChatContextUsageDisplayMetrics {
  pressurePercentLabel: string
  tokenPercentLabel: string
  usedTokenLabel: string
  totalTokenLabel: string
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
  const shouldUseRuntimeEstimate =
    !!lastRuntimeEstimate &&
    (!latestTurnContext || lastRuntimeEstimate.timestamp >= latestTurnContext.timestamp)
  const activeTurnContext = shouldUseRuntimeEstimate ? null : latestTurnContext
  const systemPrompt = activeTurnContext?.systemPrompt ?? systemPromptAppend
  const toolSchemaReserveChars = activeTurnContext
    ? (activeTurnContext.toolSchemaTelemetry?.currentSerializedChars ??
      activeTurnContext.allowedTools.length * 800)
    : 0
  const contextUsageToolOptions =
    activeTurnContext &&
    (!activeTurnContext.allowedTools.isEmpty ||
      !activeTurnContext.enabledToolCategories.isEmpty)
      ? {
          extraContext: {
            allowedTools: activeTurnContext.allowedTools,
            enabledToolCategories: activeTurnContext.enabledToolCategories,
            toolSchemaTelemetry: activeTurnContext.toolSchemaTelemetry,
            runProfileTelemetry: activeTurnContext.runProfileTelemetry,
          },
          extraEstimatedChars: toolSchemaReserveChars,
          extraEstimatedTokens: Math.ceil(toolSchemaReserveChars / 4),
        }
      : {}
  const usage = activeTurnContext
    ? estimateContextUsage(
        activeTurnContext.roleRuntimeModel?.model ?? selectedModel,
        systemPrompt,
        activeTurnContext.messages,
        {
          contextWindow: activeTurnContext.roleRuntimeModel?.contextWindow,
          ...contextUsageToolOptions,
        }
      )
    : lastRuntimeEstimate
      ? mapRuntimeContextUsageEstimate(lastRuntimeEstimate)
      : estimateContextUsage(selectedModel, systemPrompt, serializeMessages(messages))
  const isRuntimeBacked = !!activeTurnContext || !!lastRuntimeEstimate
  const model =
    activeTurnContext?.roleRuntimeModel?.model ?? lastRuntimeEstimate?.model ?? selectedModel

  return {
    ...usage,
    model,
    tone: resolveChatContextUsageTone(usage.percent),
    isRuntimeBacked,
    isEarlyEstimate: !isRuntimeBacked,
  }
}

function mapRuntimeContextUsageEstimate(
  estimate: ChatRuntimeContextUsageEstimate
): ContextUsageEstimate {
  const tokenPercent = estimate.tokenPercent ?? estimate.percent
  const payloadPercent = estimate.payloadPercent ?? 0
  const percent = Math.max(tokenPercent, payloadPercent, estimate.percent ?? 0)

  return {
    estimatedTokens: estimate.estimatedTokens,
    estimatedChars: estimate.estimatedChars ?? 0,
    contextWindow: estimate.contextWindow,
    usableContextWindow: estimate.contextWindow,
    reservedOutputTokens: 0,
    tokenPercent,
    payloadPercent,
    percent,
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

export function buildChatContextUsageDisplayMetrics(
  usage: Pick<
    ContextUsageEstimate,
    'contextWindow' | 'estimatedTokens' | 'percent' | 'tokenPercent'
  >,
  locale: string
): ChatContextUsageDisplayMetrics {
  return {
    pressurePercentLabel: formatChatContextUsagePercent(usage.percent),
    tokenPercentLabel: formatChatContextUsagePercent(usage.tokenPercent),
    usedTokenLabel: formatRoundedKNumber(locale, usage.estimatedTokens),
    totalTokenLabel: formatRoundedKNumber(locale, usage.contextWindow),
  }
}
