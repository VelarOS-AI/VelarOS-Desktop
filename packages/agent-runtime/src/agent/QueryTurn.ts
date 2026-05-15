import type { LanguageModel, ModelMessage, ToolSet } from 'ai'
import { streamText } from 'ai'

import { AppError } from '@velaros/core/error'
import type {
  AgentEvent,
  ChatRuntimeEvent,
  ModelRequestOptions,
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
  emitToolStart?(payload: StreamToolCallPayload): void
  emitToolDone?(payload: StreamToolResultPayload): void
  emitNotice?(event: Extract<AgentEvent, { type: 'notice' }>): void
}

export interface ExecuteQueryTurnArgs {
  provider: QueryTurnProvider
  model: string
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
}

class QueryTurn {
  private readonly connectionRetryHelper = new AgentConnectionRetryHelper()
  private readonly executionPolicy: ToolExecutionPolicy
  private readonly streamDiagnosticHelper = new AgentStreamDiagnosticHelper()

  constructor(
    private readonly toolRegistry: QueryTurnToolRegistry,
    private readonly turnHistoryHelper: AgentTurnHistoryHelper
  ) {
    this.executionPolicy = new ToolExecutionPolicy(toolRegistry)
  }

  async executeQueryTurn(args: ExecuteQueryTurnArgs): Promise<QueryTurnResult> {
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
      abortSignal: args.toolContext.abortSignal,
      maxRetries: AiSdkMaxRetries,
      includeRawChunks: true,
      onError: () => undefined,
    })

    const executor = new ToolExecutor(
      args.toolContext,
      this.createToolExecutorEvents(args),
      this.toolRegistry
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

      const input = part.input as Record<string, unknown>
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
        categoryId: this.executionPolicy.getToolCategoryId(part.toolName),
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

    this.turnHistoryHelper.appendAssistantMessage(args.history, assistantContent)

    if (turnState.hasToolUse) {
      await this.turnHistoryHelper.appendToolResultsToHistory(args.history, executor)
    }

    this.emitUsageTelemetry(diagnostics, args)

    return { hasToolUse: turnState.hasToolUse, text: accumulatedText }
  }

  private emitUsageTelemetry(diagnostics: StreamDiagnostics, args: ExecuteQueryTurnArgs): void {
    const hasProviderUsage =
      diagnostics.inputTokens !== null ||
      diagnostics.outputTokens !== null ||
      diagnostics.totalTokens !== null ||
      diagnostics.reasoningTokens !== null ||
      diagnostics.costUsd !== null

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
        source: diagnostics.costUsd === null ? 'provider' : 'gateway-cost',
        confidence: 'high',
      })
    )
  }

  private createToolExecutorEvents(args: ExecuteQueryTurnArgs): ToolExecutorEvents {
    return {
      emitNotice: (event) => args.events?.emitNotice?.(event),
      emitToolDone: (payload) => args.events?.emitToolDone?.(payload),
    }
  }
}

export { QueryTurn }
export { QueryTurn as AgentQueryTurnHelper }
export type { QueryTurnEvents, QueryTurnProvider, QueryTurnToolContext, QueryTurnToolRegistry }
