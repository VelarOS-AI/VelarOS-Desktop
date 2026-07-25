import { isEmpty,last } from '@velaros-ai/core'
import type { ChatMessage } from '@velaros-ai/core/types'
import {
  ContextUsageCompactionPercent,
  type ContextUsageEstimate,
  ContextUsageHighWatermarkPercent,
  estimateContextUsage,
} from '@velaros-ai/core/utils/contextUsage'

import type {
  ChatContextCompactionUiStatus,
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
  /**
   * 仅旧落盘估算(200K 治理钳制时代,contextWindow≠modelContextWindow)才有值:
   * Token 行按真实窗口展示容量,压缩水位另起一行用这两个标签说明。
   * 2026-07-18 起水位按真实窗口计,新估算恒为 null。
   */
  governedPercentLabel: Nullable<string>
  governedWindowLabel: Nullable<string>
  zoneBreakdownLabel: Nullable<string>
  zoneRows: ChatContextUsageZoneRow[]
}

export interface ChatContextUsageZoneRow {
  zone: string
  usedTokens: number
  limitTokens: number
  overBudgetTokens: number
  usagePercent: number
  pressureLabel: string
}

export type ChatContextUsageIndicatorStateLabelKey =
  | 'topBar.contextUsagePendingAfterRun'
  | 'topBar.contextUsageAutoArmed'
  | 'topBar.contextUsageCompactingDetail'

export interface ChatContextUsageIndicatorActionState {
  isInteractive: false
  stateLabelKey: Nullable<ChatContextUsageIndicatorStateLabelKey>
}

export interface ResolveChatContextUsageIndicatorActionStateInput {
  percent: number
  status: ChatContextCompactionUiStatus
  isCompacting: boolean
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
    tone: resolveChatContextUsageTone(usage.percent),
    isRuntimeBacked,
    isEarlyEstimate: !isRuntimeBacked,
  }
}

export function resolveChatContextUsageIndicatorActionState({
  status,
  isCompacting,
}: ResolveChatContextUsageIndicatorActionStateInput): ChatContextUsageIndicatorActionState {
  const stateLabelKey = isCompacting
    ? 'topBar.contextUsageCompactingDetail'
    : status === 'pending-after-run'
      ? 'topBar.contextUsagePendingAfterRun'
      : status === 'auto-armed'
        ? 'topBar.contextUsageAutoArmed'
        : null

  return {
    isInteractive: false,
    stateLabelKey,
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
    modelContextWindow: estimate.modelContextWindow ?? estimate.contextWindow,
    usableContextWindow: estimate.usableContextWindow,
    reservedOutputTokens: estimate.reservedOutputTokens,
    tokenPercent,
    payloadPercent,
    percent,
  }
}

function resolveChatContextUsageTone(percent: number): ChatContextUsageTone {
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

export function formatChatContextUsageRingProgress(percent: number): string {
  const clampedPercent = Math.min(100, Math.max(0, percent))
  const visiblePercent =
    clampedPercent > 0 && clampedPercent < MinimumVisibleContextUsageRingPercent
      ? MinimumVisibleContextUsageRingPercent
      : clampedPercent

  return `${visiblePercent}%`
}

export function buildChatContextUsageDisplayMetrics(
  usage: Pick<
    ContextUsageEstimate,
    'contextWindow' | 'usableContextWindow' | 'estimatedTokens' | 'percent' | 'tokenPercent'
  > & { modelContextWindow?: number },
  locale: string,
  runtimeEstimate?: LooseOptional<
    Pick<ChatRuntimeContextUsageEstimate, 'zoneDiagnostics' | 'pressureKind'>
  >
): ChatContextUsageDisplayMetrics {
  const zoneRows = buildZoneDisplayRows(runtimeEstimate?.zoneDiagnostics, locale)
  // 展示容量必须是模型真实窗口。2026-07-18 起水位也按真实窗口计,新估算二字段恒等、
  // 不再走治理拆分;旧落盘估算(200K 治理钳制时代)二者不等,仍按"Token 行真实窗口+
  // 压缩水位附加行"渲染,避免历史数据把 1M 模型显示成 160K。
  const modelContextWindow = usage.modelContextWindow ?? usage.contextWindow
  const isGoverned = modelContextWindow > usage.contextWindow
  const displayTokenPercent = isGoverned
    ? +((usage.estimatedTokens / modelContextWindow) * 100).toFixed(2)
    : usage.tokenPercent
  return {
    pressurePercentLabel: formatChatContextUsagePercent(usage.percent),
    tokenPercentLabel: formatChatContextUsagePercent(displayTokenPercent),
    usedTokenLabel: formatRoundedKNumber(locale, usage.estimatedTokens),
    totalTokenLabel: formatRoundedKNumber(
      locale,
      isGoverned ? modelContextWindow : usage.usableContextWindow
    ),
    governedPercentLabel: isGoverned ? formatChatContextUsagePercent(usage.percent) : null,
    governedWindowLabel: isGoverned
      ? formatRoundedKNumber(locale, usage.usableContextWindow)
      : null,
    zoneBreakdownLabel: buildZoneBreakdownLabel(runtimeEstimate?.zoneDiagnostics, locale),
    zoneRows,
  }
}

export function buildZoneDisplayRows(
  zoneDiagnostics: ChatRuntimeContextUsageEstimate['zoneDiagnostics'],
  locale: string
): ChatContextUsageZoneRow[] {
  if (!zoneDiagnostics?.length) return []

  return zoneDiagnostics
    .slice()
    .sort((left, right) => right.usedTokens - left.usedTokens)
    .slice(0, 5)
    .map((zone) => {
      const limitTokens = Math.max(zone.effectiveLimitTokens, 1)
      const usagePercent = (zone.usedTokens / limitTokens) * 100
      const pressureLabel =
        zone.overBudgetTokens > 0
          ? locale.startsWith('zh')
            ? `超预算 +${zone.overBudgetTokens}`
            : `Over +${zone.overBudgetTokens}`
          : formatChatContextUsagePercent(usagePercent)

      return {
        zone: zone.zone,
        usedTokens: zone.usedTokens,
        limitTokens,
        overBudgetTokens: zone.overBudgetTokens,
        usagePercent,
        pressureLabel,
      }
    })
}

function buildZoneBreakdownLabel(
  zoneDiagnostics: ChatRuntimeContextUsageEstimate['zoneDiagnostics'],
  locale: string
): Nullable<string> {
  if (!zoneDiagnostics?.length) return null

  const topZones = zoneDiagnostics
    .filter((zone) => zone.overBudgetTokens > 0)
    .slice(0, 3)
    .map((zone) => `${zone.zone} +${zone.overBudgetTokens}`)
  if (isEmpty(topZones)) return null

  return locale.startsWith('zh')
    ? `分区压力：${topZones.join(' · ')}`
    : `Zone pressure: ${topZones.join(' · ')}`
}
