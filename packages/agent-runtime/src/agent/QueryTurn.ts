import { generateText } from 'ai'
import type { LanguageModel, ModelMessage, ToolSet } from 'ai'
import { AppError } from '@velaros/core/error'
import { ChatRuntimeEvents } from '@velaros/core/types'
import type { ChatRuntimeEvent, ModelRequestOptions } from '@velaros/core/types'
import {
  AgentConnectionRetryHelper,
  AiSdkMaxRetries,
  MaxConnectionRetryAttempts,
} from './retry'
import { ToolExecutionPolicy, type ToolExecutionPolicyContext, type ToolExecutionPolicyRegistry } from '../tools'
import { agentToolResultHelper } from './tool-result'
import { AgentTurnHistoryHelper, type AssistantContentPart, type AgentHistoryToolContext } from './history'
import {
  sanitizeHistoryForProvider,
  buildModelHistorySanitizeOptions,
} from './history'

interface QueryToolResult {
  toolCallId: string
  toolName: string
  result: string
}

type QueryTurnProvider = (modelId: string, options?: ModelRequestOptions) => LanguageModel

type QueryTurnToolContext = ToolExecutionPolicyContext & AgentHistoryToolContext & {
  abortSignal: AbortSignal
}

interface QueryTurnToolRegistry extends ToolExecutionPolicyRegistry {
  toAiTools(toolContext: QueryTurnToolContext, allowList: string[]): ToolSet
}

interface QueryTurnEvents {
  emitRuntime(event: ChatRuntimeEvent): void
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
}

export interface QueryTurnResult {
  hasToolUse: boolean
  text: string
}

class QueryTurn {
  private readonly connectionRetryHelper = new AgentConnectionRetryHelper()
  private readonly executionPolicy: ToolExecutionPolicy

  constructor(
    private readonly toolRegistry: QueryTurnToolRegistry,
    private readonly turnHistoryHelper: AgentTurnHistoryHelper
  ) {
    this.executionPolicy = new ToolExecutionPolicy(toolRegistry)
  }

  async executeQueryTurn(args: ExecuteQueryTurnArgs): Promise<QueryTurnResult> {
    const result = await this.connectionRetryHelper.runWithConnectionRetry(
      () =>
        generateText({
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
        }),
      {
        phase: 'query',
        turn: null,
        abortSignal: args.toolContext.abortSignal,
        onRetry: (_error, attempt) => {
          args.events?.emitRuntime(
            ChatRuntimeEvents.reconnecting(attempt, MaxConnectionRetryAttempts)
          )
        },
      }
    )

    const toolCalls = result.toolCalls ?? []
    if (!toolCalls.length) {
      if (result.text) {
        args.history.push({ role: 'assistant', content: result.text })
      }
      return { hasToolUse: false, text: result.text ?? '' }
    }

    const assistantContent: AssistantContentPart[] = []
    if (result.text) {
      assistantContent.push({ type: 'text', text: result.text })
    }

    assistantContent.push(
      ...toolCalls.map((toolCall) => ({
        type: 'tool-call' as const,
        toolCallId: toolCall.toolCallId,
        toolName: toolCall.toolName,
        input: toolCall.input as Record<string, unknown>,
      }))
    )
    this.turnHistoryHelper.appendAssistantMessage(args.history, assistantContent)

    const toolResults = await Promise.all(
      toolCalls.map((toolCall) => this.executeQueryToolCall(toolCall, args.toolContext))
    )

    args.history.push({
      role: 'tool',
      content: toolResults.map((toolResult) => ({
        type: 'tool-result' as const,
        toolCallId: toolResult.toolCallId,
        toolName: toolResult.toolName,
        output: { type: 'text' as const, value: toolResult.result },
      })),
    })

    return { hasToolUse: true, text: result.text ?? '' }
  }

  private async executeQueryToolCall(
    toolCall: { toolCallId: string; toolName: string; input: unknown },
    toolContext: QueryTurnToolContext
  ): Promise<QueryToolResult> {
    const input = toolCall.input as Record<string, unknown>
    const decision = this.executionPolicy.prepareExecution({
      toolCallId: toolCall.toolCallId,
      toolName: toolCall.toolName,
      args: input,
      baseContext: toolContext,
      abortSignal: toolContext.abortSignal,
    })
    if (!decision.allowed) {
      return {
        toolCallId: toolCall.toolCallId,
        toolName: toolCall.toolName,
        result: decision.error,
      }
    }

    try {
      const output = await this.executionPolicy.executePrepared(
        decision.prepared,
        input,
        toolCall.toolName
      )

      return {
        toolCallId: toolCall.toolCallId,
        toolName: toolCall.toolName,
        result: agentToolResultHelper.serializeForModel(output, input),
      }
    } catch (error) {
      const appError = AppError.from(error)
      if (appError.code === 'EXECUTION_ABORTED' || appError.code === 'EXECUTION_DENIED') {
        throw appError
      }

      return {
        toolCallId: toolCall.toolCallId,
        toolName: toolCall.toolName,
        result: `Error: ${appError.message}`,
      }
    }
  }
}

export { QueryTurn }
export { QueryTurn as AgentQueryTurnHelper }
export type { QueryTurnEvents, QueryTurnProvider, QueryTurnToolContext, QueryTurnToolRegistry }
