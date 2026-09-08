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

type ChatContextUsageTone = 'safe' | 'warning' | 'danger'

interface ChatContextUsageSnapshot extends ContextUsageEstimate {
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
  includeEmpty?: boolean
}

export function buildChatContextUsageSnapshot({
  messages,
  turnContexts,
  lastRuntimeEstimate = null,
  selectedModel,
  includeEmpty = false,
}: BuildChatContextUsageArgs): Nullable<ChatContextUsageSnapshot> {
  if (!messages.length && !includeEmpty) return null

  const latestTurnContext = last(turnContexts)
  // main 的请求计量优先；debug 接收时间来自 renderer，不能跨两种时间戳推翻实际发送估算。
  const activeTurnContext = lastRuntimeEstimate ? null : latestTurnContext
  const systemPrompt = activeTurnContext?.systemPrompt ?? ''
  const toolSchemaReserveChars = activeTurnContext
    ? (activeTurnContext.toolSchemaTelemetry?.currentSerializedChars ??
      activeTurnContext.allowedTools.length * 800)
    : 0
  const contextUsageToolOptions =
    activeTurnContext &&
    (!isEmpty(activeTurnContext.allowedTools) || !isEmpty(activeTurnContext.enabledToolCategories))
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
    isEarlyEstimate: !lastRuntimeEstimate,
  }
}

function mapRuntimeContextUsageEstimate(
  estimate: ChatRuntimeContextUsageEstimate
): ContextUsageEstimate {
  const tokenPercent = estimate.tokenPercent
  const payloadPercent = estimate.payloadPercent
  const percent = estimate.percent

  return {
    mediaTokenCoverage: estimate.mediaTokenCoverage,
    mediaPartCount: estimate.mediaPartCount,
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

/** 按完整输入占可用容量的比例显示；颜色只表示余量，压缩决策由运行时自动完成。 */
export function resolveChatContextUsageTone(percent: number): ChatContextUsageTone {
  if (percent > ContextUsageCompactionPercent) return 'danger'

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
