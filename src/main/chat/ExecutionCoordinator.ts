import type { ModelMessage } from 'ai'
import type { BrowserWindow } from 'electron'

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
} from '@velaros/agent-runtime'
import { type AgentPermissionPolicy } from '@velaros/agent-runtime'
import {
  ContextUsageManualCompactionPercent,
  type EstimateContextUsageOptions,
} from '@velaros/core/utils/contextUsage'
import { AgentModelResolver } from '@velaros/model-runtime'

import { DefaultSessionPermissionApprovalMode } from '@shared/constants/config'
import { ThinkingDepthOrder } from '@shared/constants/team'
import { AppError } from '@shared/error'
import type {
  ChatCompactContextRequest,
  ChatCompactContextResponse,
  ChatContextDebugTraceEntry,
  ChatContextDroppedRange,
  ChatContextOSSourceGraphSnapshot,
  ChatSendContextView,
  ChatSendRequest,
  ChatSessionContextView,
  CodingOrchestratorMode,
  DebugModelMessage,
  SerializedMessage,
  SessionPermissionApprovalMode,
  ThinkingDepth,
} from '@shared/types'
import { ChatRuntimeEvents } from '@shared/types'

import { AgentSurfaceRegistry } from '../agent/surfaces/AgentSurfaceProfile'
import type { ConfigService } from '../config/Service'
import { ExecutionEventBus } from '../execution/Events'
import { type SoloExecutionService } from '../execution/Solo'
import { embeddingChatProviderContext } from '../memory/EmbeddingChatProviderContext'
import { resolveExecutionChatConfig } from '../model/ExecutionChatConfig'

import { ChatStreamBridge } from './StreamBridge'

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
}

/**
 * 聊天执行协调器。
 *
 * 所有聊天请求统一走 Solo 主 Agent；复杂任务通过 dispatch_agent 工具按需并行派发子 Agent。
 */
class ChatExecutionCoordinator {
  private readonly log = Log.tag('ChatExecutionCoordinator')
  private readonly historyHelper = new AgentHistoryHelper()
  private readonly modelResolver = new AgentModelResolver()

  constructor(
    /** 单 Agent 执行路径（含 dispatch_agent 子 Agent 派发）。 */
    private readonly soloExecutionService: SoloExecutionService,
    /** 把 renderer 消息结构转换为 AI SDK ModelMessage。 */
    private readonly messageHelper: ChatMessageHelper,
    /** 将 UI 权限配置整理成 AgentConfig 里的 grantedPermissions。 */
    private readonly permissionPolicy: AgentPermissionPolicy,
    /** 每次执行开始时读取最新系统配置和模型配置。 */
    private readonly configService: ConfigService,
    /** 可选注入：用于测试或定制持久化 Context View 的模型辅助摘要。 */
    private readonly contextSemanticSummarizer?: ContextViewSemanticSummarizeFn
  ) {}

  public toModelMessages(messages: SerializedMessage[]): ModelMessage[] {
    return this.messageHelper.toModelMessages(messages)
  }

  /** 执行一次聊天请求，并把智能体运行事件桥接回对应窗口。 */
  public async run(window: BrowserWindow, request: ChatSendRequest): Promise<void> {
    const streamBridge = new ChatStreamBridge({
      windowId: window.id,
      window,
      sourceSessionId: request.sessionId,
    })
    let hasStreamFailureEvent = false
    const events = new ExecutionEventBus({
      agent: (agentEvent) => {
        if (
          agentEvent.type === 'runtime' &&
          (agentEvent.payload.kind === 'error' || agentEvent.payload.kind === 'aborted')
        ) {
          hasStreamFailureEvent = true
        }

        streamBridge.handleEvent(agentEvent)
      },
      state: (executionState) => streamBridge.handleExecutionState(executionState),
      debug: (debugPayload) => streamBridge.handleExecutionDebug(debugPayload),
    })

    try {
      const chatConfig = this.configService.chatConfig
      const systemConfig = this.configService.systemConfig
      const effectiveChatConfig = resolveExecutionChatConfig(chatConfig, systemConfig, {
        provider: request.provider,
        model: request.model,
      })
      const surfaceProfile = AgentSurfaceRegistry.resolve({
        agentSurfaceId: request.agentSurfaceId,
        developerContext: request.developerContext,
      })
      const thinkingDepth = this.normalizeThinkingDepth(
        request.thinkingDepth,
        systemConfig.thinkingDepth
      )
      const orchestratorMode: CodingOrchestratorMode =
        request.orchestratorMode === 'on' && surfaceProfile.modelPolicy.allowOrchestratorMode
          ? 'on'
          : 'off'
      const permissionApprovalMode = this.normalizePermissionApprovalMode(
        request.permissionApprovalMode
      )

      const executionParams = {
        sourceSessionId: request.sessionId,
        messages: this.buildRequestModelMessages(request),
        config: {
          provider: effectiveChatConfig.provider,
          model: effectiveChatConfig.model,
          apiKey: effectiveChatConfig.apiKey,
          baseURL: effectiveChatConfig.baseURL,
          locale: request.locale,
          sessionId: request.sessionId,
          windowId: window.id,
          agentExperienceMode: request.agentExperienceMode ?? systemConfig.agentExperienceMode,
          promptFeatures: request.promptFeatures,
          orchestratorMode,
          thinkingDepth,
          autoMemoryEnabled: request.autoMemoryEnabled ?? true,
          permissionApprovalMode,
          selectedSkillIds: request.selectedSkillIds,
          browserControlMode: request.browserControlMode,
          toolSurfaceProfile: request.toolSurfaceProfile,
          runProfile: request.runProfile,
          agentSurfaceId: surfaceProfile.id,
          developerContext: toNullable(request.developerContext),
          grantedPermissions: this.permissionPolicy.resolveGrantedPermissions(),
        },
        events,
      }

      await embeddingChatProviderContext.runWithAnswerProvider(
        effectiveChatConfig.provider,
        async () => {
          await this.soloExecutionService.run(executionParams)
        }
      )
    } catch (error) {
      const appError = AppError.from(error)
      this.log.error('聊天执行失败', appError)

      if (!hasStreamFailureEvent) {
        events.emitRuntime(ChatRuntimeEvents.error(appError.message, appError.code))
      }
    }
  }

  private normalizeThinkingDepth(
    depth: ChatSendRequest['thinkingDepth'],
    fallback: ThinkingDepth
  ): ThinkingDepth {
    return isString(depth) && ThinkingDepthOrder.includes(depth) ? depth : fallback
  }

  private normalizePermissionApprovalMode(
    mode: ChatSendRequest['permissionApprovalMode']
  ): SessionPermissionApprovalMode {
    return mode === 'full-access' ? 'full-access' : DefaultSessionPermissionApprovalMode
  }

  /** 根据当前模型窗口估算上下文用量，并生成可持久化的压缩视图。 */
  public async compactContextView(
    request: ChatCompactContextRequest
  ): Promise<ChatCompactContextResponse> {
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
    const minPercent = request.minPercent ?? ContextUsageManualCompactionPercent
    if (history.isEmpty) {
      return {
        compacted: false,
        view: null,
        estimatedBefore,
        skippedReason: 'empty-history',
      }
    }

    if (request.trigger === 'manual' && estimatedBefore.percent <= minPercent) {
      return {
        compacted: false,
        view: null,
        estimatedBefore,
        skippedReason: 'below-threshold',
      }
    }

    const compaction = await this.compactHistoryForContextView({
      model,
      systemPrompt,
      history,
      contextUsageOptions,
      triggerPercent: minPercent,
    })
    if (!compaction.compacted) {
      return {
        compacted: false,
        view: null,
        estimatedBefore: compaction.estimatedBefore,
        skippedReason: 'no-reduction',
      }
    }

    const createdAt = Date.now()
    const profile: ContextPipelineProfileId =
      request.trigger === 'manual' ? 'manual-aggressive' : 'auto-conservative'
    const completedStages: ContextPipelineStageId[] = [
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
    ]
    const reconciledEvidenceLedger = contextEvidenceLedger.reconcileEvidenceFreshness(
      request.evidenceLedger ?? [],
      request.workspaceTruth
    )
    const evidenceLedger = contextEvidenceLedger.selectCompactionEvidence(reconciledEvidenceLedger)
    const retrievalHandles = contextRetrievalPlanner.buildHandles({
      sessionId: request.sessionId,
      messages: request.messages,
    })
    const evidenceHistory = contextEvidenceLedger.injectPinnedEvidenceMessage(
      compaction.history,
      evidenceLedger
    )
    const compactedHistory = contextRetrievalPlanner.injectRetrievalIndex(
      evidenceHistory,
      retrievalHandles
    )
    const estimatedAfter = this.historyHelper.estimateContextUsage(
      model,
      systemPrompt,
      compactedHistory,
      contextUsageOptions
    )
    const debugTrace = this.buildContextDebugTrace({
      request,
      estimatedBefore: compaction.estimatedBefore,
      estimatedAfter,
      removedMessages: compaction.removedMessages,
      passes: compaction.passes,
      keptRecentTurns: compaction.keptRecentTurns,
      evidenceCount: evidenceLedger.length,
      retrievalHandleCount: retrievalHandles.length,
    })
    const pipeline = contextPipelineFactory.createRun(profile, {
      completedStages,
      notes: [
        '上下文系统会构建派生模型视图；可见聊天记录仍是源数据。',
        '优先保留最近轮次，较旧轮次可能会被主动摘要或丢弃。',
        compaction.semanticSummaryApplied
          ? '本次压缩使用模型辅助语义摘要保留旧轮次关键事实。'
          : '本次压缩使用本地规则摘要；模型语义摘要不可用或未产生更小视图。',
        '当前运行需要的固定证据和活动锚点必须保持在内联上下文里。',
        `已为压缩上下文保留 ${evidenceLedger.length} 条证据记录。`,
        `已开放 ${retrievalHandles.length} 个检索句柄，用于按需发现上下文。`,
      ],
    })
    const viewId = `ctx-view-${createdAt}-${Math.random().toString(36).slice(2, 8)}`
    const parentViewId = toNullable(request.parentViewId)
    const sourceGraph = this.buildContextSourceGraph({
      request,
      capturedAt: createdAt,
      evidenceCount: evidenceLedger.length,
      retrievalHandleCount: retrievalHandles.length,
    })
    const droppedRanges = this.buildDroppedRanges({
      removedMessages: compaction.removedMessages,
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
      model,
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
      estimatedBefore: compaction.estimatedBefore,
      estimatedAfter,
      removedMessages: compaction.removedMessages,
      passes: compaction.passes,
      keptRecentTurns: compaction.keptRecentTurns,
      targetPercent: compaction.targetPercent,
      usageSource: 'local-estimate',
      tokenStats: {
        before: compaction.estimatedBefore,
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
      generatedTitle: compaction.generatedTitle,
    } satisfies ChatContextViewArtifactFields

    return {
      compacted: true,
      view: {
        ...identityFields,
        ...sourceFields,
        ...compactionFields,
        ...governanceFields,
        ...artifactFields,
      },
      estimatedBefore: compaction.estimatedBefore,
    }
  }

  private async compactHistoryForContextView(input: {
    model: string
    systemPrompt: string
    history: ModelMessage[]
    contextUsageOptions: EstimateContextUsageOptions
    triggerPercent: number
  }): Promise<ContextViewCompactionResult> {
    const semantic = await this.trySemanticCompactContextView(input)
    if (semantic?.compacted) {
      return semantic
    }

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
    }
  }

  private async trySemanticCompactContextView(input: {
    model: string
    systemPrompt: string
    history: ModelMessage[]
    contextUsageOptions: EstimateContextUsageOptions
    triggerPercent: number
  }): Promise<Nullable<ContextViewCompactionResult>> {
    const estimatedBefore = this.historyHelper.estimateContextUsage(
      input.model,
      input.systemPrompt,
      input.history,
      input.contextUsageOptions
    )
    if (estimatedBefore.percent < input.triggerPercent) {
      return null
    }

    const plan = this.historyHelper.buildSemanticCompactionPlan(
      input.model,
      input.systemPrompt,
      input.history,
      input.contextUsageOptions
    )
    if (!plan) {
      return null
    }

    const semanticSummary = await this.resolveContextViewSemanticSummary({
      olderMessages: plan.olderMessages,
      ruleSummary: plan.ruleSummary,
      targetChars: 3_200,
    })
    const summaryBody = semanticSummary?.summary
    if (!isPresent(summaryBody) || summaryBody.isBlank) {
      return null
    }

    const semanticHistory = this.historyHelper.assembleSemanticHistory(
      this.historyHelper.wrapSemanticSummary(summaryBody),
      plan.recentMessages
    )
    const estimatedAfter = this.historyHelper.estimateContextUsage(
      input.model,
      input.systemPrompt,
      semanticHistory,
      input.contextUsageOptions
    )
    if (estimatedAfter.estimatedTokens >= plan.estimatedBefore.estimatedTokens) {
      return null
    }

    return {
      compacted: true,
      history: semanticHistory,
      estimatedBefore: plan.estimatedBefore,
      estimatedAfter,
      removedMessages: Math.max(input.history.length - semanticHistory.length, 0),
      passes: 1,
      keptRecentTurns: plan.keptRecentTurns,
      targetPercent: estimatedAfter.percent,
      semanticSummaryApplied: true,
      generatedTitle: semanticSummary?.title ?? null,
    }
  }

  private async resolveContextViewSemanticSummary(input: {
    olderMessages: ModelMessage[]
    ruleSummary: Nullable<string>
    targetChars: number
  }): Promise<Nullable<SemanticSummaryResult>> {
    if (this.contextSemanticSummarizer) {
      return this.normalizeContextViewSemanticSummary(await this.contextSemanticSummarizer(input))
    }

    const chatConfig = this.configService.chatConfig
    const systemConfig = this.configService.systemConfig
    if (
      !isArray(systemConfig.providerRuntimeConfigs) ||
      !systemConfig.openRouter ||
      !systemConfig.contextSummarizer
    ) {
      return null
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
        mainModel: () => runtime.provider(runtime.model, runtime.modelRequestOptions),
        summarizer: systemConfig.contextSummarizer,
        providerRuntimeConfigs: systemConfig.providerRuntimeConfigs,
        resolveConfigured: async (target) => {
          const resolved = await this.modelResolver.resolve(
            {
              provider: target.provider,
              model: target.model,
              apiKey: target.apiKey,
              baseURL: target.baseURL,
              thinkingDepth: systemConfig.thinkingDepth,
            },
            systemConfig
          )
          return {
            provider: resolved.provider,
            model: resolved.model,
            modelRequestOptions: resolved.modelRequestOptions,
            resolutionSource: resolved.resolutionSource,
          }
        },
        log: this.log,
      })

      return await summarizeOlderHistoryWithTitle({
        model,
        olderMessages: input.olderMessages,
        ruleSummary: input.ruleSummary,
        targetChars: input.targetChars,
      })
    } catch (error) {
      this.log.warn('context view semantic summary failed; fallback to local compaction', {
        error: String(error),
      })
      return null
    }
  }

  private normalizeContextViewSemanticSummary(
    result: Nullable<ContextViewSemanticSummary>
  ): Nullable<SemanticSummaryResult> {
    if (!isPresent(result)) {
      return null
    }

    if (isString(result)) {
      const summary = result.trim()
      return summary.isBlank ? null : { summary, title: null }
    }

    const summary = result.summary.trim()
    if (summary.isBlank) {
      return null
    }

    const title = isString(result.title) ? result.title.replace(/\s+/g, ' ').trim() : ''
    return {
      summary,
      title: title.isBlank ? null : title.truncate(40),
    }
  }

  private buildContextSourceGraph(input: {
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
    if (input.removedMessages <= 0) {
      return []
    }

    const endMessageIndex = Math.max(0, input.removedMessages - 1)
    return [
      {
        startMessageIndex: 0,
        endMessageIndex,
        action: 'summarize',
        reason: '较旧的源消息在保留最近轮次和固定证据后，被摘要或通过动态检索句柄暴露。',
        retrievalHandleIds: input.retrievalHandles
          .filter(
            (handle) =>
              isPresent(handle.sourceMessageIndex) && handle.sourceMessageIndex <= endMessageIndex
          )
          .map((handle) => handle.id),
      },
    ]
  }

  private buildContextDebugTrace(input: {
    request: ChatCompactContextRequest
    estimatedBefore: ChatCompactContextResponse['estimatedBefore']
    estimatedAfter: ChatCompactContextResponse['estimatedBefore']
    removedMessages: number
    passes: number
    keptRecentTurns: number
    evidenceCount: number
    retrievalHandleCount: number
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

  private buildRequestModelMessages(request: ChatSendRequest): ModelMessage[] {
    const contextView = request.modelContextView
    if (!this.isUsableContextView(contextView, request.messages.length)) {
      return this.messageHelper.toModelMessages(request.messages)
    }

    const appendedMessages = this.messageHelper.toModelMessages(
      request.messages.slice(contextView.coveredMessageCount)
    )
    return [...contextView.messages.map((message) => message as ModelMessage), ...appendedMessages]
  }

  private isUsableContextView(
    contextView: LooseOptional<ChatSendContextView>,
    messageCount: number
  ): contextView is ChatSendContextView {
    return (
      !!contextView &&
      isArray(contextView.messages) &&
      !contextView.messages.isEmpty &&
      Number.isInteger(contextView.coveredMessageCount) &&
      contextView.coveredMessageCount >= 0 &&
      contextView.coveredMessageCount <= messageCount
    )
  }

  private toDebugModelMessages(messages: ModelMessage[]): DebugModelMessage[] {
    return messages.map((message) => ({
      role: message.role,
      content: message.content,
    }))
  }
}

export { ChatExecutionCoordinator }
