import type { ModelMessage } from 'ai'

import {
  ContextUsageCompactionPercent,
  type ContextUsageEstimate,
  ContextUsageHighWatermarkPercent,
  estimateContextUsage,
  type EstimateContextUsageOptions,
} from '@velaros/core/utils/contextUsage'

import { HistoryMessages } from './messages'
import {
  isReplayUnsafeAssistantMessage,
  sanitizeModelHistory,
  type SanitizeModelHistoryOptions,
  sanitizeModelMessage,
} from './sanitize'
import {
  type AgentHistoryTurn,
  HistorySummary,
} from './summary'

interface HistorySanitizationResult {
  history: ModelMessage[]
  removedMessages: number
  changedMessages: number
}

interface HistoryCompactionResult {
  compacted: boolean
  history: ModelMessage[]
  estimatedBefore: ContextUsageEstimate
  estimatedAfter: ContextUsageEstimate
  removedMessages: number
  passes: number
  keptRecentTurns: number
  targetPercent: number
}

interface HistoryCompactionCandidate {
  history: ModelMessage[]
  estimatedAfter: ContextUsageEstimate
  keptRecentTurns: number
}

interface HistoryCompactionPolicy {
  triggerPercent?: LooseOptional<number>
  targetPercent?: LooseOptional<number>
}

/**
 * HistoryHelper — 模型消息历史的“清洗 + 压缩”双层保险。
 *
 * 设计动机：
 * - 不同 provider（Anthropic / OpenAI 等）对历史结构的容忍度不同，
 *   sanitizeHistory 负责修复 tool-call/result 配对错乱、回放不安全的 reasoning 段、
 *   以及超长二进制内容；这一步是请求模型前的强制前置。
 * - 当估算的 context 使用率超过 ContextUsageCompactionPercent 时，
 *   触发 compactHistory：将较老的 turn 折叠成 compaction summary（系统消息），
 *   保留最近若干轮 turn 的原文，直到估算用量低于 ContextUsageCompactionPercent。
 *
 * 整轮流程：
 *   sanitizeHistory → estimateContextUsage → 若超阈值 compactHistory（保留 minRecentTurnsToKeep
 *   并通过 maxCompactionPasses 次二分逼近目标用量） → 由调用方更新 history 引用。
 *
 * 与外部协作：
 * - AgentRuntimeHelper 在每个 turn 开始前调用 compactHistory；
 * - AgentSoloModeStreamLoop / AgentQueryLoop 在 stream 失败或检测到非法结构时调用 sanitizeHistory。
 */
class HistoryHelper {
  /** 触发 compaction 的上限百分比（>= 该值开始压缩）。 */
  private readonly highWatermarkPercent = ContextUsageHighWatermarkPercent
  /** compaction 目标百分比：压缩后应落到该值以下。 */
  private readonly compactionPercent = ContextUsageCompactionPercent
  /**
   * 至少保留的最近 turn 数。设为 2 是为了在工具输出大、单轮就触发 compaction 的场景里
   * 保留上一轮的"问题语境 + 工具结果"，避免被压缩成只剩当前轮的孤儿状态——模型很难
   * 仅凭 summary + 当前 turn 重建出"我刚才在追的是什么"。
   */
  private readonly minRecentTurnsToKeep = 2
  /** compaction 二分逼近的最大次数，避免极端情况下死循环。 */
  private readonly maxCompactionPasses = 6
  private readonly messageHelper = new HistoryMessages()
  private readonly summaryHelper = new HistorySummary(this.messageHelper)

  public estimateContextUsage(
    model: string,
    systemPrompt: string,
    history: ModelMessage[],
    options: EstimateContextUsageOptions = {},
  ): ContextUsageEstimate {
    return estimateContextUsage(model, systemPrompt, history, options)
  }

  public getHighWatermarkPercent(): number {
    return this.highWatermarkPercent
  }

  public getCompactionTargetPercent(): number {
    return Math.max(
      Math.min(this.highWatermarkPercent, this.compactionPercent - 5),
      1,
    )
  }

  public sanitizeHistory(
    history: ModelMessage[],
    options?: SanitizeModelHistoryOptions,
    flags?: { skipPerMessageBudget?: boolean },
  ): HistorySanitizationResult {
    const sanitized: ModelMessage[] = []
    let removedMessages = 0
    let changedMessages = 0
    let stableLength = 0
    const pushSanitized = (message: ModelMessage): void => {
      const result = sanitizeModelMessage(message)
      if (result.changed) {
        changedMessages += 1
      }
      sanitized.push(result.message)
    }

    for (let index = 0; index < history.length; index += 1) {
      const message = history[index]
      if (message.role === 'user') {
        pushSanitized(message)
        stableLength = sanitized.length
        continue
      }

      if (message.role === 'tool') {
        removedMessages += 1
        continue
      }

      if (message.role === 'assistant' && isReplayUnsafeAssistantMessage(message)) {
        removedMessages += 1
        stableLength = sanitized.length
        continue
      }

      const toolCallIds = this.messageHelper.extractAssistantToolCallIds(message)
      if (toolCallIds.isEmpty) {
        pushSanitized(message)
        stableLength = sanitized.length
        continue
      }

      const collectedMessages: ModelMessage[] = [message]
      const resultIds = new Set<string>()
      let nextIndex = index + 1

      while (nextIndex < history.length) {
        const nextMessage = history[nextIndex]
        if (nextMessage.role !== 'tool') {
          break
        }

        collectedMessages.push(nextMessage)
        for (const resultId of this.messageHelper.extractToolResultIds(nextMessage)) {
          resultIds.add(resultId)
        }
        nextIndex += 1
      }

      const hasAllResults = toolCallIds.every((toolCallId) => resultIds.has(toolCallId))
      if (!hasAllResults) {
        removedMessages += (sanitized.length - stableLength) + collectedMessages.length
        sanitized.length = stableLength
        index = nextIndex - 1
        continue
      }

      collectedMessages.forEach((collectedMessage) => pushSanitized(collectedMessage))
      stableLength = sanitized.length
      index = nextIndex - 1
    }

    // 调用方（如 prepareHistory）若已确认请求时会再走 sanitizeHistoryForProvider 做 per-message 预算/截断，
    // 可设置 skipPerMessageBudget 跳过这里的重复计算，避免每个 turn 双重 sanitize 同一份消息体。
    if (flags?.skipPerMessageBudget) {
      return {
        history: sanitized,
        removedMessages,
        changedMessages,
      }
    }

    const budgeted = sanitizeModelHistory(sanitized, options)

    return {
      history: budgeted.changedMessages > 0 ? budgeted.history : sanitized,
      removedMessages,
      changedMessages: changedMessages + budgeted.changedMessages,
    }
  }

  public compactHistory(
    model: string,
    systemPrompt: string,
    history: ModelMessage[],
    options: EstimateContextUsageOptions = {},
    policy: HistoryCompactionPolicy = {},
  ): HistoryCompactionResult {
    const estimatedBefore = this.estimateContextUsage(model, systemPrompt, history, options)
    const triggerPercent = policy.triggerPercent ?? this.compactionPercent
    const targetPercent = this.resolveCompactionTargetPercent(policy)
    if (estimatedBefore.percent < triggerPercent) {
      return {
        compacted: false,
        history,
        estimatedBefore,
        estimatedAfter: estimatedBefore,
        removedMessages: 0,
        passes: 0,
        keptRecentTurns: 0,
        targetPercent,
      }
    }

    let currentHistory = history
    let currentEstimate = estimatedBefore
    let passes = 0
    let keptRecentTurns = 0

    while (
      passes < this.maxCompactionPasses
      && currentEstimate.percent > targetPercent
    ) {
      const candidate = this.buildCompactionCandidate(
        model,
        systemPrompt,
        currentHistory,
        currentEstimate,
        targetPercent,
        options,
      )
      if (!candidate) {
        break
      }

      const madeProgress =
        candidate.estimatedAfter.estimatedTokens < currentEstimate.estimatedTokens
        || candidate.history.length < currentHistory.length
      if (!madeProgress) {
        break
      }

      currentHistory = candidate.history
      currentEstimate = candidate.estimatedAfter
      keptRecentTurns = candidate.keptRecentTurns
      passes += 1
    }

    if (!passes) {
      return {
        compacted: false,
        history,
        estimatedBefore,
        estimatedAfter: estimatedBefore,
        removedMessages: 0,
        passes: 0,
        keptRecentTurns: 0,
        targetPercent,
      }
    }

    return {
      compacted: true,
      history: currentHistory,
      estimatedBefore,
      estimatedAfter: currentEstimate,
      removedMessages: Math.max(history.length - currentHistory.length, 0),
      passes,
      keptRecentTurns,
      targetPercent,
    }
  }

  public buildFallbackHistory(history: ModelMessage[]): ModelMessage[] {
    const lastUserMessage = [...history].reverse().find((message) => message.role === 'user')
    if (lastUserMessage) {
      return [lastUserMessage]
    }

    const lastAssistantPreview = [...history]
      .reverse()
      .find((message) => message.role === 'assistant')
    const preview = lastAssistantPreview
      ? this.summaryHelper.previewText(this.messageHelper.extractTextContent(lastAssistantPreview))
      : null
    if (preview) {
      return [
        {
          role: 'user',
          content: `继续处理刚才的任务。最近上下文摘要：${preview}`,
        },
      ]
    }

    return [
      {
        role: 'user',
        content: '继续处理当前任务。',
      },
    ]
  }

  private splitHistoryIntoTurns(history: ModelMessage[]): AgentHistoryTurn[] {
    const turns: AgentHistoryTurn[] = []
    let currentMessages: ModelMessage[] = []

    history.forEach((message) => {
      if (message.role === 'user' && !currentMessages.isEmpty) {
        turns.push({ messages: currentMessages })
        currentMessages = []
      }

      currentMessages.push(message)
    })

    if (!currentMessages.isEmpty) {
      turns.push({ messages: currentMessages })
    }

    return turns
  }

  private buildCompactionCandidate(
    model: string,
    systemPrompt: string,
    history: ModelMessage[],
    estimatedBefore: ContextUsageEstimate,
    targetPercent: number,
    options: EstimateContextUsageOptions,
  ): Nullable<HistoryCompactionCandidate> {
    const existingSummarySections =
      this.summaryHelper.extractExistingCompactionSummarySections(history)
    const turns = this.splitHistoryIntoTurns(
      history.filter((message) => !this.summaryHelper.isCompactionSummaryMessage(message))
    )
    if (turns.isEmpty) {
      return null
    }

    const maxKeepRecentTurns = this.summaryHelper.hasSummarySections(existingSummarySections)
      ? turns.length
      : turns.length - 1
    if (maxKeepRecentTurns < this.minRecentTurnsToKeep) {
      return null
    }

    let strongestReduction: Nullable<HistoryCompactionCandidate> = null

    for (
      let keepRecentTurns = maxKeepRecentTurns;
      keepRecentTurns >= this.minRecentTurnsToKeep;
      keepRecentTurns -= 1
    ) {
      const olderTurns = turns.slice(0, Math.max(turns.length - keepRecentTurns, 0))
      if (olderTurns.isEmpty && !this.summaryHelper.hasSummarySections(existingSummarySections)) {
        continue
      }

      const recentTurns = turns.slice(-keepRecentTurns)
      const summary = this.summaryHelper.buildCompactionSummary(
        existingSummarySections,
        olderTurns,
      )
      if (!summary) {
        continue
      }

      const compactedHistory: ModelMessage[] = [
        {
          role: 'assistant',
          content: summary,
        },
        ...recentTurns.flatMap((turn) => turn.messages),
      ]
      const estimatedAfter = this.estimateContextUsage(
        model,
        systemPrompt,
        compactedHistory,
        options,
      )
      const candidate = {
        history: compactedHistory,
        estimatedAfter,
        keptRecentTurns: keepRecentTurns,
      }

      if (estimatedAfter.percent <= targetPercent) {
        return candidate
      }

      if (!strongestReduction || this.isStrongerReductionCandidate(candidate, strongestReduction)) {
        strongestReduction = candidate
      }
    }

    if (!strongestReduction) {
      return null
    }

    const madeProgress =
      strongestReduction.estimatedAfter.estimatedTokens < estimatedBefore.estimatedTokens
      || strongestReduction.history.length < history.length
    return madeProgress ? strongestReduction : null
  }

  private isStrongerReductionCandidate(
    candidate: HistoryCompactionCandidate,
    currentBest: HistoryCompactionCandidate,
  ): boolean {
    if (candidate.estimatedAfter.estimatedTokens !== currentBest.estimatedAfter.estimatedTokens) {
      return candidate.estimatedAfter.estimatedTokens < currentBest.estimatedAfter.estimatedTokens
    }

    if (candidate.history.length !== currentBest.history.length) {
      return candidate.history.length < currentBest.history.length
    }

    return candidate.keptRecentTurns < currentBest.keptRecentTurns
  }

  private resolveCompactionTargetPercent(policy: HistoryCompactionPolicy): number {
    if (typeof policy.targetPercent === 'number' && Number.isFinite(policy.targetPercent)) {
      return Math.max(1, Math.min(policy.targetPercent, 100))
    }

    return this.getCompactionTargetPercent()
  }
}

export type {
  ContextUsageEstimate,
  HistoryCompactionPolicy,
  HistoryCompactionResult,
  HistorySanitizationResult,
}
export { HistoryHelper }
export { HistoryHelper as AgentHistoryHelper }
