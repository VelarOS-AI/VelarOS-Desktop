/**
 * 会话转交（handoff）降级判定纯函数。
 *
 * 目标信号：不是「压缩了固定 N 次」，而是「压缩收益在衰减」——即压缩越来越频繁
 * 且压完仍压不下去。两条同时成立才判定该提醒用户开新会话续跑：
 *  - 压不下去：最近一次压缩后的用量仍 ≥ HandoffPostCompactionPressurePercent；
 *  - 变频繁：相邻两代压缩之间新增的消息数（runway）在收缩。
 *
 * runway 采样与代数计数由 useChatContextCompaction 在每次压缩完成时写入
 * session.runtime.handoffSuggestion（见 recordHandoffCompactionSample），本模块只做判定，
 * 不触碰运行时状态，方便单测。
 */
import { isBlank, isNumber,last } from '@velaros-ai/core'
import type { ChatMessage } from '@velaros-ai/core/types'

import type { ChatSessionHandoffSuggestionState } from '@hooks/chat/runtime/models/chatTypes'

/** 转交建议卡片 id 前缀：渲染层据此识别渲染层自有卡并走 onActionComplete 解析。 */
export const HandoffSuggestionCardIdPrefix = 'handoff-suggestion:'

/** 转交卡片解析事件名（renderer 内部解耦，仿 PromptFeaturesEnabledEventName）。 */
export const HandoffSuggestionResolveEventName = 'velaros:handoff-suggestion-resolve'

export interface HandoffSuggestionResolveEventDetail {
  sessionId: string
  cardId: string
  approved: boolean
}

/** 压完仍高于此用量百分比，视为「压不下去」。取 70：明显高于压缩目标水位，才算没救回来。 */
/**
 * "压不下去"阈值——按**结构性信号**(最近一代压缩产物 estimatedAfter,治理窗口口径)校准:
 * 真机测得新会话首压 ≈20%,重负载会话渐近平台 ≈40-45%(压缩把旧料折成摘要,
 * estimatedAfter 收敛于"系统提示+近期窗口",永远到不了旧阈值 70)。35 干净分开两簇。
 */
export const HandoffPostCompactionPressurePercent = 35

/** 需要至少这么多代压缩，runway 趋势才有意义。 */
export const HandoffMinCompactionGenerations = 2

/** runway 采样最多保留的代数（够看清趋势即可，避免无限增长）。 */
export const HandoffRunwaySampleLimit = 5

/** 拒绝后再过这么多代压缩且仍降级，才重新布防卡片。 */
export const HandoffReArmGenerationDelta = 1

export interface HandoffDegradationSignal {
  degraded: boolean
  compactionGenerations: number
  latestAfterPercent: number
  runwayShrinking: boolean
  reason: Nullable<string>
}

/** 续跑简报总结输入的默认最大字符数（与主进程 HandoffBriefMaxChars 对齐留余量）。 */
export const HandoffTranscriptMaxChars = 150_000

function extractMessagePlainText(message: ChatMessage): string {
  return message.blocks
    .map((block) => {
      if (block.type === 'text') return block.text.trim()
      if (block.type === 'thinking') return ''
      return ''
    })
    .filter((text) => !isBlank(text))
    .join('\n')
}

/**
 * 把会话消息拍平成给辅助模型总结续跑简报的纯文本对话稿。
 * 只取 user/assistant 的可见文本，丢弃 thinking / 工具卡等结构块；尾部优先保留（截断头部）。
 */
export function buildHandoffTranscript(
  messages: readonly ChatMessage[],
  maxChars = HandoffTranscriptMaxChars
): string {
  const lines: string[] = []
  for (const message of messages) {
    if (message.role !== 'user' && message.role !== 'assistant') continue
    const text = extractMessagePlainText(message)
    if (isBlank(text)) continue
    const speaker = message.role === 'user' ? 'User' : 'Assistant'
    lines.push(`${speaker}: ${text}`)
  }

  const transcript = lines.join('\n\n')
  if (transcript.length <= maxChars) return transcript

  // 续跑最关心近况：超长时保留尾部。
  return transcript.slice(transcript.length - maxChars)
}

/**
 * runway 是否在收缩：最近一个 runway 明显小于此前若干代里的最大 runway。
 * 用「最新 < 0.75 × 此前最大」这种带余量的判据，避免正常波动误报。
 */
export function isHandoffRunwayShrinking(runwaySamples: readonly number[]): boolean {
  const samples = runwaySamples.filter((value) => Number.isFinite(value) && value >= 0)
  if (samples.length < HandoffMinCompactionGenerations) return false

  const latest = last(samples)
  if (!isNumber(latest)) return false

  const priorMax = Math.max(...samples.slice(0, -1))
  if (priorMax <= 0) return false

  return latest < priorMax * 0.75
}

/**
 * 追加一次 runway 采样：本次压缩覆盖的消息数减去上次压缩时的覆盖数 = 两代之间新增的消息量。
 * 首次压缩（无上次覆盖数）不产生 runway，只记录基线。
 */
export function appendHandoffRunwaySample(
  runwaySamples: readonly number[],
  previousSourceCount: Nullable<number>,
  currentSourceCount: number
): number[] {
  if (!isNumber(previousSourceCount)) return [...runwaySamples]

  const runway = Math.max(0, currentSourceCount - previousSourceCount)
  return [...runwaySamples, runway].slice(-HandoffRunwaySampleLimit)
}

/**
 * 判定会话是否已进入「上下文质量降级、建议转交」的状态。
 * latestAfterPercent 传入最近一次压缩后的估算用量百分比（取 tokenPercent/percent）。
 */
export function resolveHandoffDegradationSignal(
  handoff: ChatSessionHandoffSuggestionState,
  latestAfterPercent: number
): HandoffDegradationSignal {
  const compactionGenerations = handoff.compactionGenerations
  const runwayShrinking = isHandoffRunwayShrinking(handoff.runwaySamples)
  const base: Omit<HandoffDegradationSignal, 'degraded' | 'reason'> = {
    compactionGenerations,
    latestAfterPercent,
    runwayShrinking,
  }

  if (compactionGenerations < HandoffMinCompactionGenerations) return { ...base, degraded: false, reason: 'insufficient-generations' }
  if (latestAfterPercent < HandoffPostCompactionPressurePercent) return { ...base, degraded: false, reason: 'pressure-recovered' }
  if (!runwayShrinking) return { ...base, degraded: false, reason: 'runway-stable' }

  return { ...base, degraded: true, reason: null }
}

/**
 * 结合当前 handoff 状态与降级信号，判断此刻是否应「布防」卡片。
 * - idle：降级即布防；
 * - snoozed：需再累积 HandoffReArmGenerationDelta 代压缩且仍降级才重弹；
 * - armed/handed-off：不重复布防。
 */
export function shouldArmHandoffSuggestion(
  handoff: ChatSessionHandoffSuggestionState,
  signal: HandoffDegradationSignal
): boolean {
  if (!signal.degraded) return false
  if (handoff.status === 'armed' || handoff.status === 'handed-off') return false

  if (handoff.status === 'snoozed') {
    if (!isNumber(handoff.snoozedAtGenerations)) return true
    return signal.compactionGenerations - handoff.snoozedAtGenerations >= HandoffReArmGenerationDelta
  }

  return true
}
