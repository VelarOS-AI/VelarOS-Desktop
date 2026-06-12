import type { LanguageModel, ModelMessage, TextStreamPart, ToolChoice, ToolSet } from 'ai'

import { AppError } from '@velaros/core/error'
import { logRuntime } from '@velaros/core/logger'
import type {
  AppLocale,
  ChatRuntimeEvent,
  ModelRequestOptions,
  StreamAssistantRawPayload,
} from '@velaros/core/types'
import { ChatRuntimeEvents } from '@velaros/core/types'
import type { EstimateContextUsageOptions } from '@velaros/core/utils/contextUsage'
import {
  ModelRequestService,
  type ModelRequestStreamTextInput,
} from '@velaros/model-runtime'

import type { ToolExecutionPolicyRegistry } from '../tools'

import {
  buildToolPayloadRefsForProviderMessages,
  collectProviderRequestHistoryToolNames,
  type CompiledProviderRequest,
  compileProviderSendRequest,
  type ContextPayloadStore,
  ProviderRequestCompiler,
} from './context'
import {
  type AgentHistoryToolContext,
  type AgentTurnHistoryHelper,
  type AssistantContentPart,
} from './history'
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

const PromptCacheMinStableSystemChars = 2000

interface SystemPromptDelivery {
  system?: string
  leadingMessages: ModelMessage[]
}

function buildSystemPromptDelivery(
  systemPrompt: string,
  stableCutoff: LooseOptional<number>
): SystemPromptDelivery {
  if (!isPositiveNumber(stableCutoff)) return { system: systemPrompt, leadingMessages: [] }

  const cutoff = Math.min(Math.floor(stableCutoff), systemPrompt.length)
  const stablePart = systemPrompt.slice(0, cutoff)
  const dynamicPart = systemPrompt.slice(cutoff)

  if (stablePart.length < PromptCacheMinStableSystemChars) return { system: systemPrompt, leadingMessages: [] }

  const leadingMessages: ModelMessage[] = [
    {
      role: 'system',
      content: stablePart,
      providerOptions: { anthropic: { cacheControl: { type: 'ephemeral' } } },
    },
  ]
  if (!dynamicPart.isEmpty) {
    leadingMessages.push({ role: 'system', content: dynamicPart })
  }

  return { leadingMessages }
}

type StreamTurnProvider = (modelId: string, options?: ModelRequestOptions) => LanguageModel

type StreamTurnToolContext = AgentHistoryToolContext & {
  abortSignal: AbortSignal
  locale?: AppLocale
  sessionId?: string
  contextPayloadStore?: ContextPayloadStore
}

interface StreamTurnToolRegistry<
  TToolContext extends StreamTurnToolContext = StreamTurnToolContext,
> extends ToolExecutionPolicyRegistry {
  toAiTools(
    toolContext: TToolContext,
    allowList?: string[],
    options?: { toolSchemaChars?: Readonly<Record<string, number>> }
  ): ToolSet
  estimateToolSerializedCharsByName?: (
    toolContext: TToolContext,
    allowedTools?: string[]
  ) => Record<string, number>
}

interface StreamTurnEvents extends StreamConsumerEvents {
  emitRuntime(event: ChatRuntimeEvent): void
  emitAssistantRaw(payload: StreamAssistantRawPayload): void
}

export interface ExecuteStreamTurnArgs<
  TToolContext extends StreamTurnToolContext = StreamTurnToolContext,
> {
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
  /** 当前模型上下文窗口；用于最终 provider payload send gate。 */
  contextWindow?: LooseOptional<number>
  /** loop 侧已经带上输出预留、安全余量和校准系数的估算配置。 */
  contextUsageOptions?: EstimateContextUsageOptions
  /** 工具执行上下文。 */
  toolContext: TToolContext
  /** 本轮允许暴露给模型的工具名。 */
  allowTools?: string[]
  /** 本轮 run planner 已经测得的工具 schema 字符数，避免 provider request 阶段重复估算。 */
  toolSchemaChars?: Readonly<Record<string, number>>
  /** 本轮工具选择策略；缺省时由模型自动决定是否调用工具。 */
  toolChoice?: ToolChoice<ToolSet>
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
 * 它负责通过 ModelRequestService 接口发起流式请求、处理连接重试、消费 fullStream、
 * 追加 assistant 消息，并把原始 assistant 内容发到 debug stream。
 */
class StreamTurn<TToolContext extends StreamTurnToolContext = StreamTurnToolContext> {
  /** 逐块消费 fullStream，并把文本/tool call 分发到事件总线和 ToolExecutor。 */
  private readonly streamConsumerHelper: StreamConsumer
  private readonly requestCompiler = new ProviderRequestCompiler()
  private readonly log = logRuntime.tag('StreamTurn')

  constructor(
    /** 用于生成当前可见 AI tools。 */
    private readonly toolRegistry: StreamTurnToolRegistry<TToolContext>,
    /** 网络/供应商瞬断重试策略。 */
    private readonly connectionRetryHelper: AgentConnectionRetryHelper,
    /** assistant/tool 历史拼接工具。 */
    private readonly turnHistoryHelper: AgentTurnHistoryHelper,
    /** 后端统一模型请求层。 */
    private readonly modelRequestService: ModelRequestService = new ModelRequestService()
  ) {
    this.streamConsumerHelper = new StreamConsumer(toolRegistry)
  }

  /** 执行单个 stream turn。 */
  public async executeStreamTurn(
    args: ExecuteStreamTurnArgs<TToolContext>
  ): Promise<StreamTurnResult> {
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
          // TODO[主链路-41]: 本轮真正发起 LLM 流式请求；system/history/tools/model 都在这里交给统一请求层，重试边界由 AgentConnectionRetryHelper 控制。
          args.events.emitRuntime(ChatRuntimeEvents.phase('requesting-model'))
          this.log.info('model request start', {
            turn: args.turn,
            model: args.model,
            historyMessages: args.history.length,
          })
          const systemDelivery = buildSystemPromptDelivery(args.systemPrompt, args.stableCutoff)
          const providerSystem = systemDelivery.system ?? ''
          const providerToolNames = this.resolveProviderToolNames(args.history, args.allowTools)
          const aiTools = this.toolRegistry.toAiTools(args.toolContext, providerToolNames, {
            toolSchemaChars: args.toolSchemaChars,
          })
          const providerAvailableToolNames = Object.keys(aiTools).sort((left, right) =>
            left.localeCompare(right)
          )
          const compiledRequest = await compileProviderSendRequest(
            {
              sessionId: args.toolContext.sessionId?.trim() || 'unknown-session',
              rawHistoryMessages: args.history,
              leadingMessages: systemDelivery.leadingMessages,
              phase: 'stream',
              turn: args.turn,
              payloadStore: args.toolContext.contextPayloadStore,
              toolContext: args.toolContext,
              model: args.model,
              systemPrompt: providerSystem,
              toolSchemaChars: this.resolveToolSchemaChars(
                args.toolContext,
                providerAvailableToolNames,
                aiTools,
                args.toolSchemaChars
              ),
              availableToolNames: providerAvailableToolNames,
              toolChoiceName: this.resolveToolChoiceName(args.toolChoice),
              toolPayloadReferenceBudgetChars: 8_000,
              contextWindow: args.contextWindow ?? args.contextUsageOptions?.contextWindow,
              contextUsageOptions: args.contextUsageOptions,
              buildToolPayloadRefs: (providerMessages) =>
                this.buildToolPayloadRefs(args.toolContext, providerMessages),
            },
            this.requestCompiler
          )
          this.emitContextUsageEstimate(compiledRequest, args)
          this.assertProviderRequestAllowed(compiledRequest, args.turn)
          const stream = this.modelRequestService.openAgentStreamTurn<ToolSet>({
            model: args.provider(args.model, args.modelRequestOptions),
            system: compiledRequest.system,
            messages: compiledRequest.messages,
            tools: aiTools,
            toolChoice: args.toolChoice,
            providerOptions: args.modelRequestOptions
              ?.providerOptions as ModelRequestStreamTextInput<ToolSet>['providerOptions'],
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
          return this.consumeAssistantStream(stream.fullStream, turnState, {
            ...args,
            contextPressure: {
              percent: compiledRequest.estimate.percent,
              usableContextWindow: compiledRequest.estimate.usableContextWindow,
            },
            requestFingerprint: compiledRequest.requestFingerprint,
          })
        },
        {
          phase: 'stream',
          turn: args.turn,
          abortSignal: args.abortSignal,
          hasVisibleOutput: () => turnState.hasVisibleOutput,
          hasToolUse: () => turnState.hasToolUse,
          onRetry: (error, attempt) => {
            args.events.emitRuntime(
              ChatRuntimeEvents.retryingTurn(
                args.turn,
                attempt,
                MaxConnectionRetryAttempts,
                error.message
              )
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
      if (args.abortSignal.aborted) return { hasToolUse: false }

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

  private resolveProviderToolNames(
    history: readonly ModelMessage[],
    allowTools?: string[]
  ): string[] | undefined {
    if (!allowTools) return undefined

    return [
      ...new Set([...allowTools, ...collectProviderRequestHistoryToolNames(history)]),
    ].sort((left, right) => left.localeCompare(right))
  }

  private resolveToolChoiceName(toolChoice?: ToolChoice<ToolSet>): LooseOptional<string> {
    if (!toolChoice || typeof toolChoice !== 'object') return undefined

    const candidate = (toolChoice as { type?: unknown; toolName?: unknown })
    if (candidate.type !== 'tool' || !isString(candidate.toolName)) return undefined

    const trimmed = candidate.toolName.trim()
    return trimmed || undefined
  }

  private resolveToolSchemaChars(
    toolContext: TToolContext,
    allowTools: string[] | undefined,
    tools: ToolSet,
    preparedToolSchemaChars?: Readonly<Record<string, number>>
  ): Record<string, number> {
    const toolNames = allowTools ?? Object.keys(tools)
    if (
      preparedToolSchemaChars &&
      toolNames.every((toolName) =>
        Object.prototype.hasOwnProperty.call(preparedToolSchemaChars, toolName)
      )
    ) return Object.fromEntries(
        toolNames.map((toolName) => [toolName, Math.max(0, preparedToolSchemaChars[toolName] ?? 0)])
      )
    const measured = this.toolRegistry.estimateToolSerializedCharsByName?.(toolContext, toolNames)

    if (measured) return measured

    return Object.fromEntries(
      Object.entries(tools).map(([toolName, tool]) => [
        toolName,
        this.estimateSerializedChars(tool),
      ])
    )
  }

  private async buildToolPayloadRefs(
    toolContext: TToolContext,
    messages: ModelMessage[]
  ): Promise<Record<string, string> | undefined> {
    if (!toolContext.sessionId || !toolContext.contextPayloadStore) return undefined

    const refs = await buildToolPayloadRefsForProviderMessages({
      sessionId: toolContext.sessionId,
      messages,
      store: toolContext.contextPayloadStore,
    })

    return Object.keys(refs).isEmpty ? undefined : refs
  }

  private estimateSerializedChars(value: unknown): number {
    try {
      return JSON.stringify(value)?.length ?? String(value).length
    } catch (error) {
      this.log.warn('estimateSerializedChars JSON.stringify failed, using string length fallback', {
        error,
      })
      return String(value).length
    }
  }

  private assertProviderRequestAllowed(
    compiledRequest: CompiledProviderRequest,
    turn: number
  ): void {
    if (compiledRequest.decision.okToSend) return

    this.log.warn('compiled stream request blocked before provider send', {
      turn,
      percent: compiledRequest.estimate.percent,
      tokenPercent: compiledRequest.estimate.tokenPercent,
      payloadPercent: compiledRequest.estimate.payloadPercent,
      pressureKind: compiledRequest.decision.pressureKind,
      ledgerEntries: compiledRequest.ledger.length,
    })
    throw new AppError(
      'context_length_exceeded',
      compiledRequest.decision.reason,
      undefined,
      {
        source: 'provider-request-compiler',
        turn,
        percent: compiledRequest.estimate.percent,
        pressureKind: compiledRequest.decision.pressureKind,
        requestFingerprint: compiledRequest.requestFingerprint,
      }
    )
  }

  private emitContextUsageEstimate(
    compiledRequest: CompiledProviderRequest,
    args: ExecuteStreamTurnArgs<TToolContext>
  ): void {
    args.events.emitRuntime(
      ChatRuntimeEvents.contextUsageEstimate({
        ...compiledRequest.estimate,
        turn: args.turn,
        model: args.model,
        source: 'provider-request-compiler',
        pressureKind: compiledRequest.decision.pressureKind,
        ledger: compiledRequest.ledger,
        zoneDiagnostics: compiledRequest.decision.zoneDiagnostics,
        reclaimAttempts: compiledRequest.reclaimAttempts ?? 0,
        requestFingerprint: compiledRequest.requestFingerprint,
      })
    )
  }
}

export { buildSystemPromptDelivery, PromptCacheMinStableSystemChars,StreamTurn }
export { StreamTurn as AgentStreamTurnHelper }
export type { StreamTurnEvents, StreamTurnProvider, StreamTurnToolContext, StreamTurnToolRegistry }
