import type { ModelMessage, TextStreamPart, ToolSet } from 'ai'

import { AppError } from '@velaros/core/error'
import { logRuntime } from '@velaros/core/logger'
import type {
  AppLocale,
  ChatRuntimeEvent,
  StreamReasoningPayload,
  StreamToolCallPayload,
} from '@velaros/core/types'
import { ChatRuntimeEvents } from '@velaros/core/types'
import { TimerScope } from '@velaros/core/utils/TimerScope'

import { ToolExecutionPolicy, type ToolExecutionPolicyRegistry } from '../../tools'
import type { AssistantContentPart } from '../history'

import { AgentStreamDiagnosticHelper } from './diagnostics'
import {
  buildEmptyAssistantStreamError,
  shouldRecoverEmptyStreamAsContextPressure,
} from './EmptyStreamRecovery'
import type { StreamDiagnostics } from './types'

const StreamIdleReconnectNoticeDelayMs = 15_000

interface StreamConsumerTurnState {
  turn: number
  hasToolUse: boolean
  accumulatedText: string
  hasVisibleOutput: boolean
  /** 供应方返回的真实输入 token 数（若有）；用于 MMU 用量校准反馈。 */
  inputTokens?: LooseOptional<number>
}

interface StreamConsumerToolExecutor {
  configureContextAttentionGuard?(input: { providerMessages: readonly ModelMessage[] }): void
  enqueue(
    toolCallId: string,
    toolName: string,
    input: Record<string, unknown>,
    isConcurrencySafe: boolean
  ): void
}

interface StreamConsumerEvents {
  emitRuntime?(event: ChatRuntimeEvent): void
  emitReasoningDelta(payload: StreamReasoningPayload): void
  emitTextDelta(text: string): void
  emitToolStart(payload: StreamToolCallPayload): void
}

interface ConsumeAssistantStreamArgs {
  abortSignal: AbortSignal
  executor: StreamConsumerToolExecutor
  events: StreamConsumerEvents
  idleReconnectDelayMs?: number
  model: string
  contextPressure?: {
    percent: number
    usableContextWindow: number
  }
  requestFingerprint?: unknown
  toolContext?: {
    locale?: AppLocale
  }
}

interface PendingStreamToolCall {
  toolCallId: string
  toolName: string
  input: Record<string, unknown>
}

interface StreamIdleReconnectNotifier {
  dispose(): void
  markChunkReceived(): void
}

/**
 * StreamConsumer — AI SDK `fullStream` 的消费者。
 *
 * 职责：把 `streamText` 返回的 `AsyncIterable<TextStreamPart>` 转换成
 *   1) 推送到 UI 的 textDelta / reasoningDelta 事件（通过 ExecutionEventBus），
 *   2) 推送到 ToolExecutor 的 tool-call（统一在这里通过 ToolExecutionPolicy 做参数校验和权限检查），
 *   3) 累积出 assistant 这一轮的 content parts，供 AgentTurnHistoryHelper 写回 history。
 *
 * 设计要点：
 * - 通过 AgentStreamDiagnosticHelper 同步记录每个 chunk 的诊断信息，
 *   一旦遇到非标准的 raw chunk（如 Anthropic content_block_delta），会尝试用
 *   AgentRawStreamTextExtractor 把视觉文本/reasoning 抢救出来作为兜底。
 * - 对 abortSignal 全程响应：循环开头检查，避免在已取消的情况下继续推 UI 事件。
 * - tool-call 不在这里同步执行，仅注册到 ToolExecutor；执行/取消由外层 ToolExecutor 统一调度，
 *   保证“并发安全工具并发执行 / 非并发安全工具串行” 的策略一致。
 */
class StreamConsumer {
  private readonly log = logRuntime.tag('StreamConsumer')
  private readonly streamDiagnosticHelper = new AgentStreamDiagnosticHelper()
  private readonly executionPolicy: ToolExecutionPolicy

  constructor(toolRegistry: ToolExecutionPolicyRegistry) {
    this.executionPolicy = new ToolExecutionPolicy(toolRegistry)
  }

  public async consumeAssistantStream(
    fullStream: AsyncIterable<TextStreamPart<ToolSet>>,
    turnState: StreamConsumerTurnState,
    args: ConsumeAssistantStreamArgs
  ): Promise<AssistantContentPart[]> {
    const assistantContent: AssistantContentPart[] = []
    const diagnostics = this.streamDiagnosticHelper.createStreamDiagnostics()
    const idleReconnectNotifier = this.createIdleReconnectNotifier(args, turnState)
    let currentText = ''
    let pendingRawTextFallback = ''
    let hasTextOutput = false
    const pendingToolCalls: PendingStreamToolCall[] = []
    const flushPendingRawTextFallback = (): void => {
      if (hasTextOutput || !pendingRawTextFallback) return

      hasTextOutput = true
      this.appendTextDelta(pendingRawTextFallback, turnState, args.events, (text) => {
        currentText += text
      })
      pendingRawTextFallback = ''
    }
    const flushCurrentText = (): void => {
      if (!currentText) return

      assistantContent.push({ type: 'text', text: currentText })
      currentText = ''
    }
    const flushPendingToolCalls = (): void => {
      if (pendingToolCalls.isEmpty || args.abortSignal.aborted) return

      flushCurrentText()

      for (const toolCall of pendingToolCalls) {
        assistantContent.push({
          type: 'tool-call',
          toolCallId: toolCall.toolCallId,
          toolName: toolCall.toolName,
          input: toolCall.input,
        })

        args.events.emitRuntime?.(ChatRuntimeEvents.phase('executing-tool'))
        this.log.info('tool call received', {
          turn: turnState.turn,
          toolName: toolCall.toolName,
          toolCallId: toolCall.toolCallId,
        })
        args.events.emitToolStart({
          toolCallId: toolCall.toolCallId,
          toolName: toolCall.toolName,
          args: toolCall.input,
          categoryId: this.executionPolicy.getToolCategoryId(toolCall.toolName) || undefined,
        })

        args.executor.enqueue(
          toolCall.toolCallId,
          toolCall.toolName,
          toolCall.input,
          this.isToolConcurrencySafe(toolCall.toolName, toolCall.input)
        )
      }

      pendingToolCalls.length = 0
    }

    try {
      // TODO[主链路-44]: 消费 AI SDK fullStream；文本/reasoning 直接变成 UI 增量，tool-call 会进入 ToolExecutor。
      for await (const chunk of fullStream) {
        idleReconnectNotifier.markChunkReceived()
        if (args.abortSignal.aborted) {
          break
        }

        const part = chunk
        this.streamDiagnosticHelper.recordStreamPartDiagnostics(diagnostics, part)

        if (part.type === 'text-delta') {
          // TODO[主链路-45]: 普通文本增量走 ExecutionEventBus.emitTextDelta，最终由 Desktop stream bridge 发回 renderer。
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
          const reasoningText = this.streamDiagnosticHelper.extractReasoningDeltaFromRawChunk(
            part.rawValue
          )
          if (reasoningText) {
            diagnostics.rawReasoningChars += reasoningText.length
            turnState.hasVisibleOutput = true
            assistantContent.push({ type: 'reasoning', text: reasoningText })
            args.events.emitReasoningDelta({
              id: 'deepseek-reasoning',
              text: reasoningText,
            })
          }
          const visibleText = this.streamDiagnosticHelper.extractVisibleTextFromRawChunk(
            part.rawValue
          )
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

        const input = (part.input ?? {}) as Record<string, unknown>
        turnState.hasVisibleOutput = true
        diagnostics.toolCallCount += 1
        pendingToolCalls.push({
          toolCallId: part.toolCallId,
          toolName: part.toolName,
          input,
        })
        turnState.hasToolUse = true
      }
    } finally {
      idleReconnectNotifier.dispose()
    }

    flushPendingRawTextFallback()
    flushCurrentText()
    flushPendingToolCalls()

    if (!args.abortSignal.aborted && !turnState.hasVisibleOutput && !turnState.hasToolUse) {
      if (diagnostics.totalChunks > 0) {
        if (shouldRecoverEmptyStreamAsContextPressure(diagnostics, args.contextPressure)) {
          this.log.warn('assistant stream empty under high context pressure', {
            turn: turnState.turn,
            model: args.model,
            diagnostics: this.streamDiagnosticHelper.summarizeStreamDiagnostics(diagnostics),
            contextPressure: args.contextPressure,
          })
          this.emitUsageTelemetry(diagnostics, turnState, args)
          throw buildEmptyAssistantStreamError({
            diagnostics,
            contextPressure: args.contextPressure,
            requestFingerprint: args.requestFingerprint,
            source: 'stream',
            turn: turnState.turn,
          })
        }
        const fallbackText = this.streamDiagnosticHelper.buildNonDisplayableResponseMessage(
          diagnostics,
          args.toolContext?.locale
        )
        this.log.warn('assistant stream completed without displayable output', {
          turn: turnState.turn,
          model: args.model,
          diagnostics: this.streamDiagnosticHelper.summarizeStreamDiagnostics(diagnostics),
        })
        this.emitUsageTelemetry(diagnostics, turnState, args)
        throw buildEmptyAssistantStreamError({
          diagnostics,
          contextPressure: args.contextPressure,
          fallbackText,
          requestFingerprint: args.requestFingerprint,
          source: 'stream',
          turn: turnState.turn,
        })
      }

      throw buildEmptyAssistantStreamError({
        diagnostics,
        contextPressure: args.contextPressure,
        requestFingerprint: args.requestFingerprint,
        source: 'stream',
        turn: turnState.turn,
      })
    }

    this.emitUsageTelemetry(diagnostics, turnState, args)

    return assistantContent
  }

  private emitUsageTelemetry(
    diagnostics: StreamDiagnostics,
    turnState: StreamConsumerTurnState,
    args: ConsumeAssistantStreamArgs
  ): void {
    const hasProviderUsage =
      isNotNull(diagnostics.inputTokens) ||
      isNotNull(diagnostics.outputTokens) ||
      isNotNull(diagnostics.totalTokens) ||
      isNotNull(diagnostics.reasoningTokens) ||
      isNotNull(diagnostics.costUsd)

    if (!hasProviderUsage) return

    // 把真实输入 token 暴露给上层 turn helper，用于 MMU 用量校准反馈。
    turnState.inputTokens = diagnostics.inputTokens

    args.events.emitRuntime?.(
      ChatRuntimeEvents.usageTelemetry({
        turn: turnState.turn,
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

  private createIdleReconnectNotifier(
    args: ConsumeAssistantStreamArgs,
    turnState: StreamConsumerTurnState
  ): StreamIdleReconnectNotifier {
    const delayMs = args.idleReconnectDelayMs ?? StreamIdleReconnectNoticeDelayMs
    const emitRuntime = args.events.emitRuntime
    if (!emitRuntime || delayMs <= 0) return {
      dispose: () => undefined,
      markChunkReceived: () => undefined,
    }

    const timers = new TimerScope({ name: 'StreamConsumer.idleReconnect' })
    let attempt = 0
    let idleNoticeActive = false
    let lease: Nullable<ReturnType<TimerScope['after']>> = null

    const cancelLease = (): void => {
      lease?.cancel()
      lease = null
    }
    const schedule = (): void => {
      cancelLease()
      if (args.abortSignal.aborted || timers.isDisposed) return

      lease = timers.after(delayMs, () => {
        if (args.abortSignal.aborted || timers.isDisposed) return

        attempt += 1
        idleNoticeActive = true
        this.log.warn('model stream idle while waiting for provider chunks', {
          turn: turnState.turn,
          attempt,
          delayMs,
        })
        emitRuntime(ChatRuntimeEvents.reconnecting(attempt))
        schedule()
      }, {
        label: 'stream-idle-reconnect',
        signal: args.abortSignal,
        unref: true,
      })
    }

    schedule()

    return {
      dispose: () => timers.dispose(),
      markChunkReceived: () => {
        const shouldClearNotice = idleNoticeActive
        idleNoticeActive = false
        schedule()
        if (shouldClearNotice) {
          emitRuntime(ChatRuntimeEvents.phase('executing'))
        }
      },
    }
  }

  private appendTextDelta(
    text: string,
    turnState: StreamConsumerTurnState,
    events: Pick<StreamConsumerEvents, 'emitTextDelta'>,
    appendCurrentText: (text: string) => void
  ): void {
    if (!text) return

    appendCurrentText(text)
    turnState.accumulatedText += text
    turnState.hasVisibleOutput = true
    events.emitTextDelta(text)
  }

  private isToolConcurrencySafe(toolName: string, input: Record<string, unknown>): boolean {
    return this.executionPolicy.resolveConcurrencySafe(toolName, input)
  }
}

export { StreamConsumer }
export type {
  ConsumeAssistantStreamArgs,
  StreamConsumerEvents,
  StreamConsumerToolExecutor,
  StreamConsumerTurnState,
}
export { StreamConsumer as AgentStreamConsumerHelper }
