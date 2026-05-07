import { generateText, streamText } from 'ai'
import type { ModelMessage, TextStreamPart, ToolSet } from 'ai'
import { AppError } from '@shared/error'
import { ChatRuntimeEvents } from '@shared/types'
import type { ModelRequestOptions } from '@shared/types'
import { compactToolInputForModel } from '@shared/utils/toolResultSerialization'
import type { ToolContext, TurnState } from '../../tools/ToolTypes'
import type { ToolRegistry } from '../../tools/ToolRegistry'
import { ToolExecutor } from '../ToolExecutor'
import { ToolExecutionPolicy } from '../ToolExecutionPolicy'
import type { AgentProvider } from './AgentRuntimeHelper'
import { agentToolResultHelper } from './AgentToolResultHelper'
import { sanitizeModelHistoryForProvider } from './modelHistorySanitization'
import { assertValidModelHistoryForProvider } from './modelHistoryValidation'
import type { ExecutionEventBus } from '../../events/ExecutionEventBus'

interface AssistantContentPart {
  type: 'text' | 'reasoning' | 'tool-call'
  text?: string
  toolCallId?: string
  toolName?: string
  input?: Record<string, unknown>
  replayable?: boolean
}

type AssistantModelContentPart =
  | { type: 'text'; text: string }
  | { type: 'tool-call'; toolCallId: string; toolName: string; input: Record<string, unknown> }

interface QueryToolResult {
  toolCallId: string
  toolName: string
  result: string
}

interface StreamRawChunkDiagnostic {
  type: string | null
  keys: string[]
  choiceCount: number | null
  deltaType: string | null
  deltaKeys: string[]
  contentBlockType: string | null
  contentBlockKeys: string[]
  messageStopReason: string | null
  messageModel: string | null
  messageContentCount: number | null
  messageUsageInputTokens: number | null
  messageUsageOutputTokens: number | null
  messageKeys: string[]
  messageContentTypes: string[]
  itemType: string | null
  itemKeys: string[]
}

interface StreamDiagnostics {
  totalChunks: number
  partTypes: Record<string, number>
  textDeltaChars: number
  reasoningDeltaChars: number
  rawVisibleChars: number
  rawReasoningChars: number
  toolCallCount: number
  finishReasons: string[]
  rawFinishReasons: string[]
  outputTokens: number | null
  reasoningTokens: number | null
  rawSamples: StreamRawChunkDiagnostic[]
}

type StreamDiagnosticsSummary = Omit<StreamDiagnostics, 'rawSamples'> & {
  rawSamples: StreamRawChunkDiagnostic[]
  rawSampleSummaries: string[]
}

const ConnectionRetryDelayMs = 3_000
const MaxConnectionRetryAttempts = 5
const AiSdkMaxRetries = 0
const MaxRawDiagnosticSamples = 8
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
        const providerHistory = this.sanitizeHistoryForProvider(
          args.history,
          'stream',
          args.turn
        )
        const stream = streamText<ToolSet>({
          model: args.provider(args.model, args.modelRequestOptions),
          system: args.systemPrompt,
          messages: providerHistory,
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
      () => {
        const providerHistory = this.sanitizeHistoryForProvider(args.history, 'query', null)
        return generateText({
          model: args.provider(args.model, args.modelRequestOptions),
          system: args.systemPrompt,
          messages: providerHistory,
          tools: this.toolRegistry.toAiTools(args.toolContext, args.allowedTools),
          abortSignal: args.toolContext.abortSignal,
          maxRetries: AiSdkMaxRetries,
        })
      },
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
    args: Pick<ExecuteStreamTurnArgs, 'abortSignal' | 'executor' | 'events' | 'model'> & {
      toolContext?: Pick<ToolContext, 'locale'>
    }
  ): Promise<AssistantContentPart[]> {
    const assistantContent: AssistantContentPart[] = []
    const diagnostics = this.createStreamDiagnostics()
    let currentText = ''
    let pendingRawTextFallback = ''
    let hasTextOutput = false
    const flushPendingRawTextFallback = (): void => {
      if (hasTextOutput || !pendingRawTextFallback) {
        return
      }

      hasTextOutput = true
      this.appendTextDelta(pendingRawTextFallback, turnState, args.events, (text) => {
        currentText += text
      })
      pendingRawTextFallback = ''
    }

    for await (const chunk of fullStream) {
      if (args.abortSignal.aborted) {
        break
      }

      const part = chunk as TextStreamPart<ToolSet>
      this.recordStreamPartDiagnostics(diagnostics, part)

      if (part.type === 'text-delta') {
        hasTextOutput = !!part.text || hasTextOutput
        this.appendTextDelta(part.text, turnState, args.events, (text) => {
          currentText += text
        })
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
          diagnostics.rawReasoningChars += reasoningText.length
          turnState.hasVisibleOutput = true
          assistantContent.push({ type: 'reasoning', text: reasoningText })
          args.events.emitReasoningDelta({
            id: 'deepseek-reasoning',
            text: reasoningText,
          })
        }
        const visibleText = this.extractVisibleTextFromRawChunk(part.rawValue)
        diagnostics.rawVisibleChars += visibleText.length
        pendingRawTextFallback += visibleText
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

      flushPendingRawTextFallback()

      if (currentText) {
        assistantContent.push({ type: 'text', text: currentText })
        currentText = ''
      }

      const input = part.input as Record<string, unknown>
      turnState.hasVisibleOutput = true
      diagnostics.toolCallCount += 1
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

    flushPendingRawTextFallback()

    if (currentText) {
      assistantContent.push({ type: 'text', text: currentText })
    }

    if (!args.abortSignal.aborted && !turnState.hasVisibleOutput && !turnState.hasToolUse) {
      if (diagnostics.totalChunks > 0) {
        const fallbackText = this.buildNonDisplayableResponseMessage(
          diagnostics,
          args.toolContext?.locale ?? 'zh-CN'
        )
        this.log.warn('assistant stream completed without displayable output', {
          turn: turnState.turn,
          model: args.model,
          diagnostics: this.summarizeStreamDiagnostics(diagnostics),
        })
        this.appendTextDelta(fallbackText, turnState, args.events, (text) => {
          currentText += text
        })
        assistantContent.push({ type: 'text', text: currentText, replayable: false })
        return assistantContent
      }

      throw new AppError(
        'MODEL_EMPTY_RESPONSE',
        '模型完成了请求，但没有返回任何可见内容。请切换模型或稍后重试。',
        undefined,
        { turn: turnState.turn }
      )
    }

    return assistantContent
  }

  private createStreamDiagnostics(): StreamDiagnostics {
    return {
      totalChunks: 0,
      partTypes: {},
      textDeltaChars: 0,
      reasoningDeltaChars: 0,
      rawVisibleChars: 0,
      rawReasoningChars: 0,
      toolCallCount: 0,
      finishReasons: [],
      rawFinishReasons: [],
      outputTokens: null,
      reasoningTokens: null,
      rawSamples: [],
    }
  }

  private recordStreamPartDiagnostics(
    diagnostics: StreamDiagnostics,
    part: TextStreamPart<ToolSet>
  ): void {
    diagnostics.totalChunks += 1
    diagnostics.partTypes[part.type] = (diagnostics.partTypes[part.type] ?? 0) + 1

    if (part.type === 'text-delta') {
      diagnostics.textDeltaChars += part.text.length
      return
    }

    if (part.type === 'reasoning-delta') {
      diagnostics.reasoningDeltaChars += part.text.length
      return
    }

    if (part.type === 'finish') {
      this.recordFinishDiagnostics(diagnostics, part)
      return
    }

    if (part.type === 'finish-step') {
      this.recordFinishDiagnostics(diagnostics, part)
      return
    }

    if (part.type === 'raw') {
      this.recordRawChunkDiagnostic(diagnostics, part.rawValue)
    }
  }

  private recordFinishDiagnostics(
    diagnostics: StreamDiagnostics,
    part: Extract<TextStreamPart<ToolSet>, { type: 'finish' | 'finish-step' }>
  ): void {
    if (
      typeof part.finishReason === 'string' &&
      !diagnostics.finishReasons.includes(part.finishReason)
    ) {
      diagnostics.finishReasons.push(part.finishReason)
    }

    if (
      typeof part.rawFinishReason === 'string' &&
      !diagnostics.rawFinishReasons.includes(part.rawFinishReason)
    ) {
      diagnostics.rawFinishReasons.push(part.rawFinishReason)
    }

    const usage = part.type === 'finish' ? part.totalUsage : part.usage
    diagnostics.outputTokens = this.maxNullableNumber(
      diagnostics.outputTokens,
      this.readNumber((usage as Record<string, unknown> | undefined)?.outputTokens)
    )
    diagnostics.reasoningTokens = this.maxNullableNumber(
      diagnostics.reasoningTokens,
      this.readNestedNumber(usage, ['reasoningTokens']) ??
        this.readNestedNumber(usage, ['outputTokensDetails', 'reasoningTokens']) ??
        this.readNestedNumber(usage, ['completionTokensDetails', 'reasoningTokens'])
    )
  }

  private recordRawChunkDiagnostic(diagnostics: StreamDiagnostics, rawValue: unknown): void {
    if (diagnostics.rawSamples.length >= MaxRawDiagnosticSamples) {
      return
    }

    if (!rawValue || typeof rawValue !== 'object') {
      diagnostics.rawSamples.push({
        type: null,
        keys: [],
        choiceCount: null,
        deltaType: null,
        deltaKeys: [],
        contentBlockType: null,
        contentBlockKeys: [],
        messageStopReason: null,
        messageModel: null,
        messageContentCount: null,
        messageUsageInputTokens: null,
        messageUsageOutputTokens: null,
        messageKeys: [],
        messageContentTypes: [],
        itemType: null,
        itemKeys: [],
      })
      return
    }

    const record = rawValue as Record<string, unknown>
    const choices = Array.isArray(record.choices) ? record.choices : []
    const firstChoice = choices.find(
      (choice): choice is Record<string, unknown> =>
        !!choice && typeof choice === 'object' && !Array.isArray(choice)
    )
    const delta =
      firstChoice?.delta && typeof firstChoice.delta === 'object'
        ? (firstChoice.delta as Record<string, unknown>)
        : record.delta && typeof record.delta === 'object' && !Array.isArray(record.delta)
          ? (record.delta as Record<string, unknown>)
          : null
    const contentBlock =
      record.content_block &&
      typeof record.content_block === 'object' &&
      !Array.isArray(record.content_block)
        ? (record.content_block as Record<string, unknown>)
        : null
    const message =
      firstChoice?.message && typeof firstChoice.message === 'object'
        ? (firstChoice.message as Record<string, unknown>)
        : record.message && typeof record.message === 'object' && !Array.isArray(record.message)
          ? (record.message as Record<string, unknown>)
          : null
    const item =
      record.item && typeof record.item === 'object' && !Array.isArray(record.item)
        ? (record.item as Record<string, unknown>)
        : null
    const messageUsage =
      message?.usage && typeof message.usage === 'object' && !Array.isArray(message.usage)
        ? (message.usage as Record<string, unknown>)
        : null
    const messageContent = message?.content

    diagnostics.rawSamples.push({
      type: typeof record.type === 'string' ? record.type : null,
      keys: this.safeObjectKeys(record),
      choiceCount: Array.isArray(record.choices) ? record.choices.length : null,
      deltaType: typeof delta?.type === 'string' ? delta.type : null,
      deltaKeys: delta ? this.safeObjectKeys(delta) : [],
      contentBlockType: typeof contentBlock?.type === 'string' ? contentBlock.type : null,
      contentBlockKeys: contentBlock ? this.safeObjectKeys(contentBlock) : [],
      messageStopReason: typeof message?.stop_reason === 'string' ? message.stop_reason : null,
      messageModel: typeof message?.model === 'string' ? message.model : null,
      messageContentCount: Array.isArray(messageContent) ? messageContent.length : null,
      messageUsageInputTokens: this.readNumber(messageUsage?.input_tokens),
      messageUsageOutputTokens: this.readNumber(messageUsage?.output_tokens),
      messageKeys: message ? this.safeObjectKeys(message) : [],
      messageContentTypes: this.readContentTypes(messageContent),
      itemType: typeof item?.type === 'string' ? item.type : null,
      itemKeys: item ? this.safeObjectKeys(item) : [],
    })
  }

  private buildNonDisplayableResponseMessage(
    diagnostics: StreamDiagnostics,
    locale: ToolContext['locale']
  ): string {
    const finishReason = diagnostics.finishReasons[0] ?? diagnostics.rawFinishReasons[0] ?? null

    if (locale === 'en-US') {
      const retryHint =
        finishReason === 'length'
          ? 'The request may have reached the output token limit, or the provider may be busy, rate limited, or temporarily unavailable. Please try again shortly, or increase the output token limit.'
          : 'This may be caused by high provider traffic, rate limiting, or a temporary provider issue. Please try again shortly.'

      return `Model returned an empty response. ${retryHint}`
    }

    const retryHint =
      finishReason === 'length'
        ? '请求可能到达了输出 token 上限，也可能遇到服务商高峰、限流或临时网关问题。请稍后重试，或适当提高输出 token 上限。'
        : '这通常是模型服务商当前流量较高、请求被限流或临时网关问题导致的。请稍后重试。'

    return `模型返回了空响应。${retryHint}`
  }

  private summarizeStreamDiagnostics(diagnostics: StreamDiagnostics): StreamDiagnosticsSummary {
    const rawSamples = diagnostics.rawSamples.map((sample) => ({
      ...sample,
      keys: sample.keys.slice(0, 12),
      deltaKeys: sample.deltaKeys.slice(0, 12),
      contentBlockKeys: sample.contentBlockKeys.slice(0, 12),
      messageKeys: sample.messageKeys.slice(0, 12),
      messageContentTypes: sample.messageContentTypes.slice(0, 12),
      itemKeys: sample.itemKeys.slice(0, 12),
    }))

    return {
      ...diagnostics,
      rawSamples,
      rawSampleSummaries: rawSamples.map((sample) => this.formatRawDiagnosticSample(sample)),
    }
  }

  private formatRawDiagnosticSample(sample: StreamRawChunkDiagnostic): string {
    return [
      `type=${sample.type ?? 'n/a'}`,
      `keys=${sample.keys.join('|') || 'n/a'}`,
      sample.choiceCount === null ? null : `choices=${sample.choiceCount}`,
      sample.deltaType ? `deltaType=${sample.deltaType}` : null,
      sample.deltaKeys.length ? `deltaKeys=${sample.deltaKeys.join('|')}` : null,
      sample.contentBlockType ? `contentBlockType=${sample.contentBlockType}` : null,
      sample.contentBlockKeys.length
        ? `contentBlockKeys=${sample.contentBlockKeys.join('|')}`
        : null,
      sample.messageStopReason ? `messageStopReason=${sample.messageStopReason}` : null,
      sample.messageModel ? `messageModel=${sample.messageModel}` : null,
      sample.messageContentCount === null
        ? null
        : `messageContentCount=${sample.messageContentCount}`,
      sample.messageUsageInputTokens === null
        ? null
        : `messageUsageInputTokens=${sample.messageUsageInputTokens}`,
      sample.messageUsageOutputTokens === null
        ? null
        : `messageUsageOutputTokens=${sample.messageUsageOutputTokens}`,
      sample.messageKeys.length ? `messageKeys=${sample.messageKeys.join('|')}` : null,
      sample.messageContentTypes.length
        ? `messageContentTypes=${sample.messageContentTypes.join('|')}`
        : null,
      sample.itemType ? `itemType=${sample.itemType}` : null,
      sample.itemKeys.length ? `itemKeys=${sample.itemKeys.join('|')}` : null,
    ]
      .filter((part): part is string => !!part)
      .join(' ')
  }

  private appendTextDelta(
    text: string,
    turnState: TurnState,
    events: Pick<ExecutionEventBus, 'emitTextDelta'>,
    appendCurrentText: (text: string) => void
  ): void {
    if (!text) {
      return
    }

    appendCurrentText(text)
    turnState.accumulatedText += text
    turnState.hasVisibleOutput = true
    events.emitTextDelta(text)
  }

  private extractReasoningDeltaFromRawChunk(rawValue: unknown): string {
    if (!rawValue || typeof rawValue !== 'object') {
      return ''
    }

    const record = rawValue as Record<string, unknown>
    const anthropicReasoningText = this.extractAnthropicReasoningText(record)
    if (anthropicReasoningText) {
      return anthropicReasoningText
    }

    const responseReasoningText = this.extractResponsesReasoningText(record)
    if (responseReasoningText) {
      return responseReasoningText
    }

    const choices = record.choices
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
        return (
          this.readReasoningText(record.reasoning_content) ||
          this.readReasoningText(record.reasoningContent) ||
          this.readReasoningText(record.reasoning) ||
          this.readReasoningText(record.thinking) ||
          this.readReasoningText(record.thought) ||
          this.readReasoningText(record.thoughts) ||
          this.readReasoningText(record.reasoning_details) ||
          this.readReasoningText(record.reasoningDetails)
        )
      })
      .join('')
  }

  private extractResponsesReasoningText(record: Record<string, unknown>): string {
    if (record.type === 'response.reasoning_summary_text.delta') {
      return this.readReasoningText(record.delta)
    }

    if (record.type === 'response.output_item.done') {
      return this.extractResponseReasoningItemText(record.item)
    }

    return ''
  }

  private extractAnthropicReasoningText(record: Record<string, unknown>): string {
    const type = record.type
    if (type !== 'content_block_delta' && type !== 'content_block_start') {
      return ''
    }

    const delta =
      record.delta && typeof record.delta === 'object' && !Array.isArray(record.delta)
        ? (record.delta as Record<string, unknown>)
        : null
    const contentBlock =
      record.content_block &&
      typeof record.content_block === 'object' &&
      !Array.isArray(record.content_block)
        ? (record.content_block as Record<string, unknown>)
        : null
    const deltaType = typeof delta?.type === 'string' ? delta.type : null
    const contentBlockType = typeof contentBlock?.type === 'string' ? contentBlock.type : null

    if (deltaType === 'thinking_delta') {
      return (
        this.readReasoningText(delta?.thinking) ||
        this.readReasoningText(delta?.thought) ||
        this.readReasoningText(delta?.text)
      )
    }

    if (contentBlockType === 'thinking' || contentBlockType === 'redacted_thinking') {
      return (
        this.readReasoningText(contentBlock?.thinking) || this.readReasoningText(contentBlock?.text)
      )
    }

    return ''
  }

  private extractResponseReasoningItemText(item: unknown): string {
    if (!item || typeof item !== 'object') {
      return ''
    }

    const record = item as Record<string, unknown>
    if (record.type !== 'reasoning') {
      return ''
    }

    return this.readReasoningText(record.summary)
  }

  private extractVisibleTextFromRawChunk(rawValue: unknown): string {
    if (!rawValue || typeof rawValue !== 'object') {
      return ''
    }

    const record = rawValue as Record<string, unknown>
    const anthropicText = this.extractAnthropicVisibleText(record)
    if (anthropicText) {
      return anthropicText
    }

    const responseText = this.extractResponsesVisibleText(record)
    if (responseText) {
      return responseText
    }

    const choices = record.choices
    if (!Array.isArray(choices)) {
      return ''
    }

    return choices
      .map((choice) => {
        if (!choice || typeof choice !== 'object') {
          return ''
        }

        const choiceRecord = choice as Record<string, unknown>
        return [
          this.extractChoiceVisibleText(choiceRecord.delta),
          this.extractChoiceVisibleText(choiceRecord.message),
        ].join('')
      })
      .join('')
  }

  private extractResponsesVisibleText(record: Record<string, unknown>): string {
    const type = record.type
    if (type === 'response.output_text.delta' || type === 'response.refusal.delta') {
      return this.readVisibleText(record.delta)
    }

    if (type === 'response.output_item.done') {
      return this.extractResponseOutputItemText(record.item)
    }

    return ''
  }

  private extractAnthropicVisibleText(record: Record<string, unknown>): string {
    const type = record.type
    if (
      type !== 'content_block_delta' &&
      type !== 'content_block_start' &&
      type !== 'message_start'
    ) {
      return ''
    }

    const delta =
      record.delta && typeof record.delta === 'object' && !Array.isArray(record.delta)
        ? (record.delta as Record<string, unknown>)
        : null
    const contentBlock =
      record.content_block &&
      typeof record.content_block === 'object' &&
      !Array.isArray(record.content_block)
        ? (record.content_block as Record<string, unknown>)
        : null
    const message =
      record.message && typeof record.message === 'object' && !Array.isArray(record.message)
        ? (record.message as Record<string, unknown>)
        : null
    const deltaType = typeof delta?.type === 'string' ? delta.type : null
    const contentBlockType = typeof contentBlock?.type === 'string' ? contentBlock.type : null

    if (type === 'content_block_delta') {
      return deltaType === 'text_delta' || deltaType === null
        ? this.readVisibleText(delta?.text)
        : ''
    }

    if (type === 'content_block_start') {
      return contentBlockType === 'text' || contentBlockType === null
        ? this.readVisibleText(contentBlock?.text)
        : ''
    }

    return this.readVisibleText(message?.content)
  }

  private extractResponseOutputItemText(item: unknown): string {
    if (!item || typeof item !== 'object') {
      return ''
    }

    const record = item as Record<string, unknown>
    if (record.type !== 'message') {
      return ''
    }

    return this.readVisibleText(record.content)
  }

  private extractChoiceVisibleText(value: unknown): string {
    if (!value || typeof value !== 'object') {
      return ''
    }

    const record = value as Record<string, unknown>
    return [this.readVisibleText(record.refusal), this.readVisibleText(record.content)].join('')
  }

  private readVisibleText(value: unknown): string {
    if (typeof value === 'string') {
      return value
    }

    if (Array.isArray(value)) {
      return value.map((item) => this.readVisibleText(item)).join('')
    }

    if (!value || typeof value !== 'object') {
      return ''
    }

    const record = value as Record<string, unknown>
    return this.readVisibleText(record.text) || this.readVisibleText(record.content)
  }

  private readReasoningText(value: unknown): string {
    if (typeof value === 'string') {
      return value
    }

    if (Array.isArray(value)) {
      return value.map((item) => this.readReasoningText(item)).join('')
    }

    if (!value || typeof value !== 'object') {
      return ''
    }

    const record = value as Record<string, unknown>
    return (
      this.readReasoningText(record.text) ||
      this.readReasoningText(record.content) ||
      this.readReasoningText(record.summary) ||
      this.readReasoningText(record.delta)
    )
  }

  private readNumber(value: unknown): number | null {
    return typeof value === 'number' && Number.isFinite(value) ? value : null
  }

  private readNestedNumber(value: unknown, path: string[]): number | null {
    let current = value
    for (const key of path) {
      if (!current || typeof current !== 'object') {
        return null
      }

      current = (current as Record<string, unknown>)[key]
    }

    return this.readNumber(current)
  }

  private maxNullableNumber(left: number | null, right: number | null): number | null {
    if (left === null) {
      return right
    }

    if (right === null) {
      return left
    }

    return Math.max(left, right)
  }

  private readContentTypes(value: unknown): string[] {
    if (!Array.isArray(value)) {
      return []
    }

    return value
      .map((item) => {
        if (!item || typeof item !== 'object' || Array.isArray(item)) {
          return null
        }

        const type = (item as Record<string, unknown>).type
        return typeof type === 'string' ? type : null
      })
      .filter((type): type is string => !!type)
  }

  private safeObjectKeys(value: Record<string, unknown>): string[] {
    return Object.keys(value).sort()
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
    const isArgsValidationFailure = appError.message.includes('Tool arguments validation failed')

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
        if (part.replayable === false) {
          return
        }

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
        input: compactToolInputForModel(part.input!),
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

  private sanitizeHistoryForProvider(
    history: ModelMessage[],
    phase: 'stream' | 'query',
    turn: number | null
  ): ModelMessage[] {
    const sanitization = sanitizeModelHistoryForProvider(history)
    if (sanitization.changedMessages <= 0) {
      assertValidModelHistoryForProvider(history, { phase, turn })
      return history
    }

    history.splice(0, history.length, ...sanitization.history)
    this.log.warn('provider history sanitized before model request', {
      phase,
      turn,
      changedMessages: sanitization.changedMessages,
      historyMessages: history.length,
    })
    assertValidModelHistoryForProvider(history, { phase, turn })
    return history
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
