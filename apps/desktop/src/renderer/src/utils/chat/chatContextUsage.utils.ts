import {
  ContextUsageCompactionPercent,
  type ContextUsageEstimate,
  ContextUsageHighWatermarkPercent,
  estimateContextUsage,
} from '@velaros-ai/agent/chat'
import { isEmpty, last } from '@velaros-ai/core'

import type {
  ChatMessage,
  ChatRuntimeContextUsageEstimate,
  ChatTurnContextSnapshot,
} from '@hooks/chat/runtime/models/chatTypes'
import { serializeMessages } from '@hooks/chat/state/session/chatSessionMessageState'

export type ChatContextUsageTone = 'safe' | 'warning' | 'danger'

export interface ChatContextUsageSnapshot extends ContextUsageEstimate {
  model: string
  isRuntimeBacked: boolean
  isEarlyEstimate: boolean
}

const MinimumVisibleContextUsageRingPercent = 3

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
  if (!messages.length && !includeEmpty) return null

  const latestTurnContext = last(turnContexts)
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
    (!isEmpty(activeTurnContext.allowedTools) ||
      !isEmpty(activeTurnContext.enabledToolCategories))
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
    isRuntimeBacked,
    isEarlyEstimate: !isRuntimeBacked,
  }
}

function mapRuntimeContextUsageEstimate(
  estimate: ChatRuntimeContextUsageEstimate
): ContextUsageEstimate {
  const tokenPercent = estimate.tokenPercent
  const payloadPercent = estimate.payloadPercent
  const percent = estimate.percent

  return {
    estimatedTokens: estimate.estimatedTokens,
    estimatedChars: estimate.estimatedChars,
    contextWindow: estimate.contextWindow,
    usableContextWindow: estimate.usableContextWindow,
    reservedOutputTokens: estimate.reservedOutputTokens,
    tokenPercent,
    payloadPercent,
    percent,
  }
}

/**
 * 色阶。
 *
 * 两条阈值都是按**占模型可用窗口**定义的（送核门的高水位与红线），所以喂进来的必须也是这把
 * 尺子的数。治理器那套「占治理窗口 G」的占用率不是它——两者可以差一个量级，用错色阶就会在
 * 远未接近门红线时报警，或反过来。
 */
export function resolveChatContextUsageTone(percent: number): ChatContextUsageTone {
  if (percent >= ContextUsageCompactionPercent) return 'danger'

  if (percent >= ContextUsageHighWatermarkPercent) return 'warning'

  return 'safe'
}

export function formatChatContextUsagePercent(percent: number): string {
  if (percent > 0 && percent < 0.1) return '<0.1%'

  if (percent >= 100) return `${Math.round(percent)}%`

  if (percent >= 10) return `${Math.round(percent)}%`

  return `${percent.toFixed(1)}%`
}

/**
 * 环的弧长。
 *
 * 3% 地板是**可读性下限**，不是另一把尺子：20px 圆环上 3% 弧长只有约 2px，再小就是零像素，
 * 「有一点点」和「一点没有」会画成同一个样子。它只在真值本身小于 3% 时生效——那一档谁也不会
 * 从弧长上读数，读数看 tooltip。
 */
export function formatChatContextUsageRingProgress(percent: number): string {
  const clampedPercent = Math.min(100, Math.max(0, percent))
  const visiblePercent =
    clampedPercent > 0 && clampedPercent < MinimumVisibleContextUsageRingPercent
      ? MinimumVisibleContextUsageRingPercent
      : clampedPercent

  return `${visiblePercent}%`
}
