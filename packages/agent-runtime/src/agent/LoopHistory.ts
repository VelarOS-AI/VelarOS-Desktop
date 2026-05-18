import type { ModelMessage } from 'ai'

import type { ToolCategoryId } from '@velaros/core/types'
import type { EstimateContextUsageOptions } from '@velaros/core/utils/contextUsage'

import {
  type AgentHistoryHelper,
  type AgentHistoryToolContext,
  buildModelHistorySanitizeOptions,
} from './history'

interface AgentLoopLogger {
  info(message: string, details?: Record<string, unknown>): void
  warn(message: string, details?: Record<string, unknown>): void
}

interface AgentLoopContextCompactionPayload {
  turn: number
  estimatedTokensBefore: number
  estimatedTokensAfter: number
  percentBefore: number
  percentAfter: number
  removedMessages: number
  passes: number
  targetPercent: number
}

interface AgentLoopRuntime<TEvents> {
  emitContextCompaction(payload: AgentLoopContextCompactionPayload, events: TEvents): void
}

interface AgentLoopToolDescriptor {
  name: string
  description: string
  categoryId?: LooseOptional<ToolCategoryId>
}

interface AgentLoopToolRegistry<TToolContext> {
  listAvailable(toolContext: TToolContext, allowedTools: string[]): AgentLoopToolDescriptor[]
  /**
   * 可选实现：返回当前可见工具集 JSON Schema 总字节数（含 name/description/wrapper）。
   * 提供时 LoopHistory 用它精确扣留上下文预算；缺省时回落到 `tools.length * 800` 启发值。
   */
  estimateToolsSerializedChars?(toolContext: TToolContext, allowedTools: string[]): number
}

interface PrepareAgentLoopHistoryArgs<TEvents, TToolContext extends AgentHistoryToolContext> {
  mode: 'query' | 'solo'
  model: string
  systemPrompt: string
  history: ModelMessage[]
  turn: number
  events?: TEvents
  contextUsageOptions: EstimateContextUsageOptions
  toolContext: TToolContext
}

class AgentLoopHistoryManager<TEvents, TToolContext extends AgentHistoryToolContext> {
  constructor(
    private readonly historyHelper: AgentHistoryHelper,
    private readonly runtimeHelper: AgentLoopRuntime<TEvents>,
    private readonly toolRegistry: AgentLoopToolRegistry<TToolContext>,
    private readonly log: AgentLoopLogger
  ) {}

  public prepareHistory(args: PrepareAgentLoopHistoryArgs<TEvents, TToolContext>): void {
    const originalHistory = [...args.history]
    // 这里只做结构性清洗（孤儿 tool-call/result 配对修复）；per-message 截断/预算交给 streamText 调用前的
    // sanitizeHistoryForProvider 一次完成，避免每个 turn 双重 sanitize 同一份消息体。
    const sanitization = this.historyHelper.sanitizeHistory(
      args.history,
      buildModelHistorySanitizeOptions(args.toolContext) || undefined,
      { skipPerMessageBudget: true }
    )
    if (sanitization.removedMessages > 0 || sanitization.changedMessages > 0) {
      args.history.splice(0, args.history.length, ...sanitization.history)
      this.log.warn('history sanitized', {
        mode: args.mode,
        turn: args.turn,
        removedMessages: sanitization.removedMessages,
        changedMessages: sanitization.changedMessages,
        remainingMessages: args.history.length,
      })
    }

    this.ensureNonEmptyHistory(args.history, originalHistory, args.mode, args.turn)

    const compaction = this.historyHelper.compactHistory(
      args.model,
      args.systemPrompt,
      args.history,
      args.contextUsageOptions
    )
    if (compaction.compacted) {
      args.history.splice(0, args.history.length, ...compaction.history)
      if (args.events) {
        this.runtimeHelper.emitContextCompaction(
          {
            turn: args.turn,
            estimatedTokensBefore: compaction.estimatedBefore.estimatedTokens,
            estimatedTokensAfter: compaction.estimatedAfter.estimatedTokens,
            percentBefore: compaction.estimatedBefore.percent,
            percentAfter: compaction.estimatedAfter.percent,
            removedMessages: compaction.removedMessages,
            passes: compaction.passes,
            targetPercent: compaction.targetPercent,
          },
          args.events
        )
      }
      this.log.warn('history compacted', {
        mode: args.mode,
        turn: args.turn,
        removedMessages: compaction.removedMessages,
        passes: compaction.passes,
        keptRecentTurns: compaction.keptRecentTurns,
        estimatedTokensBefore: compaction.estimatedBefore.estimatedTokens,
        estimatedTokensAfter: compaction.estimatedAfter.estimatedTokens,
        percentBefore: compaction.estimatedBefore.percent,
        percentAfter: compaction.estimatedAfter.percent,
        targetPercent: compaction.targetPercent,
      })
      this.ensureNonEmptyHistory(args.history, originalHistory, args.mode, args.turn)
      return
    }

    if (compaction.estimatedBefore.percent >= this.historyHelper.getHighWatermarkPercent()) {
      this.log.info('context usage high', {
        mode: args.mode,
        turn: args.turn,
        estimatedTokens: compaction.estimatedBefore.estimatedTokens,
        estimatedChars: compaction.estimatedBefore.estimatedChars,
        contextWindow: compaction.estimatedBefore.contextWindow,
        percent: compaction.estimatedBefore.percent,
        tokenPercent: compaction.estimatedBefore.tokenPercent,
        payloadPercent: compaction.estimatedBefore.payloadPercent,
        historyMessages: args.history.length,
      })
    }
  }

  public buildContextUsageOptions(
    toolContext: TToolContext,
    allowedTools: string[],
    contextWindow?: number
  ): EstimateContextUsageOptions {
    const tools = this.toolRegistry.listAvailable(toolContext, allowedTools).map((tool) => ({
      name: tool.name,
      description: tool.description,
      categoryId: tool.categoryId,
    }))
    // 优先用 registry 提供的精确测量（按 zod -> JSON Schema 实测，结果带缓存）；
    // 缺省时回落到旧版 `工具数 × 800` 平均估算，保持兼容。
    const schemaReserveChars =
      this.toolRegistry.estimateToolsSerializedChars?.(toolContext, allowedTools) ??
      tools.length * 800

    return {
      contextWindow,
      extraContext: {
        tools,
      },
      extraEstimatedChars: schemaReserveChars,
      extraEstimatedTokens: Math.ceil(schemaReserveChars / 4),
    }
  }

  private ensureNonEmptyHistory(
    history: ModelMessage[],
    originalHistory: ModelMessage[],
    mode: 'query' | 'solo',
    turn: number
  ): void {
    if (!history.isEmpty) {
      return
    }

    const fallbackHistory = this.historyHelper.buildFallbackHistory(originalHistory)
    history.splice(0, history.length, ...fallbackHistory)
    this.log.warn(`${mode} history unexpectedly empty; fallback restored`, {
      turn,
      fallbackMessages: history.length,
    })
  }
}

export { AgentLoopHistoryManager }
export type {
  AgentLoopContextCompactionPayload,
  AgentLoopLogger,
  AgentLoopRuntime,
  AgentLoopToolDescriptor,
  AgentLoopToolRegistry,
  PrepareAgentLoopHistoryArgs,
}
