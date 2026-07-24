import type { LanguageModel, ModelMessage, TextStreamPart, ToolSet } from 'ai'

import { isEmpty, isNotNull, isNull,isPresent, toNullable } from '@velaros/core'
import { AppError } from '@velaros/core/error'
import { logRuntime } from '@velaros/core/logger'
import type {
  AgentEvent,
  ChatRuntimeEvent,
  ModelRequestOptions,
  ReasoningLanguagePreference,
  StreamAssistantGeneratedFilePayload,
  StreamAssistantSourcePayload,
  StreamReasoningPayload,
  StreamToolCallPayload,
  StreamToolMetadataPayload,
  StreamToolProgressPayload,
  StreamToolResultPayload,
} from '@velaros/core/types'
import { ChatRuntimeEvents } from '@velaros/core/types'
import type { EstimateContextUsageOptions } from '@velaros/core/utils/contextUsage'
import {
  applyModelRequestPolicy,
  mergeSessionPromptCacheProviderOptions,
  ModelRequestService,
  type ModelRequestStreamTextInput,
} from '@velaros/model-runtime'

import {
  buildKernelContextEpoch,
  buildKernelPrefixShape,
  completeProviderTurnSnapshot,
  type KernelContextEpochGuardLike,
  KernelPrefixShapeTracker,
  ProviderTurnEventReducer,
  type ProviderTurnSnapshot,
  type ProviderTurnUsage,
  recordKernelContextEpochDiagnostic,
  recordKernelPrefixShapeDiagnostic,
  type ToolSpanOpener,
} from '../kernel'
import {
  ToolExecutionPolicy,
  type ToolExecutionPolicyContext,
  type ToolExecutionPolicyRegistry,
} from '../tools'
import { ToolExecutor, type ToolExecutorEvents } from '../tools'

import { readGeneratedFilePayload, readSourcePayload } from './stream/generated-artifacts'
import { createProviderTurnToolCallIdAllocator } from './stream/tool-call-id'
import {
  compileProviderSendRequest,
  type ContextAttentionSessionRegistry,
  type ContextPayloadStore,
  ProviderRequestCompiler,
} from './context'
import {
  type AgentHistoryToolContext,
  type AgentTurnHistoryHelper,
  type AssistantContentPart,
  createInternalFollowUpMessage,
} from './history'
import { ProviderTurnRequestHelper } from './ProviderTurnRequestHelper'
import { AgentConnectionRetryHelper, AiSdkMaxRetries, MaxConnectionRetryAttempts } from './retry'
import {
  AgentStreamDiagnosticHelper,
  applyProviderToolInputStreamPart,
  buildEmptyAssistantStreamError,
  buildToolInputReadyMetadata,
  parseRecoverableProviderToolInputDraft,
  type ProviderToolInputDraft,
  readNextStreamPartWithIdleTimeout,
  returnStreamIteratorQuietly,
  shouldRecoverEmptyStreamAsContextPressure,
  type StreamDiagnostics,
  summarizeProviderToolInputDraft,
  takeProviderToolInputDraftForFinalCall,
} from './stream'

type QueryTurnProvider = (modelId: string, options?: ModelRequestOptions) => LanguageModel

type QueryTurnToolContext = ToolExecutionPolicyContext &
  AgentHistoryToolContext & {
    abortSignal: AbortSignal
    sessionId?: string
    contextPayloadStore?: ContextPayloadStore
  }

interface QueryTurnToolRegistry<
  TToolContext extends QueryTurnToolContext = QueryTurnToolContext,
> extends ToolExecutionPolicyRegistry {
  toAiTools(
    toolContext: TToolContext,
    allowList: string[],
    options?: {
      toolSchemaChars?: Readonly<Record<string, number>>
      historyToolNames?: readonly string[]
    }
  ): ToolSet
  estimateToolSerializedCharsByName?: (
    toolContext: TToolContext,
    allowedTools?: string[]
  ) => Record<string, number>
  estimateToolSchemaHashesByName?: (
    toolContext: TToolContext,
    allowedTools?: string[]
  ) => Record<string, string>
}

interface QueryTurnEvents {
  emitRuntime(event: ChatRuntimeEvent): void
  emitTextDelta?(text: string): void
  emitGeneratedFile?(payload: StreamAssistantGeneratedFilePayload): void
  emitSource?(payload: StreamAssistantSourcePayload): void
  /**
   * 可选：推理模型的增量内容转发入口。
   * 子智能体默认不向界面投影推理内容，但调试面板可以注册监听器，
   * 否则推理 token 会"只付费、看不见"。
   */
  emitReasoningDelta?(payload: StreamReasoningPayload): void
  emitToolStart?(payload: StreamToolCallPayload): void
  emitToolProgress?(payload: StreamToolProgressPayload): void
  emitToolMetadata?(payload: StreamToolMetadataPayload): void
  emitToolDone?(payload: StreamToolResultPayload): void
  emitNotice?(event: Extract<AgentEvent, { type: 'notice' }>): void
}

export interface ExecuteQueryTurnArgs<
  TToolContext extends QueryTurnToolContext = QueryTurnToolContext,
> {
  provider: QueryTurnProvider
  model: string
  turn?: number
  modelRequestOptions?: ModelRequestOptions
  systemPrompt: string
  history: ModelMessage[]
  reasoningLanguage?: ReasoningLanguagePreference
  contextWindow?: LooseOptional<number>
  contextUsageOptions?: EstimateContextUsageOptions
  toolSchemaChars?: Readonly<Record<string, number>>
  toolContext: TToolContext
  allowedTools: string[]
  events?: QueryTurnEvents
  streamTextDeltas?: boolean
  /** 测试/运行时覆盖：模型流多久没有新 chunk 就判定 provider 半开停滞。 */
  idleStallTimeoutMs?: LooseOptional<number>
  contextEpochScope?: LooseOptional<string>
  contextEpochGuard?: LooseOptional<KernelContextEpochGuardLike>
  onProviderTurnSnapshot?: LooseOptional<(snapshot: ProviderTurnSnapshot) => void>
  /**
   * 可选观测 tool span 开启器（#37 阶段 C 片 2）。子 Agent 的 QueryLoop 每轮把 turn scope 作开启器注入，
   * 令本轮内 ToolExecutor 产 tool span（挂在子 Agent 自己的 turn span 下）；缺省 no-op（零观测零付费）。
   */
  toolSpanOpener?: LooseOptional<ToolSpanOpener>
}

export interface QueryTurnResult {
  hasToolUse: boolean
  text: string
  /** 供应方返回的真实输入 token 数（若有）；用于 MMU 用量校准反馈。 */
  inputTokens?: LooseOptional<number>
  /**
   * 供应方回合收敛后的执行观测富化（#37 阶段 C 片 2，对齐 StreamTurnResult）：输出 token / 成本 /
   * 结束原因 / 请求指纹。交由 QueryLoop 挂到子 Agent 本确定 turn 的 model span。缺席用 null。
   */
  outputTokens?: LooseOptional<number>
  costUsd?: LooseOptional<number>
  finishReason?: LooseOptional<string>
  requestFingerprint?: LooseOptional<string>
}

interface QueryInterruptedStreamPartial {
  assistantContent: AssistantContentPart[]
  hasPendingToolCalls: boolean
}

const MaxQueryStreamContinuationRecoveryAttempts = 1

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
class QueryTurn<TToolContext extends QueryTurnToolContext = QueryTurnToolContext> {
  private readonly connectionRetryHelper = new AgentConnectionRetryHelper()
  private readonly executionPolicy: ToolExecutionPolicy
  private readonly streamDiagnosticHelper = new AgentStreamDiagnosticHelper()
  private readonly requestCompiler: ProviderRequestCompiler
  private readonly log = logRuntime.tag('QueryTurn')
  private readonly turnRequestHelper = new ProviderTurnRequestHelper(this.log, 'query')
  private readonly prefixShapeTracker = new KernelPrefixShapeTracker()

  constructor(
    private readonly toolRegistry: QueryTurnToolRegistry<TToolContext>,
    private readonly turnHistoryHelper: AgentTurnHistoryHelper,
    /** 注意力路由会话状态登记处（宿主级单实例，跨回合粘滞/回学/回放共享一份，必传）。 */
    private readonly contextAttentionSessions: ContextAttentionSessionRegistry,
    private readonly modelRequestService: ModelRequestService = new ModelRequestService()
  ) {
    this.executionPolicy = new ToolExecutionPolicy(toolRegistry)
    this.requestCompiler = new ProviderRequestCompiler(this.contextAttentionSessions)
  }

  public async executeQueryTurn(
    args: ExecuteQueryTurnArgs<TToolContext>
  ): Promise<QueryTurnResult> {
    const turnState = {
      hasVisibleOutput: false,
      hasToolUse: false,
    }
    let continuationRecoveries = 0
    let preservedText = ''

    while (true) {
      const interrupted = { partial: null as Nullable<QueryInterruptedStreamPartial> }
      try {
        const result = await this.connectionRetryHelper.runWithConnectionRetry(
          () => {
            turnState.hasVisibleOutput = false
            turnState.hasToolUse = false
            interrupted.partial = null
            return this.executeStreamingQueryTurn(args, turnState, (partial) => {
              interrupted.partial = partial
            })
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
        return preservedText ? { ...result, text: `${preservedText}${result.text}` } : result
      } catch (error) {
        const partial = interrupted.partial
        if (
          !this.shouldRecoverInterruptedStream(
            error,
            args,
            turnState,
            partial,
            continuationRecoveries
          )
        ) {
          throw error
        }

        continuationRecoveries += 1
        const appendedAssistant = this.appendInterruptedStreamRecoveryMessages(
          args.history,
          partial
        )
        preservedText += partial.assistantContent
          .filter((part) => part.type === 'text')
          .map((part) => part.text ?? '')
          .join('')
        args.events?.emitRuntime(
          ChatRuntimeEvents.reconnecting(
            continuationRecoveries,
            MaxQueryStreamContinuationRecoveryAttempts
          )
        )
        this.log.warn(
          'model query stream interrupted after partial output, requesting continuation',
          {
            turn: toNullable(args.turn),
            model: args.model,
            recoveryAttempt: continuationRecoveries,
            assistantContentParts: partial.assistantContent.length,
            appendedAssistant,
            hasPendingToolCalls: partial.hasPendingToolCalls,
            code: AppError.from(error).code,
          }
        )
      }
    }
  }

  private async executeStreamingQueryTurn(
    args: ExecuteQueryTurnArgs<TToolContext>,
    turnState: {
      hasVisibleOutput: boolean
      hasToolUse: boolean
    },
    onInterruptedPartial?: (partial: QueryInterruptedStreamPartial) => void
  ): Promise<QueryTurnResult> {
    const startedAt = Date.now()
    let didLogTurnEnd = false
    let providerTurnReducer: ProviderTurnEventReducer | undefined
    this.log.info('model query turn start', {
      turn: toNullable(args.turn),
      model: args.model,
    })

    try {
      // 注意力路由内置常开，历史里随时可能出现 recall 句柄，recall_context 必须恒定可用。
      const providerToolNamePlan = this.turnRequestHelper.resolveProviderToolNamePlan(
        args.history,
        args.allowedTools ? [...args.allowedTools, 'recall_context'] : args.allowedTools
      )
      const providerToolNames = providerToolNamePlan.providerToolNames ?? []
      const aiTools = this.toolRegistry.toAiTools(args.toolContext, providerToolNames, {
        toolSchemaChars: args.toolSchemaChars,
        historyToolNames: providerToolNamePlan.historyToolNames,
      })
      const providerAvailableToolNames = Object.keys(aiTools).sort((left, right) =>
        left.localeCompare(right)
      )
      const contextMemoryInputs = await this.turnRequestHelper.resolveContextMemoryInputs(
        args.toolContext
      )
      const toolSchemaChars = this.turnRequestHelper.resolveToolSchemaChars(
        this.toolRegistry,
        args.toolContext,
        providerAvailableToolNames,
        aiTools,
        args.toolSchemaChars
      )
      const toolSchemaHashes = this.toolRegistry.estimateToolSchemaHashesByName?.(
        args.toolContext,
        providerAvailableToolNames
      )
      const compiledRequest = await compileProviderSendRequest(
        {
          sessionId: args.toolContext.sessionId?.trim() || 'unknown-session',
          rawHistoryMessages: args.history,
          phase: 'query',
          turn: null,
          payloadStore: args.toolContext.contextPayloadStore,
          toolContext: args.toolContext,
          reasoningLanguage: args.reasoningLanguage,
          model: args.model,
          systemPrompt: args.systemPrompt,
          toolSchemaChars,
          availableToolNames: providerAvailableToolNames,
          toolPayloadReferenceBudgetChars: 8_000,
          activeTask: contextMemoryInputs.activeTask,
          pinnedEvidence: contextMemoryInputs.pinnedEvidence,
          contextWindow: args.contextWindow ?? args.contextUsageOptions?.contextWindow,
          contextUsageOptions: args.contextUsageOptions,
          buildToolPayloadRefs: (providerMessages) =>
            this.turnRequestHelper.buildToolPayloadRefs(
              args.toolContext,
              providerMessages,
              (toolName) => this.executionPolicy.isToolOutputInline(toolName)
            ),
        },
        this.requestCompiler
      )
      this.turnRequestHelper.emitContextUsageEstimate(compiledRequest, {
        events: args.events,
        turn: args.turn,
        model: args.model,
      })
      this.turnRequestHelper.assertProviderRequestAllowed(compiledRequest, args.turn)
      providerTurnReducer = this.createProviderTurnReducer(args)
      providerTurnReducer.apply({ type: 'turn-started' })
      providerTurnReducer.apply({
        type: 'request',
        availableToolNames: providerAvailableToolNames,
        toolChoiceName: null,
        requestFingerprint: compiledRequest.requestFingerprint as unknown as Record<
          string,
          unknown
        >,
        toolSchemaChars,
        toolSchemaHashes,
        contextUsage: {
          estimatedTokens: compiledRequest.estimate.estimatedTokens,
          tokenPercent: compiledRequest.estimate.tokenPercent,
          usableContextWindow: compiledRequest.estimate.usableContextWindow,
        },
      })
      const prefixShapeRecord = this.prefixShapeTracker.record({
        sessionId: args.toolContext.sessionId,
        phase: 'query',
        model: args.model,
        current: buildKernelPrefixShape({
          systemPrompt: compiledRequest.system,
          availableToolNames: providerAvailableToolNames,
          toolSchemaChars,
          toolSchemaHashes,
          historyRewriteFingerprint: compiledRequest.historyRewriteFingerprint,
        }),
      })
      recordKernelPrefixShapeDiagnostic(providerTurnReducer, prefixShapeRecord)
      const contextEpoch = buildKernelContextEpoch({
        sessionId: args.toolContext.sessionId?.trim() || 'unknown-session',
        scope: args.contextEpochScope,
        phase: 'query',
        turn: toNullable(args.turn),
        model: args.model,
        messageCount: compiledRequest.messages.length,
        availableToolNames: providerAvailableToolNames,
        requestFingerprint: compiledRequest.requestFingerprint,
        contextUsage: {
          estimatedTokens: compiledRequest.estimate.estimatedTokens,
          tokenPercent: compiledRequest.estimate.tokenPercent,
          usableContextWindow: compiledRequest.estimate.usableContextWindow,
        },
      })
      const contextEpochClaim = args.contextEpochGuard?.claim(contextEpoch)
      recordKernelContextEpochDiagnostic(providerTurnReducer, contextEpoch, {
        claim: contextEpochClaim,
        current: contextEpochClaim ? true : undefined,
      })
      if (contextEpochClaim) args.contextEpochGuard?.assertCurrent(contextEpochClaim)
      const activeProviderTurnReducer = providerTurnReducer
      const allocateToolCallId = createProviderTurnToolCallIdAllocator()
      const stream = this.modelRequestService.openAgentQueryTurn<ToolSet>(
        applyModelRequestPolicy(
          {
            model: args.provider(args.model, {
              ...(args.modelRequestOptions ?? {}),
              runtimeContext: {
                ...(args.modelRequestOptions?.runtimeContext ?? {}),
                sessionId: args.toolContext.sessionId,
              },
            }),
            system: compiledRequest.system,
            messages: compiledRequest.messages,
            tools: aiTools,
            providerOptions: mergeSessionPromptCacheProviderOptions(
              args.modelRequestOptions,
              args.toolContext.sessionId
            ) as ModelRequestStreamTextInput<ToolSet>['providerOptions'],
            abortSignal: args.toolContext.abortSignal,
            maxRetries: AiSdkMaxRetries,
            includeRawChunks: true,
            onError: ({ error }) => {
              const appError = AppError.from(error)
              this.log.warn('streamText error event', {
                code: appError.code,
              })
            },
          },
          args.modelRequestOptions
        )
      )

      const executor = new ToolExecutor(
        args.toolContext,
        this.createToolExecutorEvents(args),
        this.executionPolicy,
        {
          providerTurnReducer,
          onProviderTurnSnapshot: args.onProviderTurnSnapshot,
          // 观测：子 Agent 本轮 tool span 开启器（QueryLoop 注入的 turn scope）；缺省 no-op。
          toolSpanOpener: args.toolSpanOpener,
        }
      )
      const assistantContent: AssistantContentPart[] = []
      let currentText = ''
      let accumulatedText = ''
      let pendingRawTextFallback = ''
      let hasTextOutput = false
      const diagnostics = this.streamDiagnosticHelper.createStreamDiagnostics()
      const pendingToolInputDrafts = new Map<string, ProviderToolInputDraft>()
      const appendQueryText = (text: string): void => {
        if (!text) return

        currentText += text
        accumulatedText += text
        turnState.hasVisibleOutput = true
        activeProviderTurnReducer.apply({ type: 'assistant-text-delta', text })
        if (args.streamTextDeltas) {
          args.events?.emitTextDelta?.(text)
        }
      }
      const flushPendingRawTextFallback = (): void => {
        if (hasTextOutput || !pendingRawTextFallback) return

        hasTextOutput = true
        appendQueryText(pendingRawTextFallback)
        pendingRawTextFallback = ''
      }
      const recoverStreamedToolInputDrafts = (): void => {
        if (pendingToolInputDrafts.size === 0) return

        for (const draft of [...pendingToolInputDrafts.values()]) {
          const input = parseRecoverableProviderToolInputDraft(draft, {
            model: args.model,
            turn: args.turn,
          })
          if (!input) continue

          flushPendingRawTextFallback()
          if (currentText) {
            assistantContent.push({ type: 'text', text: currentText })
            currentText = ''
          }

          pendingToolInputDrafts.delete(draft.id)
          turnState.hasVisibleOutput = true
          turnState.hasToolUse = true
          assistantContent.push({
            type: 'tool-call',
            toolCallId: draft.id,
            toolName: draft.toolName,
            input,
          })
          activeProviderTurnReducer.apply({
            type: 'tool-started',
            toolCallId: draft.id,
            toolName: draft.toolName,
            args: input,
          })
          args.events?.emitToolStart?.({
            toolCallId: draft.id,
            toolName: draft.toolName,
            args: input,
            categoryId: this.executionPolicy.getToolCategoryId(draft.toolName) || undefined,
          })
          args.events?.emitToolMetadata?.({
            toolCallId: draft.id,
            metadata: buildToolInputReadyMetadata(draft.inputText),
            timestamp: Date.now(),
          })
          executor.enqueue(
            draft.id,
            draft.toolName,
            input,
            this.executionPolicy.resolveConcurrencySafe(draft.toolName, input)
          )
        }
      }

      const streamIterator = stream.fullStream[Symbol.asyncIterator]()
      let shouldReturnStreamIterator = false
      try {
        while (true) {
          const next = await this.readNextStreamPart(
            streamIterator,
            args,
            compiledRequest.requestFingerprint
          )
          if (next.done) {
            shouldReturnStreamIterator =
              args.toolContext.abortSignal.aborted && shouldReturnStreamIterator
            break
          }

          shouldReturnStreamIterator = true
          const chunk = next.value
          if (args.toolContext.abortSignal.aborted) {
            break
          }

          if (contextEpochClaim) args.contextEpochGuard?.assertCurrent(contextEpochClaim)
          const part = chunk
          this.streamDiagnosticHelper.recordStreamPartDiagnostics(diagnostics, part)

          if (part.type === 'text-delta') {
            hasTextOutput = !!part.text || hasTextOutput
            appendQueryText(part.text)
            continue
          }

          if (part.type === 'reasoning-delta') {
            // thinking model 的推理 delta：按 listener 是否注册决定是否投影到 UI/调试面板，
            // 但要无条件累积进 assistantContent，否则 history 里只有最终答案、
            // 失败重放/审计时无法复盘"模型当时是怎么想的"。
            assistantContent.push({ type: 'reasoning', text: part.text })
            providerTurnReducer.apply({
              type: 'assistant-reasoning-delta',
              text: part.text,
            })
            args.events?.emitReasoningDelta?.({
              id: part.id,
              text: part.text,
            })
            continue
          }

          const generatedFile = readGeneratedFilePayload(part)
          if (generatedFile) {
            turnState.hasVisibleOutput = true
            args.events?.emitGeneratedFile?.(generatedFile)
            continue
          }

          const source = readSourcePayload(part)
          if (source) {
            args.events?.emitSource?.(source)
            continue
          }

          if (part.type === 'raw') {
            const reasoningText = this.streamDiagnosticHelper.extractReasoningDeltaFromRawChunk(
              part.rawValue
            )
            if (reasoningText) {
              diagnostics.rawReasoningChars += reasoningText.length
              assistantContent.push({ type: 'reasoning', text: reasoningText })
              providerTurnReducer.apply({
                type: 'assistant-reasoning-delta',
                text: reasoningText,
              })
              args.events?.emitReasoningDelta?.({
                id: 'query-raw-reasoning',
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

          if (
            applyProviderToolInputStreamPart(part, pendingToolInputDrafts, {
              model: args.model,
              turn: args.turn,
              markVisibleOutput: () => {
                turnState.hasVisibleOutput = true
              },
              resolveToolName: (toolName) =>
                this.executionPolicy.resolveCanonicalToolName(toolName),
            })
          ) {
            continue
          }

          if (part.type !== 'tool-call') {
            continue
          }

          flushPendingRawTextFallback()

          if (currentText) {
            assistantContent.push({ type: 'text', text: currentText })
            currentText = ''
          }

          const input = (part.input ?? {}) as Record<string, unknown>
          const toolName = this.executionPolicy.resolveCanonicalToolName(part.toolName)
          const toolCallId = allocateToolCallId(part.toolCallId)
          const streamedInput = takeProviderToolInputDraftForFinalCall(pendingToolInputDrafts, {
            toolCallId: part.toolCallId,
            toolName,
            model: args.model,
            turn: args.turn,
          })
          turnState.hasVisibleOutput = true
          turnState.hasToolUse = true
          assistantContent.push({
            type: 'tool-call',
            toolCallId,
            toolName,
            input,
          })
          providerTurnReducer.apply({
            type: 'tool-started',
            toolCallId,
            toolName,
            args: input,
          })
          args.events?.emitToolStart?.({
            toolCallId,
            toolName,
            args: input,
            categoryId: this.executionPolicy.getToolCategoryId(toolName) || undefined,
          })
          if (streamedInput) {
            args.events?.emitToolMetadata?.({
              toolCallId,
              metadata: buildToolInputReadyMetadata(streamedInput.inputText),
              timestamp: Date.now(),
            })
          }
          executor.enqueue(
            toolCallId,
            toolName,
            input,
            this.executionPolicy.resolveConcurrencySafe(toolName, input)
          )
        }
      } catch (error) {
        flushPendingRawTextFallback()
        if (currentText) {
          assistantContent.push({ type: 'text', text: currentText })
          currentText = ''
        }
        const hasPendingToolCalls = pendingToolInputDrafts.size > 0
        if (!isEmpty(assistantContent) || hasPendingToolCalls) {
          onInterruptedPartial?.({
            assistantContent: assistantContent.map((part) => ({ ...part })),
            hasPendingToolCalls,
          })
        }
        throw error
      } finally {
        if (shouldReturnStreamIterator) {
          await returnStreamIteratorQuietly(streamIterator, 'query-stream')
        }
      }

      flushPendingRawTextFallback()

      if (currentText) {
        assistantContent.push({ type: 'text', text: currentText })
        currentText = ''
      }

      recoverStreamedToolInputDrafts()

      if (pendingToolInputDrafts.size > 0) {
        throw new AppError(
          'MODEL_STREAM_INTERRUPTED',
          '模型流在工具参数生成完成后、工具调用可执行前结束，已中止本轮请求。',
          undefined,
          {
            source: 'stream-tool-input',
            turn: toNullable(args.turn),
            model: args.model,
            pendingToolInputs: [...pendingToolInputDrafts.values()].map((draft) =>
              summarizeProviderToolInputDraft(draft)
            ),
          }
        )
      }

      // 取消时丢弃尚未完成的 assistantContent，避免在 history 留下没有对应 tool-result 的孤儿 tool-call。
      if (args.toolContext.abortSignal.aborted) {
        this.log.info('model query turn end', {
          turn: toNullable(args.turn),
          status: 'aborted',
          durationMs: Date.now() - startedAt,
        })
        didLogTurnEnd = true
        this.emitProviderTurnSnapshot(args, providerTurnReducer, { requirePendingTools: true })
        return { hasToolUse: false, text: '' }
      }

      if (!turnState.hasVisibleOutput && !turnState.hasToolUse) {
        if (diagnostics.totalChunks > 0) {
          if (
            shouldRecoverEmptyStreamAsContextPressure(diagnostics, {
              percent: compiledRequest.estimate.percent,
              usableContextWindow: compiledRequest.estimate.usableContextWindow,
            })
          ) {
            this.log.warn('query stream empty under high context pressure', {
              turn: toNullable(args.turn),
              model: args.model,
              diagnostics: this.streamDiagnosticHelper.summarizeStreamDiagnostics(diagnostics),
              contextPressure: {
                percent: compiledRequest.estimate.percent,
                usableContextWindow: compiledRequest.estimate.usableContextWindow,
              },
            })
            this.emitUsageTelemetry(diagnostics, args, providerTurnReducer)
            throw buildEmptyAssistantStreamError({
              diagnostics,
              contextPressure: {
                percent: compiledRequest.estimate.percent,
                usableContextWindow: compiledRequest.estimate.usableContextWindow,
              },
              requestFingerprint: compiledRequest.requestFingerprint,
              source: 'query',
              turn: toNullable(args.turn),
            })
          }

          const fallbackText = this.streamDiagnosticHelper.buildNonDisplayableResponseMessage(
            diagnostics,
            'zh-CN'
          )
          this.log.warn('query stream completed without displayable output', {
            turn: toNullable(args.turn),
            model: args.model,
            diagnostics: this.streamDiagnosticHelper.summarizeStreamDiagnostics(diagnostics),
          })
          this.emitUsageTelemetry(diagnostics, args, providerTurnReducer)
          throw buildEmptyAssistantStreamError({
            diagnostics,
            contextPressure: {
              percent: compiledRequest.estimate.percent,
              usableContextWindow: compiledRequest.estimate.usableContextWindow,
            },
            fallbackText,
            requestFingerprint: compiledRequest.requestFingerprint,
            source: 'query',
            turn: toNullable(args.turn),
          })
        }

        throw buildEmptyAssistantStreamError({
          diagnostics,
          contextPressure: {
            percent: compiledRequest.estimate.percent,
            usableContextWindow: compiledRequest.estimate.usableContextWindow,
          },
          requestFingerprint: compiledRequest.requestFingerprint,
          source: 'query',
          turn: toNullable(args.turn),
        })
      }

      this.log.info('model query turn end', {
        turn: toNullable(args.turn),
        status: 'completed',
        durationMs: Date.now() - startedAt,
      })
      didLogTurnEnd = true

      this.turnHistoryHelper.appendAssistantMessage(args.history, assistantContent)

      if (turnState.hasToolUse) {
        await this.turnHistoryHelper.appendToolResultsToHistory(args.history, executor)
      }

      this.recordAbnormalFinishReasonDiagnostic(diagnostics, providerTurnReducer)
      this.emitUsageTelemetry(diagnostics, args, providerTurnReducer)
      if (!turnState.hasToolUse) {
        this.emitProviderTurnSnapshot(args, providerTurnReducer)
      }

      return {
        hasToolUse: turnState.hasToolUse,
        text: accumulatedText,
        inputTokens: diagnostics.inputTokens,
        // 观测富化（#37 阶段 C 片 2）：与 StreamTurnResult 同款，从 stream diagnostics + 请求指纹取。
        outputTokens: diagnostics.outputTokens,
        costUsd: diagnostics.costUsd,
        finishReason: toNullable(diagnostics.finishReasons[0] ?? diagnostics.rawFinishReasons[0]),
        requestFingerprint: toNullable(compiledRequest.requestFingerprint.id),
      }
    } catch (error) {
      if (!didLogTurnEnd) {
        this.log.info('model query turn end', {
          turn: toNullable(args.turn),
          status: 'error',
          durationMs: Date.now() - startedAt,
        })
      }
      this.emitProviderTurnSnapshot(args, providerTurnReducer, { requirePendingTools: true })
      throw error
    }
  }

  private shouldRecoverInterruptedStream(
    error: unknown,
    args: ExecuteQueryTurnArgs<TToolContext>,
    turnState: { hasVisibleOutput: boolean; hasToolUse: boolean },
    partial: Nullable<QueryInterruptedStreamPartial>,
    recoveryAttempts: number
  ): partial is QueryInterruptedStreamPartial {
    if (!partial || args.toolContext.abortSignal.aborted) return false
    if (recoveryAttempts >= MaxQueryStreamContinuationRecoveryAttempts) return false
    // 已接受的 tool call 可能已经产生副作用且没有完整 tool-result，不能自动重放。
    if (turnState.hasToolUse) return false
    if (isEmpty(partial.assistantContent) && !partial.hasPendingToolCalls) return false
    return this.connectionRetryHelper.isTransientConnectionError(AppError.from(error))
  }

  private appendInterruptedStreamRecoveryMessages(
    history: ModelMessage[],
    partial: QueryInterruptedStreamPartial
  ): boolean {
    const beforeLength = history.length
    this.turnHistoryHelper.appendAssistantMessage(history, partial.assistantContent)
    const appendedAssistant = history.length > beforeLength
    const lines = [
      'The previous sub-agent response stream was interrupted by a transient provider connection failure.',
    ]
    if (appendedAssistant) {
      lines.push(
        'The partial assistant text is preserved above. Continue from it without repeating it.'
      )
    }
    if (partial.hasPendingToolCalls) {
      lines.push(
        'A tool call was incomplete and was not executed. If it is still needed, emit a fresh complete tool call with valid arguments.'
      )
    }
    lines.push('Continue the subtask now and finish the requested answer.')
    history.push(createInternalFollowUpMessage(lines.join('\n')))
    return appendedAssistant
  }

  private emitUsageTelemetry(
    diagnostics: StreamDiagnostics,
    args: ExecuteQueryTurnArgs<TToolContext>,
    providerTurnReducer?: ProviderTurnEventReducer
  ): void {
    const hasProviderUsage =
      isNotNull(diagnostics.inputTokens) ||
      isNotNull(diagnostics.outputTokens) ||
      isNotNull(diagnostics.totalTokens) ||
      isNotNull(diagnostics.reasoningTokens) ||
      isNotNull(toNullable(diagnostics.cacheReadInputTokens)) ||
      isNotNull(toNullable(diagnostics.cacheWriteInputTokens)) ||
      isNotNull(diagnostics.costUsd)

    if (!hasProviderUsage) return

    const usage: ProviderTurnUsage = {}
    if (isPresent(diagnostics.inputTokens)) {
      usage.inputTokens = diagnostics.inputTokens
    }
    if (isPresent(diagnostics.outputTokens)) {
      usage.outputTokens = diagnostics.outputTokens
    }
    if (isPresent(diagnostics.totalTokens)) {
      usage.totalTokens = diagnostics.totalTokens
    }
    providerTurnReducer?.apply({
      type: 'usage',
      ...usage,
    })

    args.events?.emitRuntime(
      ChatRuntimeEvents.usageTelemetry({
        turn: null,
        model: args.model,
        inputTokens: diagnostics.inputTokens,
        outputTokens: diagnostics.outputTokens,
        visibleOutputTokens: diagnostics.visibleOutputTokens,
        totalTokens: diagnostics.totalTokens,
        reasoningTokens: diagnostics.reasoningTokens,
        cachedInputTokens: diagnostics.cachedInputTokens,
        cacheReadInputTokens: diagnostics.cacheReadInputTokens,
        cacheWriteInputTokens: diagnostics.cacheWriteInputTokens,
        costUsd: diagnostics.costUsd,
        source: isNull(diagnostics.costUsd) ? 'provider' : 'gateway-cost',
        confidence: 'high',
      })
    )
  }

  private recordAbnormalFinishReasonDiagnostic(
    diagnostics: StreamDiagnostics,
    providerTurnReducer?: ProviderTurnEventReducer
  ): void {
    const diagnostic = this.streamDiagnosticHelper.buildAbnormalFinishReasonDiagnostic(diagnostics)
    if (!diagnostic) return

    providerTurnReducer?.apply({
      type: 'diagnostic',
      ...diagnostic,
    })
  }

  private readNextStreamPart(
    iterator: AsyncIterator<TextStreamPart<ToolSet>>,
    args: ExecuteQueryTurnArgs<TToolContext>,
    requestFingerprint: unknown
  ): Promise<IteratorResult<TextStreamPart<ToolSet>>> {
    return readNextStreamPartWithIdleTimeout(iterator, {
      abortSignal: args.toolContext.abortSignal,
      idleStallTimeoutMs: args.idleStallTimeoutMs,
      model: args.model,
      requestFingerprint,
      source: 'query-idle-stall',
      timerName: 'QueryTurn.idleStall',
      turn: toNullable(args.turn),
    })
  }

  private createToolExecutorEvents(args: ExecuteQueryTurnArgs<TToolContext>): ToolExecutorEvents {
    return {
      emitRuntime: (event) => args.events?.emitRuntime?.(event),
      emitNotice: (event) => args.events?.emitNotice?.(event),
      emitToolStart: (payload) => args.events?.emitToolStart?.(payload),
      emitToolProgress: (payload) => args.events?.emitToolProgress?.(payload),
      emitToolMetadata: (payload) => args.events?.emitToolMetadata?.(payload),
      emitToolDone: (payload) => args.events?.emitToolDone?.(payload),
    }
  }

  private createProviderTurnReducer(
    args: ExecuteQueryTurnArgs<TToolContext>
  ): ProviderTurnEventReducer {
    const sessionId = args.toolContext.sessionId?.trim() || 'unknown-session'
    return new ProviderTurnEventReducer({
      turnId: `${sessionId}:query:${args.turn ?? 'internal'}`,
    })
  }

  private emitProviderTurnSnapshot(
    args: ExecuteQueryTurnArgs<TToolContext>,
    reducer?: ProviderTurnEventReducer,
    options: { requirePendingTools?: boolean } = {}
  ): void {
    if (!reducer || !args.onProviderTurnSnapshot) return
    if (
      options.requirePendingTools &&
      isEmpty(reducer.pendingToolCallIds()) &&
      !reducer.hasDiagnostics()
    )
      return

    try {
      const completion = completeProviderTurnSnapshot(reducer, { interruptPendingTools: true })
      if (!isEmpty(completion.interruptedToolCallIds)) {
        this.log.warn('provider turn snapshot interrupted pending tools', {
          toolCallIds: completion.interruptedToolCallIds,
        })
      }
      args.onProviderTurnSnapshot(completion.snapshot)
    } catch (error) {
      this.log.warn('provider turn snapshot completion failed', {
        error: AppError.getMessage(error),
      })
    }
  }
}

export { QueryTurn }
export { QueryTurn as AgentQueryTurnHelper }
export type { QueryTurnEvents, QueryTurnProvider, QueryTurnToolContext, QueryTurnToolRegistry }
