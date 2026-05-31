import type { LanguageModel, ModelMessage, TextStreamPart, ToolSet } from 'ai'
import { streamText } from 'ai'

import { AppError } from '@velaros/core/error'
import { logRuntime } from '@velaros/core/logger'
import type {
  AppLocale,
  ChatRuntimeEvent,
  ModelRequestOptions,
  StreamAssistantRawPayload,
} from '@velaros/core/types'
import { ChatRuntimeEvents } from '@velaros/core/types'

import type { ToolExecutionPolicyRegistry } from '../tools'

import {
  type AgentHistoryToolContext,
  type AgentTurnHistoryHelper,
  type AssistantContentPart,
} from './history'
import { buildModelHistorySanitizeOptions, sanitizeHistoryForProvider } from './history'
import { buildSystemPromptDelivery } from './promptCache'
import {
  type AgentConnectionRetryHelper,
  AiSdkMaxRetries,
  MaxConnectionRetryAttempts,
} from './retry'
import {
  type ConsumeAssistantStreamArgs,
  StreamConsumer,
  type StreamConsumerEvents,
  type StreamConsumerToolExecutor,
  type StreamConsumerTurnState,
} from './stream'

type StreamTurnProvider = (modelId: string, options?: ModelRequestOptions) => LanguageModel

type StreamTurnToolContext = AgentHistoryToolContext & {
  abortSignal: AbortSignal
  locale?: AppLocale
}

interface StreamTurnToolRegistry extends ToolExecutionPolicyRegistry {
  toAiTools(toolContext: StreamTurnToolContext, allowList?: string[]): ToolSet
}

interface StreamTurnEvents extends StreamConsumerEvents {
  emitRuntime(event: ChatRuntimeEvent): void
  emitAssistantRaw(payload: StreamAssistantRawPayload): void
}

export interface ExecuteStreamTurnArgs {
  /** 当前 provider 的 LanguageModel factory。 */
  provider: StreamTurnProvider
  /** 具体模型 id。 */
  model: string
  /** 温度、推理强度等模型请求选项。 */
  modelRequestOptions?: ModelRequestOptions
  /** 本轮 system prompt。 */
  systemPrompt: string
  /**
   * 系统提示词内「稳定层 / 动态层」的字符分界偏移（来自 ContextBuilder）。
   * 提供且稳定层足够大时，会把系统提示词拆块并在稳定块上打 Anthropic 缓存断点；缺省则原样下发。
   */
  stableCutoff?: LooseOptional<number>
  /** 当前消息历史；本 helper 会在成功后追加 assistant 消息。 */
  history: ModelMessage[]
  /** 工具执行上下文。 */
  toolContext: StreamTurnToolContext
  /** 本轮允许暴露给模型的工具名。 */
  allowTools?: string[]
  /** 本轮工具执行器。 */
  executor: StreamConsumerToolExecutor
  /** 向 UI 输出事件。 */
  events: StreamTurnEvents
  /** 取消信号。 */
  abortSignal: AbortSignal
  /** 当前轮次。 */
  turn: number
}

export interface StreamTurnResult {
  /** 本轮 assistant 是否产生过 tool call。 */
  hasToolUse: boolean
  /** 供应方返回的真实输入 token 数（若有）；用于 MMU 用量校准反馈。 */
  inputTokens?: LooseOptional<number>
}

/**
 * 单轮流式模型调用 helper。
 *
 * 它负责调用 AI SDK streamText、处理连接重试、消费 fullStream、
 * 追加 assistant 消息，并把原始 assistant 内容发到 debug stream。
 */
class StreamTurn {
  /** 逐块消费 fullStream，并把文本/tool call 分发到事件总线和 ToolExecutor。 */
  private readonly streamConsumerHelper: StreamConsumer
  private readonly log = logRuntime.tag('StreamTurn')

  constructor(
    /** 用于生成当前可见 AI tools。 */
    private readonly toolRegistry: StreamTurnToolRegistry,
    /** 网络/供应商瞬断重试策略。 */
    private readonly connectionRetryHelper: AgentConnectionRetryHelper,
    /** assistant/tool 历史拼接工具。 */
    private readonly turnHistoryHelper: AgentTurnHistoryHelper
  ) {
    this.streamConsumerHelper = new StreamConsumer(toolRegistry)
  }

  /** 执行单个 stream turn。 */
  public async executeStreamTurn(args: ExecuteStreamTurnArgs): Promise<StreamTurnResult> {
    const turnState = this.createTurnState(args.turn)
    const startedAt = Date.now()
    let didLogTurnEnd = false
    this.log.info('model stream turn start', {
      turn: args.turn,
      model: args.model,
    })

    try {
      // TODO[主链路-40]: 连接重试包住真正的模型请求；只有还没产生可见输出/工具副作用时才允许重试。
      const assistantContent = await this.connectionRetryHelper.runWithConnectionRetry(
        async () => {
          this.resetTurnState(turnState)
          // TODO[主链路-41]: 本轮真正发起 LLM streamText 请求；system/history/tools/model 都在这里交给 AI SDK，重试边界由 AgentConnectionRetryHelper 控制。
          args.events.emitRuntime(ChatRuntimeEvents.phase('requesting-model'))
          this.log.info('model request start', {
            turn: args.turn,
            model: args.model,
            historyMessages: args.history.length,
          })
          const systemDelivery = buildSystemPromptDelivery(args.systemPrompt, args.stableCutoff)
          const stream = streamText<ToolSet>({
            model: args.provider(args.model, args.modelRequestOptions),
            system: systemDelivery.system,
            messages: [
              ...systemDelivery.leadingMessages,
              ...sanitizeHistoryForProvider(
                args.history,
                'stream',
                args.turn,
                buildModelHistorySanitizeOptions(args.toolContext)
              ),
            ],
            tools: this.toolRegistry.toAiTools(args.toolContext, args.allowTools),
            providerOptions: args.modelRequestOptions?.providerOptions as Parameters<
              typeof streamText
            >[0]['providerOptions'],
            abortSignal: args.abortSignal,
            maxRetries: AiSdkMaxRetries,
            includeRawChunks: true,
            onError: ({ error }) => {
              const appError = AppError.from(error)
              this.log.warn('streamText error event', {
                code: appError.code,
              })
            },
          })

          // TODO[主链路-42]: fullStream 消费阶段会把文本增量发给 UI，并在遇到 tool-call 时立即 enqueue 工具执行。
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

      this.log.info('model stream turn end', {
        turn: args.turn,
        status: args.abortSignal.aborted ? 'aborted' : 'completed',
        durationMs: Date.now() - startedAt,
      })
      didLogTurnEnd = true
      // 取消时丢弃尚未完成的 assistantContent；否则会写入孤儿 tool-call 而后续不会再追加 tool-result，破坏 history 的成对结构。
      if (args.abortSignal.aborted) {
        return { hasToolUse: false }
      }

      // TODO[主链路-43]: stream 结束后把 assistant 文本/tool-call 写回 history；如果有工具，外层 loop 会继续追加 tool result。
      this.turnHistoryHelper.appendAssistantMessage(args.history, assistantContent)
      args.events.emitAssistantRaw({
        kind: 'assistant-raw',
        turn: args.turn,
        content: this.turnHistoryHelper.toAssistantRawContent(assistantContent),
      })
      return { hasToolUse: turnState.hasToolUse, inputTokens: toNullable(turnState.inputTokens) }
    } catch (error) {
      if (!didLogTurnEnd) {
        this.log.info('model stream turn end', {
          turn: args.turn,
          status: 'error',
          durationMs: Date.now() - startedAt,
        })
      }
      throw error
    }
  }

  /** 对外暴露给 TurnRunner 的 stream 消费入口。 */
  public async consumeAssistantStream(
    fullStream: AsyncIterable<TextStreamPart<ToolSet>>,
    turnState: StreamConsumerTurnState,
    args: ConsumeAssistantStreamArgs
  ): Promise<AssistantContentPart[]> {
    return this.streamConsumerHelper.consumeAssistantStream(fullStream, turnState, args)
  }

  /** 初始化本轮状态。 */
  private createTurnState(turn: number): StreamConsumerTurnState {
    return {
      turn,
      hasToolUse: false,
      accumulatedText: '',
      hasVisibleOutput: false,
    }
  }

  /** retry 前重置本轮累积状态。 */
  private resetTurnState(turnState: StreamConsumerTurnState): void {
    turnState.hasToolUse = false
    turnState.accumulatedText = ''
    turnState.hasVisibleOutput = false
  }
}

export { StreamTurn }
export { StreamTurn as AgentStreamTurnHelper }
export type { StreamTurnEvents, StreamTurnProvider, StreamTurnToolContext, StreamTurnToolRegistry }
