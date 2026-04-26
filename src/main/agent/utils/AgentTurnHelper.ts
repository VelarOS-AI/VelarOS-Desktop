import { generateText, streamText } from 'ai'
import type { ModelMessage, TextStreamPart, ToolSet } from 'ai'
import { AppError } from '@shared/error'
import { ChatRuntimeEvents } from '@shared/types'
import type { AgentEvent, ToolContext, TurnState } from '../../tools/ToolTypes'
import type { ToolRegistry } from '../../tools/ToolRegistry'
import { ToolExecutor } from '../ToolExecutor'
import { ToolExecutionPolicy } from '../ToolExecutionPolicy'
import type { AgentProvider } from './AgentRuntimeHelper'
import { agentToolResultHelper } from './AgentToolResultHelper'

interface AssistantContentPart {
  type: 'text' | 'reasoning' | 'tool-call'
  text?: string
  toolCallId?: string
  toolName?: string
  input?: Record<string, unknown>
}

interface QueryToolResult {
  toolCallId: string
  toolName: string
  result: string
}

const MaxConnectionRetryAttempts = 3
const BaseConnectionRetryDelayMs = 800
const MaxConnectionRetryDelayMs = 3_000

export interface ExecuteStreamTurnArgs {
  provider: AgentProvider
  model: string
  systemPrompt: string
  history: ModelMessage[]
  toolContext: ToolContext
  allowTools?: string[]
  executor: ToolExecutor
  onEvent: (event: AgentEvent) => void
  abortSignal: AbortSignal
  turn: number
}

export interface StreamTurnResult {
  hasToolUse: boolean
}

export interface ExecuteQueryTurnArgs {
  provider: AgentProvider
  model: string
  systemPrompt: string
  history: ModelMessage[]
  toolContext: ToolContext
  allowedTools: string[]
  onEvent?: (event: AgentEvent) => void
}

export interface QueryTurnResult {
  hasToolUse: boolean
  text: string
}

class AgentTurnHelper {
  private readonly log = Log.tag('AgentTurnHelper')
  private readonly executionPolicy: ToolExecutionPolicy

  constructor(private readonly toolRegistry: ToolRegistry) {
    this.executionPolicy = new ToolExecutionPolicy(toolRegistry)
  }

  async executeStreamTurn(args: ExecuteStreamTurnArgs): Promise<StreamTurnResult> {
    const turnState = this.createTurnState(args.turn)
    const assistantContent = await this.runWithConnectionRetry(
      async () => {
        this.resetTurnState(turnState)
        const stream = streamText<ToolSet>({
          model: args.provider(args.model),
          system: args.systemPrompt,
          messages: args.history,
          tools: this.toolRegistry.toAiTools(args.toolContext, args.allowTools),
          abortSignal: args.abortSignal,
        })

        return this.consumeAssistantStream(stream.fullStream, turnState, args)
      },
      {
        phase: 'stream',
        turn: args.turn,
        abortSignal: args.abortSignal,
        hasVisibleOutput: () => turnState.hasVisibleOutput,
        hasToolUse: () => turnState.hasToolUse,
        onRetry: (error, attempt, maxAttempts) => {
          args.onEvent({
            type: 'runtime',
            payload: ChatRuntimeEvents.reconnecting(attempt, maxAttempts, error.message),
          })
        },
      }
    )
    this.appendAssistantMessage(args.history, assistantContent)
    args.onEvent({
      type: 'assistant-raw',
      payload: {
        kind: 'assistant-raw',
        turn: args.turn,
        content: assistantContent.map((part) => {
          if (part.type === 'text') {
            return { type: 'text', text: part.text ?? '' }
          }

          if (part.type === 'reasoning') {
            return { type: 'reasoning', text: part.text ?? '' }
          }

          return {
            type: 'tool-call',
            toolCallId: part.toolCallId ?? '',
            toolName: part.toolName ?? '',
            input: part.input ?? {},
          }
        }),
      },
    })
    return { hasToolUse: turnState.hasToolUse }
  }

  async appendToolResultsToHistory(history: ModelMessage[], executor: ToolExecutor): Promise<void> {
    const toolResults = await executor.collectAll()
    history.push({
      role: 'tool',
      content: toolResults.map((result) => ({
        type: 'tool-result' as const,
        toolCallId: result.toolCallId,
        toolName: result.toolName,
        output: result.error
          ? { type: 'error-text' as const, value: result.error }
          : {
              type: 'text' as const,
              value: agentToolResultHelper.serializeForModel(result.result ?? null),
            },
      })),
    })

    const terminalError = executor.getTerminalError()
    if (terminalError) {
      throw terminalError
    }
  }

  async executeQueryTurn(args: ExecuteQueryTurnArgs): Promise<QueryTurnResult> {
    const result = await this.runWithConnectionRetry(
      () =>
        generateText({
          model: args.provider(args.model),
          system: args.systemPrompt,
          messages: args.history,
          tools: this.toolRegistry.toAiTools(args.toolContext, args.allowedTools),
          abortSignal: args.toolContext.abortSignal,
        }),
      {
        phase: 'query',
        turn: null,
        abortSignal: args.toolContext.abortSignal,
        onRetry: (error, attempt, maxAttempts) => {
          args.onEvent?.({
            type: 'runtime',
            payload: ChatRuntimeEvents.reconnecting(attempt, maxAttempts, error.message),
          })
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
    this.appendAssistantMessage(args.history, assistantContent)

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

  getAllowedSubAgentTools(tools?: string[]): string[] {
    return tools ? [...tools] : [...this.toolRegistry.names]
  }

  private async consumeAssistantStream(
    fullStream: AsyncIterable<TextStreamPart<ToolSet>>,
    turnState: TurnState,
    args: Pick<ExecuteStreamTurnArgs, 'abortSignal' | 'executor' | 'onEvent'>
  ): Promise<AssistantContentPart[]> {
    const assistantContent: AssistantContentPart[] = []
    let currentText = ''

    for await (const chunk of fullStream) {
      if (args.abortSignal.aborted) {
        break
      }

      const part = chunk as TextStreamPart<ToolSet>

      if (part.type === 'text-delta') {
        currentText += part.text
        turnState.accumulatedText += part.text
        turnState.hasVisibleOutput = true
        args.onEvent({ type: 'text-delta', text: part.text })
        continue
      }

      if (part.type === 'reasoning-delta') {
        turnState.hasVisibleOutput = true
        assistantContent.push({ type: 'reasoning', text: part.text })
        args.onEvent({ type: 'reasoning-delta', id: part.id, text: part.text })
        continue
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
      assistantContent.push({
        type: 'tool-call',
        toolCallId: part.toolCallId,
        toolName: part.toolName,
        input,
      })

      args.onEvent({
        type: 'tool-start',
        toolCallId: part.toolCallId,
        toolName: part.toolName,
        args: input,
      })

      args.executor.enqueue(
        part.toolCallId,
        part.toolName,
        input,
        this.isToolConcurrencySafe(part.toolName, input)
      )
      turnState.hasToolUse = true
    }

    if (currentText) {
      assistantContent.push({ type: 'text', text: currentText })
    }

    return assistantContent
  }

  private createTurnState(turn: number): TurnState {
    return {
      turn,
      hasToolUse: false,
      accumulatedText: '',
      hasVisibleOutput: false,
    }
  }

  private resetTurnState(turnState: TurnState): void {
    turnState.hasToolUse = false
    turnState.accumulatedText = ''
    turnState.hasVisibleOutput = false
  }

  private async runWithConnectionRetry<T>(
    operation: () => Promise<T>,
    options: {
      phase: 'stream' | 'query'
      turn: number | null
      abortSignal: AbortSignal
      hasVisibleOutput?: () => boolean
      hasToolUse?: () => boolean
      onRetry?: (error: AppError, attempt: number, maxAttempts: number) => void
    }
  ): Promise<T> {
    let attempt = 1

    while (true) {
      try {
        return await operation()
      } catch (error) {
        if (!this.shouldRetryConnectionError(error, attempt, options)) {
          throw error
        }

        const delayMs = this.getRetryDelayMs(attempt)
        const appError = AppError.from(error)
        const maxRetryAttempts = Math.max(MaxConnectionRetryAttempts - 1, 1)
        options.onRetry?.(appError, attempt, maxRetryAttempts)
        this.log.warn('transient model connection issue, retrying', {
          phase: options.phase,
          turn: options.turn ?? undefined,
          attempt,
          delayMs,
          code: appError.code,
          message: appError.message,
        })
        await this.waitForRetry(delayMs, options.abortSignal)
        attempt += 1
      }
    }
  }

  private shouldRetryConnectionError(
    error: unknown,
    attempt: number,
    options: {
      abortSignal: AbortSignal
      hasVisibleOutput?: () => boolean
      hasToolUse?: () => boolean
    }
  ): boolean {
    if (options.abortSignal.aborted || attempt >= MaxConnectionRetryAttempts) {
      return false
    }

    const appError = AppError.from(error)
    if (this.isAbortError(appError)) {
      return false
    }

    if ((options.hasVisibleOutput?.() ?? false) || (options.hasToolUse?.() ?? false)) {
      return false
    }

    return this.isTransientConnectionError(appError)
  }

  private isTransientConnectionError(error: AppError): boolean {
    if (error.code === 'NETWORK' || error.code === 'TIMEOUT') {
      return true
    }

    const fingerprint = this.buildErrorFingerprint(error).toLowerCase()
    if (!fingerprint) {
      return false
    }

    return (
      [
        'network error',
        'connection error',
        'connection reset',
        'connection closed',
        'connection lost',
        'disconnected',
        'socket hang up',
        'socket closed',
        'fetch failed',
        'stream closed',
        'stream disconnected',
        'server disconnected',
        'broken pipe',
        'unexpected eof',
        'econnreset',
        'ehostunreach',
        'enotfound',
        'eai_again',
        'etimedout',
        'timed out',
        'timeout',
        'und_err_socket',
      ].some((keyword) => fingerprint.includes(keyword)) ||
      /\b(502|503|504)\b/.test(fingerprint) ||
      fingerprint.includes('bad gateway') ||
      fingerprint.includes('gateway timeout') ||
      fingerprint.includes('service unavailable')
    )
  }

  private buildErrorFingerprint(error: unknown, depth = 0): string {
    if (depth > 4 || error == null) {
      return ''
    }

    if (typeof error === 'string') {
      return error
    }

    if (typeof error === 'number' || typeof error === 'boolean') {
      return String(error)
    }

    if (error instanceof Error) {
      const withCause = error as Error & { code?: unknown; cause?: unknown }
      return [
        error.name,
        error.message,
        typeof withCause.code === 'string' ? withCause.code : null,
        this.buildErrorFingerprint(withCause.cause, depth + 1),
      ]
        .filter(Boolean)
        .join(' ')
    }

    if (typeof error === 'object') {
      const record = error as Record<string, unknown>
      return [
        typeof record.name === 'string' ? record.name : null,
        typeof record.type === 'string' ? record.type : null,
        typeof record.code === 'string' ? record.code : null,
        typeof record.message === 'string' ? record.message : null,
        typeof record.status === 'number' ? String(record.status) : null,
        typeof record.statusCode === 'number' ? String(record.statusCode) : null,
        this.buildErrorFingerprint(record.cause, depth + 1),
        this.buildErrorFingerprint(record.error, depth + 1),
      ]
        .filter(Boolean)
        .join(' ')
    }

    return String(error)
  }

  private isAbortError(error: AppError): boolean {
    if (error.code === 'EXECUTION_ABORTED') {
      return true
    }

    const normalized = error.message.toLowerCase()
    return (
      normalized.includes('abort') ||
      normalized.includes('cancelled') ||
      normalized.includes('terminated')
    )
  }

  private getRetryDelayMs(attempt: number): number {
    return Math.min(BaseConnectionRetryDelayMs * 2 ** (attempt - 1), MaxConnectionRetryDelayMs)
  }

  private async waitForRetry(delayMs: number, abortSignal: AbortSignal): Promise<void> {
    if (abortSignal.aborted) {
      throw new AppError('EXECUTION_ABORTED', '运行被终止')
    }

    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        abortSignal.removeEventListener('abort', onAbort)
        resolve()
      }, delayMs)

      const onAbort = () => {
        clearTimeout(timer)
        abortSignal.removeEventListener('abort', onAbort)
        reject(new AppError('EXECUTION_ABORTED', '运行被终止'))
      }

      abortSignal.addEventListener('abort', onAbort, { once: true })
    })
  }

  private appendAssistantMessage(
    history: ModelMessage[],
    assistantContent: AssistantContentPart[]
  ): void {
    if (!assistantContent.length) {
      return
    }

    history.push({
      role: 'assistant',
      content: assistantContent.map((part) => {
        if (part.type === 'text') {
          return { type: 'text' as const, text: part.text! }
        }

        if (part.type === 'reasoning') {
          return { type: 'reasoning' as const, text: part.text! }
        }

        return {
          type: 'tool-call' as const,
          toolCallId: part.toolCallId!,
          toolName: part.toolName!,
          input: part.input!,
        }
      }),
    })
  }

  private async executeQueryToolCall(
    toolCall: { toolCallId: string; toolName: string; input: unknown },
    toolContext: ToolContext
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
        result: agentToolResultHelper.serializeForModel(output),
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

  private isToolConcurrencySafe(toolName: string, input: Record<string, unknown>): boolean {
    return this.executionPolicy.resolveConcurrencySafe(toolName, input)
  }
}

export { AgentTurnHelper }
