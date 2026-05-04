import { generateText, streamText } from 'ai'
import type { ModelMessage, TextStreamPart, ToolSet } from 'ai'
import { AppError } from '@shared/error'
import { ChatRuntimeEvents } from '@shared/types'
import type { ModelRequestOptions } from '@shared/types'
import type { ToolContext, TurnState } from '../../tools/ToolTypes'
import type { ToolRegistry } from '../../tools/ToolRegistry'
import { ToolExecutor } from '../ToolExecutor'
import { ToolExecutionPolicy } from '../ToolExecutionPolicy'
import type { AgentProvider } from './AgentRuntimeHelper'
import { agentToolResultHelper } from './AgentToolResultHelper'
import type { ExecutionEventBus } from '../../events/ExecutionEventBus'

interface AssistantContentPart {
  type: 'text' | 'reasoning' | 'tool-call'
  text?: string
  toolCallId?: string
  toolName?: string
  input?: Record<string, unknown>
}

type AssistantModelContentPart =
  | { type: 'text'; text: string }
  | { type: 'tool-call'; toolCallId: string; toolName: string; input: Record<string, unknown> }

interface QueryToolResult {
  toolCallId: string
  toolName: string
  result: string
}

const ConnectionRetryDelayMs = 3_000
const MaxConnectionRetryAttempts = 5
const AiSdkMaxRetries = 0
const NonConnectionApiErrorCodes = new Set([
  'authentication_error',
  'bad_request',
  'billing_error',
  'billing_hard_limit_reached',
  'content_policy_violation',
  'context_length_exceeded',
  'forbidden',
  'insufficient_quota',
  'invalid_api_key',
  'invalid_prompt',
  'invalid_request_error',
  'model_not_available',
  'model_not_found',
  'not_found',
  'not_found_error',
  'permission_denied',
  'permission_error',
  'rate_limit_error',
  'rate_limit_exceeded',
  'unauthorized',
  'unsupported_parameter',
])
const NonConnectionApiErrorMessageKeywords = [
  'check your plan and billing',
  'context length',
  'exceeded your current quota',
  '401 unauthorized',
  '403 forbidden',
  'auth credentials',
  'authentication',
  'authorization',
  'expired token',
  'forbidden',
  'incorrect api key',
  'insufficient_quota',
  'invalid api key',
  'invalid_api_key',
  'jwt expired',
  'missing authentication header',
  'not authorized',
  'permission denied',
  'permission_denied',
  'rate limit',
  'too many requests',
  'unauthorized',
]

export interface ExecuteStreamTurnArgs {
  provider: AgentProvider
  model: string
  modelRequestOptions?: ModelRequestOptions
  systemPrompt: string
  history: ModelMessage[]
  toolContext: ToolContext
  allowTools?: string[]
  executor: ToolExecutor
  events: ExecutionEventBus
  abortSignal: AbortSignal
  turn: number
}

export interface StreamTurnResult {
  hasToolUse: boolean
}

export interface ExecuteQueryTurnArgs {
  provider: AgentProvider
  model: string
  modelRequestOptions?: ModelRequestOptions
  systemPrompt: string
  history: ModelMessage[]
  toolContext: ToolContext
  allowedTools: string[]
  events?: ExecutionEventBus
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
          model: args.provider(args.model, args.modelRequestOptions),
          system: args.systemPrompt,
          messages: args.history,
          tools: this.toolRegistry.toAiTools(args.toolContext, args.allowTools),
          abortSignal: args.abortSignal,
          maxRetries: AiSdkMaxRetries,
          includeRawChunks: true,
          onError: () => undefined,
        })

        return this.consumeAssistantStream(stream.fullStream, turnState, args)
      },
      {
        phase: 'stream',
        turn: args.turn,
        abortSignal: args.abortSignal,
        hasVisibleOutput: () => turnState.hasVisibleOutput,
        hasToolUse: () => turnState.hasToolUse,
        onRetry: (_error, attempt) => {
          args.events.emitRuntime(
            ChatRuntimeEvents.reconnecting(attempt, MaxConnectionRetryAttempts)
          )
        },
      }
    )
    this.appendAssistantMessage(args.history, assistantContent)
    args.events.emitAssistantRaw({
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
          model: args.provider(args.model, args.modelRequestOptions),
          system: args.systemPrompt,
          messages: args.history,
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
    args: Pick<ExecuteStreamTurnArgs, 'abortSignal' | 'executor' | 'events'>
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
        args.events.emitTextDelta(part.text)
        continue
      }

      if (part.type === 'reasoning-delta') {
        turnState.hasVisibleOutput = true
        assistantContent.push({ type: 'reasoning', text: part.text })
        args.events.emitReasoningDelta({
          id: part.id,
          text: part.text,
        })
        continue
      }

      if (part.type === 'raw') {
        const reasoningText = this.extractReasoningDeltaFromRawChunk(part.rawValue)
        if (reasoningText) {
          turnState.hasVisibleOutput = true
          assistantContent.push({ type: 'reasoning', text: reasoningText })
          args.events.emitReasoningDelta({
            id: 'deepseek-reasoning',
            text: reasoningText,
          })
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
      assistantContent.push({
        type: 'tool-call',
        toolCallId: part.toolCallId,
        toolName: part.toolName,
        input,
      })

      args.events.emitToolStart({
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

    if (!args.abortSignal.aborted && !turnState.hasVisibleOutput && !turnState.hasToolUse) {
      throw new AppError(
        'MODEL_EMPTY_RESPONSE',
        '模型完成了请求，但没有返回任何可见内容。请切换模型或稍后重试。',
        undefined,
        { turn: turnState.turn }
      )
    }

    return assistantContent
  }

  private extractReasoningDeltaFromRawChunk(rawValue: unknown): string {
    if (!rawValue || typeof rawValue !== 'object') {
      return ''
    }

    const choices = (rawValue as { choices?: unknown }).choices
    if (!Array.isArray(choices)) {
      return ''
    }

    return choices
      .map((choice) => {
        if (!choice || typeof choice !== 'object') {
          return ''
        }

        const delta = (choice as { delta?: unknown }).delta
        if (!delta || typeof delta !== 'object') {
          return ''
        }

        const record = delta as Record<string, unknown>
        return this.readReasoningText(record.reasoning_content) ||
          this.readReasoningText(record.reasoningContent) ||
          this.readReasoningText(record.reasoning)
      })
      .join('')
  }

  private readReasoningText(value: unknown): string {
    return typeof value === 'string' ? value : ''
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
      onRetry?: (error: AppError, attempt: number) => void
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
        options.onRetry?.(appError, attempt)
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
    if (options.abortSignal.aborted) {
      return false
    }

    const appError = AppError.from(error)
    if (this.isAbortError(appError)) {
      return false
    }

    if (attempt > MaxConnectionRetryAttempts) {
      return false
    }

    // 工具参数 schema 校验失败时，错误由 ToolExecutionPolicy.executePrepared 抛出，
    // 此时流已经接收完毕（hasVisibleOutput=true / hasToolUse=true），
    // 但根本原因是流被截断导致参数不完整，应当允许整轮重试。
    // 通过错误消息中的特殊标记识别该场景，跳过 hasVisibleOutput 保护。
    const isArgsValidationFailure = appError.message.includes(
      'Tool arguments validation failed'
    )

    if (!isArgsValidationFailure) {
      if ((options.hasVisibleOutput?.() ?? false) || (options.hasToolUse?.() ?? false)) {
        return false
      }
    }

    if (
      this.hasExplicitNonConnectionApiFailure(error) ||
      this.hasExplicitNonConnectionApiFailure(appError)
    ) {
      return false
    }

    return this.isTransientConnectionError(appError)
  }

  private isTransientConnectionError(error: AppError): boolean {
    if (this.hasExplicitNonConnectionApiFailure(error)) {
      return false
    }

    if (error.code === 'NETWORK' || error.code === 'TIMEOUT') {
      return true
    }

    const fingerprint = this.buildErrorFingerprint(error).toLowerCase()
    if (!fingerprint) {
      return false
    }

    return [
      'network error',
      'connection error',
      'connection reset',
      'connection closed',
      'connection lost',
      'cannot connect to api',
      'disconnected',
      'other side closed',
      'socket hang up',
      'socket closed',
      'secure tls connection',
      'tls connection',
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
    ].some((keyword) => fingerprint.includes(keyword))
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
      const withCause = error as Error & {
        code?: unknown
        cause?: unknown
        lastError?: unknown
        errors?: unknown
      }
      return [
        error.name,
        error.message,
        typeof withCause.code === 'string' ? withCause.code : null,
        this.buildErrorFingerprint(withCause.cause, depth + 1),
        this.buildErrorFingerprint(withCause.lastError, depth + 1),
        Array.isArray(withCause.errors)
          ? withCause.errors
              .map((nestedError) => this.buildErrorFingerprint(nestedError, depth + 1))
              .filter(Boolean)
              .join(' ')
          : null,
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
        this.buildErrorFingerprint(record.lastError, depth + 1),
        Array.isArray(record.errors)
          ? record.errors
              .map((nestedError) => this.buildErrorFingerprint(nestedError, depth + 1))
              .filter(Boolean)
              .join(' ')
          : null,
      ]
        .filter(Boolean)
        .join(' ')
    }

    return String(error)
  }

  private hasExplicitNonConnectionApiFailure(error: unknown, depth = 0): boolean {
    if (depth > 5 || error == null) {
      return false
    }

    if (typeof error === 'string') {
      return this.isNonConnectionApiMessage(error)
    }

    if (typeof error !== 'object') {
      return false
    }

    if (Array.isArray(error)) {
      return error.some((item) => this.hasExplicitNonConnectionApiFailure(item, depth + 1))
    }

    if (error instanceof Error) {
      const withDetails = error as Error & {
        code?: unknown
        type?: unknown
        status?: unknown
        statusCode?: unknown
        cause?: unknown
        error?: unknown
        lastError?: unknown
        errors?: unknown
      }

      return (
        this.isNonConnectionApiCode(withDetails.code) ||
        this.isNonConnectionApiCode(withDetails.type) ||
        this.isNonConnectionApiStatus(withDetails.status) ||
        this.isNonConnectionApiStatus(withDetails.statusCode) ||
        this.isNonConnectionApiMessage(error.message) ||
        this.hasExplicitNonConnectionApiFailure(withDetails.cause, depth + 1) ||
        this.hasExplicitNonConnectionApiFailure(withDetails.error, depth + 1) ||
        this.hasExplicitNonConnectionApiFailure(withDetails.lastError, depth + 1) ||
        this.hasExplicitNonConnectionApiFailure(withDetails.errors, depth + 1)
      )
    }

    const record = error as Record<string, unknown>
    return (
      this.isNonConnectionApiCode(record.code) ||
      this.isNonConnectionApiCode(record.type) ||
      this.isNonConnectionApiStatus(record.status) ||
      this.isNonConnectionApiStatus(record.statusCode) ||
      this.isNonConnectionApiMessage(record.message) ||
      this.hasExplicitNonConnectionApiFailure(record.error, depth + 1) ||
      this.hasExplicitNonConnectionApiFailure(record.cause, depth + 1) ||
      this.hasExplicitNonConnectionApiFailure(record.lastError, depth + 1) ||
      this.hasExplicitNonConnectionApiFailure(record.errors, depth + 1)
    )
  }

  private isNonConnectionApiCode(code: unknown): boolean {
    return typeof code === 'string' && NonConnectionApiErrorCodes.has(code.trim().toLowerCase())
  }

  private isNonConnectionApiStatus(status: unknown): boolean {
    return typeof status === 'number' && status >= 400 && status <= 599
  }

  private isNonConnectionApiMessage(message: unknown): boolean {
    if (typeof message !== 'string') {
      return false
    }

    const normalized = message.toLowerCase()
    return NonConnectionApiErrorMessageKeywords.some((keyword) => normalized.includes(keyword))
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

  private getRetryDelayMs(_attempt: number): number {
    return ConnectionRetryDelayMs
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
    const modelContent: AssistantModelContentPart[] = []

    assistantContent.forEach((part) => {
      if (part.type === 'text') {
        modelContent.push({ type: 'text', text: part.text! })
        return
      }

      if (part.type === 'reasoning') {
        return
      }

      modelContent.push({
        type: 'tool-call',
        toolCallId: part.toolCallId!,
        toolName: part.toolName!,
        input: part.input!,
      })
    })

    if (!modelContent.length) {
      return
    }

    history.push({
      role: 'assistant',
      content: modelContent,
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
