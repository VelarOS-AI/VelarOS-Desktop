import {
  AgentHistoryHelper,
  type ChatMessageHelper,
  contextEvidenceLedger,
  contextPipelineFactory,
  type ContextPipelineProfileId,
  type ContextPipelineStageId,
  contextRetrievalPlanner,
  resolveSummarizerLanguageModel,
  type SemanticSummaryRequest,
  type SemanticSummaryResult,
  summarizeOlderHistoryWithTitle,
} from '@velaros-ai/agent-runtime'
import {
  isArray,
  isBlank,
  isEmpty,
  isNonBlankString,
  isPresent,
  isString,
  Log,
  toNullable,
  truncate,
} from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import type {
  ChatCompactContextRequest,
  ChatCompactContextResponse,
  ChatContextDebugTraceEntry,
  ChatContextDroppedRange,
  ChatContextOSSourceGraphSnapshot,
  ChatSessionContextView,
  DebugModelMessage,
} from '@velaros-ai/core/types'
import { type EstimateContextUsageOptions } from '@velaros-ai/core/utils/contextUsage'
import type { AgentModelResolver } from '@velaros-ai/model-runtime'
import type { ModelMessage } from 'ai'

import type { ConfigService } from '../config/Service'

import type { ChatCompactionLedgerSink } from './ledger'

type ChatContextViewIdentityFields = Pick<
  ChatSessionContextView,
  'id' | 'parentViewId' | 'sessionId' | 'trigger' | 'createdAt' | 'model'
>

type ChatContextViewSourceFields = Pick<
  ChatSessionContextView,
  | 'sourceGraph'
  | 'sourceMessageCount'
  | 'sourceLastMessageId'
  | 'sourceLastMessageTimestamp'
  | 'coveredMessageCount'
  | 'messages'
>

type ChatContextViewCompactionFields = Pick<
  ChatSessionContextView,
  | 'estimatedBefore'
  | 'estimatedAfter'
  | 'removedMessages'
  | 'passes'
  | 'keptRecentTurns'
  | 'targetPercent'
  | 'usageSource'
  | 'tokenStats'
>

type ChatContextViewGovernanceFields = Pick<
  ChatSessionContextView,
  'pipeline' | 'protectedEvidenceIds' | 'droppedRanges' | 'rollbackMeta'
>

type ChatContextViewArtifactFields = Pick<
  ChatSessionContextView,
  'evidenceLedger' | 'retrievalHandles' | 'debugTrace' | 'generatedTitle'
>

type ContextViewSemanticSummary = string | SemanticSummaryResult
type ContextViewSemanticSummaryStatus =
  'applied' | 'not_attempted' | 'not_configured' | 'empty' | 'rejected' | 'not_smaller' | 'failed'

interface ContextViewSemanticSummaryDiagnostic {
  status: ContextViewSemanticSummaryStatus
  reason: string
  metadata?: Record<string, unknown>
}

interface ContextViewSemanticResolution {
  summary: Nullable<SemanticSummaryResult>
  diagnostic: ContextViewSemanticSummaryDiagnostic
}

interface ContextViewSemanticCompactionOutcome {
  result: Nullable<ContextViewCompactionResult>
  diagnostic: ContextViewSemanticSummaryDiagnostic
  /** 规则摘要（语义摘要的种子/兜底）；语义失败回落本地压缩时用作 CompactionEntry summary。 */
  ruleSummary: Nullable<string>
}

/** 可注入的语义摘要函数（测试或定制 summarizer 时使用）。 */
interface ContextViewSemanticSummarizeFn {
  (input: Omit<SemanticSummaryRequest, 'model'>): Promise<Nullable<ContextViewSemanticSummary>>
}

interface ContextViewCompactionResult {
  compacted: boolean
  history: ModelMessage[]
  estimatedBefore: ChatCompactContextResponse['estimatedBefore']
  estimatedAfter: ChatCompactContextResponse['estimatedBefore']
  removedMessages: number
  passes: number
  keptRecentTurns: number
  targetPercent: number
  semanticSummaryApplied: boolean
  generatedTitle: Nullable<string>
  semanticSummaryDiagnostic: ContextViewSemanticSummaryDiagnostic
  /** 本次压缩的摘要正文（语义 body 优先，回落规则摘要）——阶段 B 写进账本 CompactionEntry。 */
  summaryText: Nullable<string>
}

const completedPipelineStages = [
  'usage-telemetry',
  'task-boundary',
  'intent-snapshot',
  'active-anchor',
  'work-route-evidence',
  'pinned-evidence',
  'sanitizer',
  'intent-relevance-rank',
  'retention-planner',
  'dynamic-discovery',
  'summary-assembler',
  'persist-view',
] as const satisfies readonly ContextPipelineStageId[]

const semanticSummaryTargetChars = 3_200

const droppedRangeReason = '较旧的源消息在保留最近轮次和固定证据后，被摘要或通过动态检索句柄暴露。'

/**
 * Context view **压缩** 链路：估算用量 → 历史 compact → evidence/handle 注入 → 组装 view。
 *
 * ```
 * ChatService.handleCompactContext
 *   → ContextViewCompactionService.compact(request)
 *       → estimateContextUsage → 阈值检查
 *       → compactHistory（语义摘要优先，失败则本地规则）
 *       → evidenceLedger.reconcile + selectCompactionEvidence
 *       → contextRetrievalPlanner.buildHandles + injectRetrievalIndex
 *       → 组装 ChatSessionContextView
 * ```
 */
class ContextViewCompactionService {
  private readonly log = Log.tag('ContextViewCompactionService')
  private readonly historyHelper = new AgentHistoryHelper()

  constructor(
    private readonly messageHelper: ChatMessageHelper,
    private readonly configService: ConfigService,
    private readonly modelResolver: AgentModelResolver,
    private readonly contextSemanticSummarizer?: ContextViewSemanticSummarizeFn,
    /** 影子镜像压缩产物入账本端口；缺省时（如纯聊天组合/测试）不写账本，旧 contextView 路径不变。 */
    private readonly compactionLedgerSink?: ChatCompactionLedgerSink
  ) {}

  /**
   * 构建并返回可持久化的 Context View（手动/自动压缩入口）。
   *
   * ### 跳过压缩的情况（skippedReason）
   * - `empty-history`：无消息
   * - `below-threshold`：manual 且用量 ≤ minPercent
   * - `no-reduction`：compact 后 token 未下降
   */
  public async compact(request: ChatCompactContextRequest): Promise<ChatCompactContextResponse> {
    const chatConfig = this.configService.chatConfig
    const model = request.model?.trim() || chatConfig.model
    const systemPrompt = request.systemPromptAppend ?? chatConfig.systemPromptAppend
    const contextUsageOptions = !isPresent(request.contextWindow)
      ? {}
      : { contextWindow: request.contextWindow }
    const history = this.messageHelper.toModelMessages(request.messages)
    const estimatedBefore = this.historyHelper.estimateContextUsage(
      model,
      systemPrompt,
      history,
      contextUsageOptions
    )
    if (isEmpty(history))
      return {
        compacted: false,
        view: null,
        estimatedBefore,
        skippedReason: 'empty-history',
      }

    // 手动压缩功能已移除:压缩只由内部看门(用量水位/运行结束)驱动,水位判定发生在
    // 调用方,这里不再设 percent 门;triggerPercent 传 0 表示无条件执行本次折叠。
    const compaction = await this.compactHistory({
      sessionId: request.sessionId,
      model,
      systemPrompt,
      history,
      contextUsageOptions,
      triggerPercent: 0,
    })
    if (!compaction.compacted)
      return {
        compacted: false,
        view: null,
        estimatedBefore: compaction.estimatedBefore,
        skippedReason: 'no-reduction',
      }

    return this.assembleCompactedView(request, {
      model,
      systemPrompt,
      contextUsageOptions,
      compaction,
    })
  }

  private async assembleCompactedView(
    request: ChatCompactContextRequest,
    input: {
      model: string
      systemPrompt: string
      contextUsageOptions: EstimateContextUsageOptions
      compaction: ContextViewCompactionResult
    }
  ): Promise<ChatCompactContextResponse> {
    const createdAt = Date.now()
    const profile: ContextPipelineProfileId = 'auto-conservative'
    const reconciledEvidenceLedger = contextEvidenceLedger.reconcileEvidenceFreshness(
      request.evidenceLedger ?? [],
      request.capabilityTruth
    )
    const evidenceLedger = contextEvidenceLedger.selectCompactionEvidence(reconciledEvidenceLedger)
    const retrievalHandles = contextRetrievalPlanner.buildHandles({
      sessionId: request.sessionId,
      messages: request.messages,
    })
    const evidenceHistory = contextEvidenceLedger.injectPinnedEvidenceMessage(
      input.compaction.history,
      evidenceLedger
    )
    const compactedHistory = contextRetrievalPlanner.injectRetrievalIndex(
      evidenceHistory,
      retrievalHandles
    )
    const estimatedAfter = this.historyHelper.estimateContextUsage(
      input.model,
      input.systemPrompt,
      compactedHistory,
      input.contextUsageOptions
    )
    const debugTrace = this.buildDebugTrace({
      request,
      estimatedBefore: input.compaction.estimatedBefore,
      estimatedAfter,
      removedMessages: input.compaction.removedMessages,
      passes: input.compaction.passes,
      keptRecentTurns: input.compaction.keptRecentTurns,
      evidenceCount: evidenceLedger.length,
      retrievalHandleCount: retrievalHandles.length,
      semanticSummaryApplied: input.compaction.semanticSummaryApplied,
      semanticSummaryDiagnostic: input.compaction.semanticSummaryDiagnostic,
    })
    const pipeline = contextPipelineFactory.createRun(profile, {
      completedStages: [...completedPipelineStages],
      notes: this.buildPipelineNotes({
        semanticSummaryApplied: input.compaction.semanticSummaryApplied,
        semanticSummaryDiagnostic: input.compaction.semanticSummaryDiagnostic,
        evidenceCount: evidenceLedger.length,
        retrievalHandleCount: retrievalHandles.length,
      }),
    })
    const viewId = `ctx-view-${createdAt}-${Math.random().toString(36).slice(2, 8)}`
    const parentViewId = toNullable(request.parentViewId)
    const sourceGraph = this.buildSourceGraph({
      request,
      capturedAt: createdAt,
      evidenceCount: evidenceLedger.length,
      retrievalHandleCount: retrievalHandles.length,
    })
    const droppedRanges = this.buildDroppedRanges({
      removedMessages: input.compaction.removedMessages,
      retrievalHandles,
    })
    const protectedEvidenceIds = evidenceLedger
      .filter((record) => record.importance === 'pinned' || record.lifecycle === 'pinned')
      .map((record) => record.id)

    const identityFields = {
      id: viewId,
      parentViewId,
      sessionId: request.sessionId,
      trigger: request.trigger,
      createdAt,
      model: input.model,
    } satisfies ChatContextViewIdentityFields
    const sourceFields = {
      sourceGraph,
      sourceMessageCount: request.sourceMessageCount,
      sourceLastMessageId: toNullable(request.sourceLastMessageId),
      sourceLastMessageTimestamp: toNullable(request.sourceLastMessageTimestamp),
      coveredMessageCount: request.sourceMessageCount,
      messages: this.toDebugModelMessages(compactedHistory),
    } satisfies ChatContextViewSourceFields
    const compactionFields = {
      estimatedBefore: input.compaction.estimatedBefore,
      estimatedAfter,
      removedMessages: input.compaction.removedMessages,
      passes: input.compaction.passes,
      keptRecentTurns: input.compaction.keptRecentTurns,
      targetPercent: input.compaction.targetPercent,
      usageSource: 'local-estimate',
      tokenStats: {
        before: input.compaction.estimatedBefore,
        after: estimatedAfter,
        source: 'local-estimate',
        confidence: 'low',
      },
    } satisfies ChatContextViewCompactionFields
    const governanceFields = {
      pipeline,
      protectedEvidenceIds,
      droppedRanges,
      rollbackMeta: {
        parentViewId,
        sourceMessageCount: request.sourceMessageCount,
        sourceLastMessageId: toNullable(request.sourceLastMessageId),
        sourceLastMessageTimestamp: toNullable(request.sourceLastMessageTimestamp),
        canRollback: isPresent(parentViewId),
        invalidationReasons: [],
      },
    } satisfies ChatContextViewGovernanceFields
    const artifactFields = {
      evidenceLedger,
      retrievalHandles,
      debugTrace,
      generatedTitle: input.compaction.generatedTitle,
    } satisfies ChatContextViewArtifactFields

    // 阶段 B 影子双写：压缩产物同步写成账本 CompactionEntry（旧 contextView 路径不变，双轨）。
    this.recordCompactionEntry(request, input.compaction)

    return {
      compacted: true,
      view: {
        ...identityFields,
        ...sourceFields,
        ...compactionFields,
        ...governanceFields,
        ...artifactFields,
      } satisfies ChatSessionContextView,
      estimatedBefore: input.compaction.estimatedBefore,
    }
  }

  /**
   * 把压缩产物投影给影子镜像端口写成 CompactionEntry。
   *
   * `replacedSourceMessageIds` 取被折叠的 older 源消息前缀（`removedMessages` 个），与
   * {@link buildDroppedRanges} 用 `removedMessages` 作源消息索引边界同一约定；镜像层再解析成账本 entry id。
   * 端口缺省或调用抛错都不影响压缩响应（观察者不得影响生产路径）。
   */
  private recordCompactionEntry(
    request: ChatCompactContextRequest,
    compaction: ContextViewCompactionResult
  ): void {
    if (!this.compactionLedgerSink) return
    const summary = compaction.summaryText ?? compaction.generatedTitle ?? ''
    const replacedSourceMessageIds = request.messages
      .slice(0, Math.max(0, compaction.removedMessages))
      .map((message) => message.messageId)
      .filter(isNonBlankString)
    try {
      this.compactionLedgerSink.recordCompaction({
        sessionId: request.sessionId,
        summary,
        replacedSourceMessageIds,
      })
    } catch (error) {
      this.log.warn('compaction ledger sink failed', { error, sessionId: request.sessionId })
    }
  }

  /** 压缩历史：优先语义摘要，失败则本地 compactHistory。 */
  private async compactHistory(input: {
    sessionId: string
    model: string
    systemPrompt: string
    history: ModelMessage[]
    contextUsageOptions: EstimateContextUsageOptions
    triggerPercent: number
  }): Promise<ContextViewCompactionResult> {
    const semantic = await this.trySemanticCompact(input)
    if (semantic.result?.compacted) return semantic.result

    const local = this.historyHelper.compactHistory(
      input.model,
      input.systemPrompt,
      input.history,
      input.contextUsageOptions,
      {
        triggerPercent: input.triggerPercent,
      }
    )

    return {
      ...local,
      semanticSummaryApplied: false,
      generatedTitle: null,
      semanticSummaryDiagnostic: semantic.diagnostic,
      // 语义失败回落本地压缩：规则摘要是同批被折叠 older 轮次的忠实摘要，作 CompactionEntry summary。
      summaryText: semantic.ruleSummary,
    }
  }

  /**
   * 尝试用 summarizer 模型摘要 olderMessages，仅当 estimatedAfter 严格小于 plan 前 token 时采纳。
   */
  private async trySemanticCompact(input: {
    sessionId: string
    model: string
    systemPrompt: string
    history: ModelMessage[]
    contextUsageOptions: EstimateContextUsageOptions
    triggerPercent: number
  }): Promise<ContextViewSemanticCompactionOutcome> {
    const estimatedBefore = this.historyHelper.estimateContextUsage(
      input.model,
      input.systemPrompt,
      input.history,
      input.contextUsageOptions
    )
    if (estimatedBefore.percent < input.triggerPercent)
      return {
        result: null,
        ruleSummary: null,
        diagnostic: {
          status: 'not_attempted',
          reason: '当前上下文用量低于语义摘要触发阈值。',
        },
      }

    const plan = this.historyHelper.resolveSemanticCompactionPlan(
      input.model,
      input.systemPrompt,
      input.history,
      input.contextUsageOptions,
      input.triggerPercent
    )
    if (!plan)
      return {
        result: null,
        ruleSummary: null,
        diagnostic: {
          status: 'not_attempted',
          reason: '未生成可语义摘要的旧历史分区。',
        },
      }

    const semanticResolution = await this.resolveSemanticSummary({
      sessionId: input.sessionId,
      olderMessages: plan.olderMessages,
      ruleSummary: plan.ruleSummary,
    })
    const semanticSummary = semanticResolution.summary
    const summaryBody = semanticSummary?.summary
    if (!isPresent(summaryBody) || isBlank(summaryBody))
      return {
        result: null,
        ruleSummary: plan.ruleSummary,
        diagnostic: semanticResolution.diagnostic,
      }
    const semanticValidation = this.historyHelper.validateSemanticSummary(
      plan.ruleSummary,
      summaryBody
    )
    if (!semanticValidation.valid) {
      this.log.warn('context view semantic summary rejected; fallback to local compaction', {
        missingAnchors: semanticValidation.missingAnchors,
        anchorCount: semanticValidation.anchors.length,
      })
      return {
        result: null,
        ruleSummary: plan.ruleSummary,
        diagnostic: {
          status: 'rejected',
          reason: '语义摘要缺失规则摘要中的关键锚点，已回落本地压缩。',
          metadata: {
            missingAnchors: semanticValidation.missingAnchors,
            anchorCount: semanticValidation.anchors.length,
          },
        },
      }
    }

    const semanticHistory = this.historyHelper.assembleSemanticHistory(
      this.historyHelper.wrapSemanticSummary(summaryBody),
      plan.recentMessages,
      plan.preservedMessages
    )
    const estimatedAfter = this.historyHelper.estimateContextUsage(
      input.model,
      input.systemPrompt,
      semanticHistory,
      input.contextUsageOptions
    )
    if (estimatedAfter.estimatedTokens >= plan.estimatedBefore.estimatedTokens)
      return {
        result: null,
        ruleSummary: plan.ruleSummary,
        diagnostic: {
          status: 'not_smaller',
          reason: '语义摘要后的估算 token 不小于本地计划前用量，已回落本地压缩。',
          metadata: {
            semanticEstimatedTokens: estimatedAfter.estimatedTokens,
            planEstimatedTokens: plan.estimatedBefore.estimatedTokens,
          },
        },
      }

    return {
      result: {
        compacted: true,
        history: semanticHistory,
        estimatedBefore: plan.estimatedBefore,
        estimatedAfter,
        removedMessages: plan.olderMessages.length,
        passes: 1,
        keptRecentTurns: plan.keptRecentTurns,
        targetPercent: estimatedAfter.percent,
        semanticSummaryApplied: true,
        generatedTitle: toNullable(semanticSummary?.title),
        semanticSummaryDiagnostic: {
          status: 'applied',
          reason: '语义摘要已通过锚点校验并产生更小上下文视图。',
        },
        summaryText: summaryBody,
      },
      ruleSummary: plan.ruleSummary,
      diagnostic: {
        status: 'applied',
        reason: '语义摘要已通过锚点校验并产生更小上下文视图。',
      },
    }
  }

  /** 解析语义摘要：可注入 summarizer，否则走 OpenRouter/contextSummarizer 配置。 */
  private async resolveSemanticSummary(input: {
    sessionId: string
    olderMessages: ModelMessage[]
    ruleSummary: Nullable<string>
  }): Promise<ContextViewSemanticResolution> {
    if (this.contextSemanticSummarizer) {
      try {
        const summary = this.normalizeSemanticSummary(
          await this.contextSemanticSummarizer({
            olderMessages: input.olderMessages,
            ruleSummary: input.ruleSummary,
            targetChars: semanticSummaryTargetChars,
          })
        )
        return this.semanticSummaryResolution(summary, {
          status: 'empty',
          reason: '语义摘要函数返回空摘要，已回落本地压缩。',
        })
      } catch (error) {
        const message = AppError.getMessage(error)
        this.log.warn('context view semantic summary failed; fallback to local compaction', {
          error: message,
        })
        return {
          summary: null,
          diagnostic: {
            status: 'failed',
            reason: `语义摘要失败：${message}`,
          },
        }
      }
    }

    const chatConfig = this.configService.chatConfig
    const systemConfig = this.configService.systemConfig
    if (
      !isArray(systemConfig.providerRuntimeConfigs) ||
      !systemConfig.openRouter ||
      !systemConfig.contextSummarizer
    )
      return {
        summary: null,
        diagnostic: {
          status: 'not_configured',
          reason: '未配置 contextSummarizer 或 provider runtime，已使用本地压缩。',
        },
      }

    try {
      const runtime = await this.modelResolver.resolve(
        {
          ...chatConfig,
          thinkingDepth: systemConfig.thinkingDepth,
        },
        systemConfig
      )
      const model = await resolveSummarizerLanguageModel({
        mainModel: () =>
          runtime.provider(runtime.model, {
            ...(runtime.modelRequestOptions ?? {}),
            runtimeContext: {
              ...(runtime.modelRequestOptions?.runtimeContext ?? {}),
              sessionId: input.sessionId,
            },
          }),
        resolveCandidate: async () => {
          const target = systemConfig.contextSummarizer
          if (target.provider === 'chat-config') return undefined
          const providerRuntime = systemConfig.providerRuntimeConfigs.find(
            (entry) => entry.provider === target.provider
          )
          if (!providerRuntime?.enabled) return undefined
          const resolved = await this.modelResolver.resolve(
            {
              ...chatConfig,
              provider: target.provider,
              model: target.model || providerRuntime.defaultModel,
              apiKey: providerRuntime.apiKey,
              baseURL: providerRuntime.baseURL,
              thinkingDepth: systemConfig.thinkingDepth,
            },
            systemConfig
          )
          return {
            provider: resolved.provider,
            model: resolved.model,
            modelRequestOptions: {
              ...(resolved.modelRequestOptions ?? {}),
              runtimeContext: {
                ...(resolved.modelRequestOptions?.runtimeContext ?? {}),
                sessionId: input.sessionId,
              },
            },
            resolutionSource: resolved.resolutionSource,
          }
        },
      })

      const summary = await summarizeOlderHistoryWithTitle({
        model,
        olderMessages: input.olderMessages,
        ruleSummary: input.ruleSummary,
        targetChars: semanticSummaryTargetChars,
        modelRequestOptions: runtime.modelRequestOptions,
      })
      return this.semanticSummaryResolution(summary, {
        status: 'empty',
        reason: '语义摘要模型返回空摘要，已回落本地压缩。',
      })
    } catch (error) {
      const message = AppError.getMessage(error)
      this.log.warn('context view semantic summary failed; fallback to local compaction', {
        error: message,
      })
      return {
        summary: null,
        diagnostic: {
          status: 'failed',
          reason: `语义摘要失败：${message}`,
        },
      }
    }
  }

  private semanticSummaryResolution(
    summary: Nullable<SemanticSummaryResult>,
    emptyDiagnostic: ContextViewSemanticSummaryDiagnostic
  ): ContextViewSemanticResolution {
    if (!summary)
      return {
        summary: null,
        diagnostic: emptyDiagnostic,
      }

    return {
      summary,
      diagnostic: {
        status: 'applied',
        reason: '语义摘要函数返回了可用摘要，等待锚点和 token 校验。',
      },
    }
  }

  private normalizeSemanticSummary(
    result: Nullable<ContextViewSemanticSummary>
  ): Nullable<SemanticSummaryResult> {
    if (!isPresent(result)) return null

    if (isString(result)) {
      const summary = result.trim()
      return isBlank(summary) ? null : { summary, title: null }
    }

    const summary = result.summary.trim()
    if (isBlank(summary)) return null

    const title = isString(result.title) ? result.title.replace(/\s+/g, ' ').trim() : ''
    return {
      summary,
      title: isBlank(title) ? null : truncate(title, 40),
    }
  }

  private buildPipelineNotes(input: {
    semanticSummaryApplied: boolean
    semanticSummaryDiagnostic: ContextViewSemanticSummaryDiagnostic
    evidenceCount: number
    retrievalHandleCount: number
  }): string[] {
    return [
      '上下文系统会构建派生模型视图；可见聊天记录仍是源数据。',
      '优先保留最近轮次，较旧轮次可能会被主动摘要或丢弃。',
      input.semanticSummaryApplied
        ? '本次压缩使用模型辅助语义摘要保留旧轮次关键事实。'
        : `本次压缩使用本地规则摘要；${input.semanticSummaryDiagnostic.reason}`,
      '当前运行需要的固定证据和活动锚点必须保持在内联上下文里。',
      `已为压缩上下文保留 ${input.evidenceCount} 条证据记录。`,
      `已开放 ${input.retrievalHandleCount} 个检索句柄，用于按需发现上下文。`,
    ]
  }

  private buildDebugTrace(input: {
    request: ChatCompactContextRequest
    estimatedBefore: ChatCompactContextResponse['estimatedBefore']
    estimatedAfter: ChatCompactContextResponse['estimatedBefore']
    removedMessages: number
    passes: number
    keptRecentTurns: number
    evidenceCount: number
    retrievalHandleCount: number
    semanticSummaryApplied: boolean
    semanticSummaryDiagnostic: ContextViewSemanticSummaryDiagnostic
  }): ChatContextDebugTraceEntry[] {
    const requestedTurns = input.request.messages.length
    const sourceMessageCount = input.request.sourceMessageCount
    const compactedMessages = Math.max(0, input.removedMessages)
    const recentTurnScore =
      sourceMessageCount > 0 ? Math.min(1, input.keptRecentTurns / sourceMessageCount) : null

    return [
      {
        stage: 'usage-telemetry',
        action: 'estimate',
        target: input.request.sessionId,
        reason: '上下文压缩使用当前模型窗口，并采用本次会话快照中最可靠的用量估算。',
        score: input.estimatedBefore.percent,
        metadata: {
          beforePercent: input.estimatedBefore.percent,
          afterPercent: input.estimatedAfter.percent,
          beforeTokens: input.estimatedBefore.estimatedTokens,
          afterTokens: input.estimatedAfter.estimatedTokens,
        },
      },
      {
        stage: 'retention-planner',
        action: 'summarize',
        target: `${compactedMessages} 条消息`,
        reason: '旧轮次在保留近期任务边界和当前运行证据后被摘要或丢弃。',
        score: recentTurnScore,
        metadata: {
          requestedTurns,
          sourceMessageCount,
          keptRecentTurns: input.keptRecentTurns,
          removedMessages: input.removedMessages,
          passes: input.passes,
        },
      },
      {
        stage: 'summary-assembler',
        action: input.semanticSummaryApplied ? 'summarize' : 'skip',
        target: input.semanticSummaryDiagnostic.status,
        reason: input.semanticSummaryDiagnostic.reason,
        score: input.semanticSummaryApplied ? 1 : 0,
        metadata: {
          semanticSummaryApplied: input.semanticSummaryApplied,
          semanticSummaryStatus: input.semanticSummaryDiagnostic.status,
          ...input.semanticSummaryDiagnostic.metadata,
        },
      },
      {
        stage: 'pinned-evidence',
        action: input.evidenceCount > 0 ? 'inline' : 'skip',
        target: `${input.evidenceCount} 条证据记录`,
        reason: '当前运行中的文件读取、编辑、命令结果和校验信号，在避免只剩路径线索时会保持内联。',
        score: input.evidenceCount > 0 ? 1 : 0,
      },
      {
        stage: 'dynamic-discovery',
        action: input.retrievalHandleCount > 0 ? 'handle' : 'skip',
        target: `${input.retrievalHandleCount} 个检索句柄`,
        reason: '压缩后的历史消息和工具载荷会暴露为有界检索句柄，让下一轮只在摘要不足时读取细节。',
        score: input.retrievalHandleCount > 0 ? 0.8 : 0,
      },
      {
        stage: 'persist-view',
        action: 'retain',
        target: input.request.sourceLastMessageId ?? input.request.sessionId,
        reason: '压缩后的会话视图会在模型任务结束后持久化，手动压缩不会打断当前运行。',
        metadata: {
          trigger: input.request.trigger,
          sourceLastMessageTimestamp: toNullable(input.request.sourceLastMessageTimestamp),
        },
      },
    ]
  }

  private buildSourceGraph(input: {
    request: ChatCompactContextRequest
    capturedAt: number
    evidenceCount: number
    retrievalHandleCount: number
  }): ChatContextOSSourceGraphSnapshot {
    const estimatedTranscriptChars = input.request.messages.reduce(
      (total, message) => total + JSON.stringify(message).length,
      0
    )
    const evidenceLedger = input.request.evidenceLedger ?? []
    const terminalLogCount = evidenceLedger.filter((record) =>
      isString(record.metadata?.logPath)
    ).length
    const workspaceRevisionCount = evidenceLedger.filter((record) => !!record.revision).length

    return {
      sessionId: input.request.sessionId,
      capturedAt: input.capturedAt,
      sources: [
        {
          kind: 'visible-transcript',
          count: input.request.messages.length,
          label: '可见聊天记录',
          estimatedChars: estimatedTranscriptChars,
        },
        {
          kind: 'evidence-ledger',
          count: input.evidenceCount,
          label: '当前运行证据账本',
        },
        {
          kind: 'workspace-payload',
          count: input.retrievalHandleCount,
          label: '已保存的消息和工具载荷句柄',
        },
        {
          kind: 'terminal-log',
          count: terminalLogCount,
          label: '已引用终端日志',
        },
        {
          kind: 'workspace-revision',
          count: workspaceRevisionCount,
          label: '工作区版本锚点',
        },
        {
          kind: 'active-context',
          count: 0,
          label: '活动上下文锚点',
          metadata: {
            status: '预留给活动上下文存储',
          },
        },
      ],
    }
  }

  private buildDroppedRanges(input: {
    removedMessages: number
    retrievalHandles: ChatSessionContextView['retrievalHandles']
  }): ChatContextDroppedRange[] {
    if (input.removedMessages <= 0) return []

    const endMessageIndex = Math.max(0, input.removedMessages - 1)
    return [
      {
        startMessageIndex: 0,
        endMessageIndex,
        action: 'summarize',
        reason: droppedRangeReason,
        retrievalHandleIds: input.retrievalHandles
          .filter(
            (handle) =>
              isPresent(handle.sourceMessageIndex) && handle.sourceMessageIndex <= endMessageIndex
          )
          .map((handle) => handle.id),
      },
    ]
  }

  private toDebugModelMessages(messages: ModelMessage[]): DebugModelMessage[] {
    return messages.map((message) => ({
      role: message.role,
      content: message.content,
    }))
  }
}

export { ContextViewCompactionService }
export type { ContextViewSemanticSummarizeFn }
