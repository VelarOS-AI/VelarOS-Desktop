import type { LanguageModel, ModelMessage, ToolSet } from 'ai'
import { streamText } from 'ai'

import { AppError } from '@velaros/core/error'
import { logRuntime } from '@velaros/core/logger'
import type {
  AgentEvent,
  ChatRuntimeEvent,
  ModelRequestOptions,
  StreamReasoningPayload,
  StreamToolCallPayload,
  StreamToolResultPayload,
} from '@velaros/core/types'
import { ChatRuntimeEvents } from '@velaros/core/types'

import {
  ToolExecutionPolicy,
  type ToolExecutionPolicyContext,
  type ToolExecutionPolicyRegistry,
} from '../tools'
import { ToolExecutor, type ToolExecutorEvents } from '../tools'

import {
  type AgentHistoryToolContext,
  type AgentTurnHistoryHelper,
  type AssistantContentPart,
} from './history'
import { buildModelHistorySanitizeOptions,sanitizeHistoryForProvider } from './history'
import { AgentConnectionRetryHelper, AiSdkMaxRetries, MaxConnectionRetryAttempts } from './retry'
import { AgentStreamDiagnosticHelper, type StreamDiagnostics } from './stream'

type QueryTurnProvider = (modelId: string, options?: ModelRequestOptions) => LanguageModel

type QueryTurnToolContext = ToolExecutionPolicyContext &
  AgentHistoryToolContext & {
    abortSignal: AbortSignal
  }

interface QueryTurnToolRegistry extends ToolExecutionPolicyRegistry {
  toAiTools(toolContext: QueryTurnToolContext, allowList: string[]): ToolSet
}

interface QueryTurnEvents {
  emitRuntime(event: ChatRuntimeEvent): void
  emitTextDelta?(text: string): void
  /**
   * 可选：推理模型的增量内容转发入口。
   * 子智能体默认不向界面投影推理内容，但团队模式或调试面板可以注册监听器，
   * 否则推理 token 会"只付费、看不见"。
   */
  emitReasoningDelta?(payload: StreamReasoningPayload): void
  emitToolStart?(payload: StreamToolCallPayload): void
  emitToolDone?(payload: StreamToolResultPayload): void
  emitNotice?(event: Extract<AgentEvent, { type: 'notice' }>): void
}

export interface ExecuteQueryTurnArgs {
  provider: QueryTurnProvider
  model: string
  turn?: number
  modelRequestOptions?: ModelRequestOptions
  systemPrompt: string
  history: ModelMessage[]
  toolContext: QueryTurnToolContext
  allowedTools: string[]
  events?: QueryTurnEvents
  streamTextDeltas?: boolean
}

export interface QueryTurnResult {
  hasToolUse: boolean
  text: string
  /** 供应方返回的真实输入 token 数（若有）；用于 MMU 用量校准反馈。 */
  inputTokens?: LooseOptional<number>
}

/**
 * 子智能体和团队执行单元使用的非交互式单轮调用工具。
 *
 * 命名陷阱：尽管叫 Query，内部仍然走流式模型调用，
 * 这样可以在事件流中实时排入工具调用，保证与流式轮次一致的并发执行行为。
 * 它跟 `StreamTurn` 真正的区别只有两条：
 *   1. 不会向界面投影文本或推理增量（除非显式打开流式文本），父智能体把累计文本作为工具结果使用。
 *   2. 工具结果直接在本轮内追加进历史，调用方不需要再单独追加工具结果。
 *
 * 用量遥测里 `turn: null` 也是这个原因：子智能体没有面向界面的轮次计数轴。
 */
class QueryTurn {
  private readonly connectionRetryHelper = new AgentConnectionRetryHelper()
  private readonly executionPolicy: ToolExecutionPolicy
  private readonly streamDiagnosticHelper = new AgentStreamDiagnosticHelper()
  private readonly log = logRuntime.tag('QueryTurn')

  constructor(
    private readonly toolRegistry: QueryTurnToolRegistry,
    private readonly turnHistoryHelper: AgentTurnHistoryHelper
  ) {
    this.executionPolicy = new ToolExecutionPolicy(toolRegistry)
  }

  public async executeQueryTurn(args: ExecuteQueryTurnArgs): Promise<QueryTurnResult> {
    const turnState = {
      hasVisibleOutput: false,
      hasToolUse: false,
    }
    return this.connectionRetryHelper.runWithConnectionRetry(
      () => {
        turnState.hasVisibleOutput = false
        turnState.hasToolUse = false
        return this.executeStreamingQueryTurn(args, turnState)
      },
      {
        phase: 'query',
        turn: null,
        abortSignal: args.toolContext.abortSignal,
        hasVisibleOutput: () => turnState.hasVisibleOutput,
        hasToolUse: () => turnState.hasToolUse,
        onRetry: (_error, attempt) => {
          args.events?.emitRuntime(
            ChatRuntimeEvents.reconnecting(attempt, MaxConnectionRetryAttempts)
          )
        },
      }
    )
  }

  private async executeStreamingQueryTurn(
    args: ExecuteQueryTurnArgs,
    turnState: {
      hasVisibleOutput: boolean
      hasToolUse: boolean
    }
  ): Promise<QueryTurnResult> {
    const startedAt = Date.now()
    let didLogTurnEnd = false
    this.log.info('model query turn start', {
      turn: toNullable(args.turn),
      model: args.model,
    })

    try {
      const stream = streamText<ToolSet>({
        model: args.provider(args.model, args.modelRequestOptions),
        system: args.systemPrompt,
        messages: sanitizeHistoryForProvider(
          args.history,
          'query',
          null,
          buildModelHistorySanitizeOptions(args.toolContext)
        ),
        tools: this.toolRegistry.toAiTools(args.toolContext, args.allowedTools),
        providerOptions: args.modelRequestOptions
          ?.providerOptions as Parameters<typeof streamText>[0]['providerOptions'],
        abortSignal: args.toolContext.abortSignal,
        maxRetries: AiSdkMaxRetries,
        includeRawChunks: true,
        onError: ({ error }) => {
          const appError = AppError.from(error)
          this.log.warn('streamText error event', {
            code: appError.code,
          })
        },
      })

      const executor = new ToolExecutor(
        args.toolContext,
        this.createToolExecutorEvents(args),
        this.executionPolicy
      )
      const assistantContent: AssistantContentPart[] = []
      let currentText = ''
      let accumulatedText = ''
      const diagnostics = this.streamDiagnosticHelper.createStreamDiagnostics()

      for await (const chunk of stream.fullStream) {
        if (args.toolContext.abortSignal.aborted) {
          break
        }

        const part = chunk
        this.streamDiagnosticHelper.recordStreamPartDiagnostics(diagnostics, part)

        if (part.type === 'text-delta') {
          currentText += part.text
          accumulatedText += part.text
          turnState.hasVisibleOutput = true
          if (args.streamTextDeltas) {
            args.events?.emitTextDelta?.(part.text)
          }
          continue
        }

        if (part.type === 'reasoning-delta') {
          // thinking model 的推理 delta：按 listener 是否注册决定是否投影到 UI/调试面板，
          // 但要无条件累积进 assistantContent，否则 history 里只有最终答案、
          // 失败重放/审计时无法复盘"模型当时是怎么想的"。
          turnState.hasVisibleOutput = true
          assistantContent.push({ type: 'reasoning', text: part.text })
          args.events?.emitReasoningDelta?.({
            id: part.id,
            text: part.text,
          })
          continue
        }

        if (part.type === 'error') {
          throw AppError.from(part.error)
        }

        if (part.type === 'abort') {
          throw new AppError('EXECUTION_ABORTED', part.reason ?? '运行被终止')
        }

        if (part.type !== 'tool-call') {
          continue
        }

        if (currentText) {
          assistantContent.push({ type: 'text', text: currentText })
          currentText = ''
        }

        const input = (part.input ?? {}) as Record<string, unknown>
        turnState.hasVisibleOutput = true
        turnState.hasToolUse = true
        assistantContent.push({
          type: 'tool-call',
          toolCallId: part.toolCallId,
          toolName: part.toolName,
          input,
        })
        args.events?.emitToolStart?.({
          toolCallId: part.toolCallId,
          toolName: part.toolName,
          args: input,
          categoryId: this.executionPolicy.getToolCategoryId(part.toolName) || undefined,
        })
        executor.enqueue(
          part.toolCallId,
          part.toolName,
          input,
          this.executionPolicy.resolveConcurrencySafe(part.toolName, input)
        )
      }

      if (currentText) {
        assistantContent.push({ type: 'text', text: currentText })
      }

      this.log.info('model query turn end', {
        turn: toNullable(args.turn),
        status: args.toolContext.abortSignal.aborted ? 'aborted' : 'completed',
        durationMs: Date.now() - startedAt,
      })
      didLogTurnEnd = true

      // 取消时丢弃尚未完成的 assistantContent，避免在 history 留下没有对应 tool-result 的孤儿 tool-call。
      if (args.toolContext.abortSignal.aborted) {
        return { hasToolUse: false, text: '' }
      }

      this.turnHistoryHelper.appendAssistantMessage(args.history, assistantContent)

      if (turnState.hasToolUse) {
        await this.turnHistoryHelper.appendToolResultsToHistory(args.history, executor)
      }

      this.emitUsageTelemetry(diagnostics, args)

      return {
        hasToolUse: turnState.hasToolUse,
        text: accumulatedText,
        inputTokens: diagnostics.inputTokens,
      }
    } catch (error) {
      if (!didLogTurnEnd) {
        this.log.info('model query turn end', {
          turn: toNullable(args.turn),
          status: 'error',
          durationMs: Date.now() - startedAt,
        })
      }
      throw error
    }
  }

  private emitUsageTelemetry(diagnostics: StreamDiagnostics, args: ExecuteQueryTurnArgs): void {
    const hasProviderUsage =
      isNotNull(diagnostics.inputTokens) ||
      isNotNull(diagnostics.outputTokens) ||
      isNotNull(diagnostics.totalTokens) ||
      isNotNull(diagnostics.reasoningTokens) ||
      isNotNull(diagnostics.costUsd)

    if (!hasProviderUsage) {
      return
    }

    args.events?.emitRuntime(
      ChatRuntimeEvents.usageTelemetry({
        turn: null,
        model: args.model,
        inputTokens: diagnostics.inputTokens,
        outputTokens: diagnostics.outputTokens,
        totalTokens: diagnostics.totalTokens,
        reasoningTokens: diagnostics.reasoningTokens,
        cachedInputTokens: diagnostics.cachedInputTokens,
        costUsd: diagnostics.costUsd,
        source: isNull(diagnostics.costUsd) ? 'provider' : 'gateway-cost',
        confidence: 'high',
      })
    )
  }

  private createToolExecutorEvents(args: ExecuteQueryTurnArgs): ToolExecutorEvents {
    return {
      emitRuntime: (event) => args.events?.emitRuntime?.(event),
      emitNotice: (event) => args.events?.emitNotice?.(event),
      emitToolStart: (payload) => args.events?.emitToolStart?.(payload),
      emitToolDone: (payload) => args.events?.emitToolDone?.(payload),
    }
  }
}

export { QueryTurn }
export { QueryTurn as AgentQueryTurnHelper }
export type { QueryTurnEvents, QueryTurnProvider, QueryTurnToolContext, QueryTurnToolRegistry }
