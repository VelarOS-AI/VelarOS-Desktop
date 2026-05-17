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
} from '@velaros/agent-runtime'
import { type AgentPermissionPolicy } from '@velaros/agent-runtime'
import { ContextUsageManualCompactionPercent } from '@velaros/core/utils/contextUsage'

import { TeamStrategyOrder } from '@shared/constants/team'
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
  TeamStrategy,
} from '@shared/types'
import { ChatRuntimeEvents } from '@shared/types'

import type { ConfigService } from '../config/Service'
import { ExecutionEventBus } from '../execution/Events'
import { type SoloExecutionService } from '../execution/Solo'
import { type TeamExecutionService } from '../execution/team/Service'

import { ChatStreamBridge } from './StreamBridge'

/**
 * 聊天执行协调器。
 *
 * ChatService 到这里之后，请求会被转换成 Agent 执行参数：
 * 1. 创建 Desktop stream bridge 和事件总线，把执行状态发回 renderer。
 * 2. 读取系统/聊天配置，合并当前请求里临时选择的模型和技能。
 * 3. 根据 agentExperienceMode 选择 solo 或 team 执行路径。
 */
class ChatExecutionCoordinator {
  private readonly log = Log.tag('ChatExecutionCoordinator')
  private readonly historyHelper = new AgentHistoryHelper()

  constructor(
    /** 单 Agent 执行路径。 */
    private readonly soloExecutionService: SoloExecutionService,
    /** 团队计划/多 worker 执行路径。 */
    private readonly teamExecutionService: TeamExecutionService,
    /** 把 renderer 消息结构转换为 AI SDK ModelMessage。 */
    private readonly messageHelper: ChatMessageHelper,
    /** 将 UI 权限配置整理成 AgentConfig 里的 grantedPermissions。 */
    private readonly permissionPolicy: AgentPermissionPolicy,
    /** 每次执行开始时读取最新系统配置和模型配置。 */
    private readonly configService: ConfigService
  ) {}

  async run(window: BrowserWindow, request: ChatSendRequest): Promise<void> {
    // TODO[主链路-11]: 协调器开始把 chat request 转成执行上下文；streamBridge 负责把模型/工具事件送回 renderer。
    const streamBridge = new ChatStreamBridge({
      windowId: window.id,
      window,
      sourceSessionId: request.sessionId,
    })
    let hasStreamFailureEvent = false
    // 事件总线把 agent 文本、工具事件、状态图和调试图统一转成 renderer stream。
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
      // 配置在执行开始时取快照，避免一次执行过程中 UI 改配置造成行为漂移。
      const chatConfig = this.configService.chatConfig
      const systemConfig = this.configService.systemConfig
      const requestModel = request.model?.trim() ?? ''
      const useSoloCoordinator =
        systemConfig.agentExperienceMode === 'solo' && request.orchestratorMode === 'on'
      const orchestratorMode: CodingOrchestratorMode = useSoloCoordinator ? 'on' : 'off'

      // TODO[主链路-12]: 这里形成本次模型执行快照：消息历史、provider/model、权限、技能和 session/window 信息都会透传到 AgentRunner。
      const executionParams = {
        sourceSessionId: request.sessionId,
        messages: this.buildRequestModelMessages(request),
        config: {
          maxSteps: systemConfig.maxSteps,
          provider: chatConfig.provider,
          model: requestModel || chatConfig.model,
          apiKey: chatConfig.apiKey,
          baseURL: chatConfig.baseURL,
          locale: request.locale,
          sessionId: request.sessionId,
          windowId: window.id,
          promptFeatures: request.promptFeatures,
          orchestratorMode,
          selectedSkillIds: request.selectedSkillIds,
          developerContext: request.developerContext ?? null,
          grantedPermissions: this.permissionPolicy.resolveGrantedPermissions(),
        },
        events,
      }

      if (systemConfig.agentExperienceMode === 'team' || useSoloCoordinator) {
        // team 模式或 Solo 编排器模式先规划再调度多个 worker；策略可由本次请求临时覆盖。
        await this.teamExecutionService.run({
          ...executionParams,
          teamStrategy: this.normalizeTeamStrategy(request.teamStrategy, systemConfig.teamStrategy),
        })
        return
      }

      // TODO[主链路-13]: 本例按默认 solo 模式追踪；team 模式会先规划/调度 worker，不属于这条“一轮模型调用”示例主线。
      await this.soloExecutionService.run(executionParams)
    } catch (error) {
      const appError = AppError.from(error)
      this.log.error('chat execution failed', appError)

      if (!hasStreamFailureEvent) {
        // 如果下游已经发过 error/aborted，就不重复发，避免 UI 出现双错误。
        events.emitRuntime(ChatRuntimeEvents.error(appError.message, appError.code))
      }
    }
  }

  private normalizeTeamStrategy(
    strategy: ChatSendRequest['teamStrategy'],
    fallback: TeamStrategy
  ): TeamStrategy {
    // 防御 renderer 传入旧值/非法值；不合法时回落到系统配置。
    return typeof strategy === 'string' && TeamStrategyOrder.includes(strategy)
      ? (strategy)
      : fallback
  }

  compactContextView(request: ChatCompactContextRequest): ChatCompactContextResponse {
    const chatConfig = this.configService.chatConfig
    const model = request.model?.trim() || chatConfig.model
    const systemPrompt = request.systemPromptAppend ?? chatConfig.systemPromptAppend
    const contextUsageOptions =
      request.contextWindow == null ? {} : { contextWindow: request.contextWindow }
    const history = this.messageHelper.toModelMessages(request.messages)
    const estimatedBefore = this.historyHelper.estimateContextUsage(
      model,
      systemPrompt,
      history,
      contextUsageOptions
    )
    const minPercent = request.minPercent ?? ContextUsageManualCompactionPercent
    if (!history.length) {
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

    const compaction = this.historyHelper.compactHistory(
      model,
      systemPrompt,
      history,
      contextUsageOptions,
      {
        triggerPercent: minPercent,
      }
    )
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
    const evidenceLedger =
      contextEvidenceLedger.selectCompactionEvidence(reconciledEvidenceLedger)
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
        'Context OS builds a derived model view; the visible transcript remains source data.',
        'Recent turns are prioritized and old turns may be aggressively summarized or dropped.',
        'Pinned evidence and active anchors must stay inline when needed for the current run.',
        `${evidenceLedger.length} evidence record(s) retained for compacted context.`,
        `${retrievalHandles.length} retrieval handle(s) exposed for dynamic context discovery.`,
      ],
    })
    const viewId = `ctx-view-${createdAt}-${Math.random().toString(36).slice(2, 8)}`
    const parentViewId = request.parentViewId ?? null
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

    return {
      compacted: true,
      view: {
        id: viewId,
        parentViewId,
        sessionId: request.sessionId,
        trigger: request.trigger,
        createdAt,
        model,
        sourceGraph,
        sourceMessageCount: request.sourceMessageCount,
        sourceLastMessageId: request.sourceLastMessageId ?? null,
        sourceLastMessageTimestamp: request.sourceLastMessageTimestamp ?? null,
        coveredMessageCount: request.sourceMessageCount,
        messages: this.toDebugModelMessages(compactedHistory),
        estimatedBefore: compaction.estimatedBefore,
        estimatedAfter,
        removedMessages: compaction.removedMessages,
        passes: compaction.passes,
        keptRecentTurns: compaction.keptRecentTurns,
        targetPercent: compaction.targetPercent,
        usageSource: 'local-estimate',
        pipeline,
        protectedEvidenceIds,
        droppedRanges,
        tokenStats: {
          before: compaction.estimatedBefore,
          after: estimatedAfter,
          source: 'local-estimate',
          confidence: 'low',
        },
        rollbackMeta: {
          parentViewId,
          sourceMessageCount: request.sourceMessageCount,
          sourceLastMessageId: request.sourceLastMessageId ?? null,
          sourceLastMessageTimestamp: request.sourceLastMessageTimestamp ?? null,
          canRollback: parentViewId !== null,
          invalidationReasons: [],
        },
        evidenceLedger,
        retrievalHandles,
        debugTrace,
      },
      estimatedBefore: compaction.estimatedBefore,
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
      typeof record.metadata?.logPath === 'string'
    ).length
    const workspaceRevisionCount = evidenceLedger.filter((record) => !!record.revision).length

    return {
      sessionId: input.request.sessionId,
      capturedAt: input.capturedAt,
      sources: [
        {
          kind: 'visible-transcript',
          count: input.request.messages.length,
          label: 'Visible chat transcript',
          estimatedChars: estimatedTranscriptChars,
        },
        {
          kind: 'evidence-ledger',
          count: input.evidenceCount,
          label: 'Current-run evidence ledger',
        },
        {
          kind: 'workspace-payload',
          count: input.retrievalHandleCount,
          label: 'Saved message and tool payload handles',
        },
        {
          kind: 'terminal-log',
          count: terminalLogCount,
          label: 'Referenced terminal logs',
        },
        {
          kind: 'workspace-revision',
          count: workspaceRevisionCount,
          label: 'Workspace revision anchors',
        },
        {
          kind: 'active-context',
          count: 0,
          label: 'Active context anchors',
          metadata: {
            status: 'reserved-for-active-context-store',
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
        reason:
          'Older source messages were summarized or exposed through dynamic retrieval handles while preserving recent turns and pinned evidence.',
        retrievalHandleIds: input.retrievalHandles
          .filter((handle) =>
            handle.sourceMessageIndex !== null && handle.sourceMessageIndex <= endMessageIndex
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
    const recentTurnScore = sourceMessageCount > 0
      ? Math.min(1, input.keptRecentTurns / sourceMessageCount)
      : null

    return [
      {
        stage: 'usage-telemetry',
        action: 'estimate',
        target: input.request.sessionId,
        reason:
          'Compaction used the active model context window and the best available usage accounting for this session snapshot.',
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
        target: `${compactedMessages} message(s)`,
        reason:
          'Older turns were summarized or dropped after preserving the recent task boundary and active run evidence.',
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
        target: `${input.evidenceCount} evidence record(s)`,
        reason:
          'Current-run file reads, edits, command outcomes, and verification signals stay inline when they are needed to avoid path-only loops.',
        score: input.evidenceCount > 0 ? 1 : 0,
      },
      {
        stage: 'dynamic-discovery',
        action: input.retrievalHandleCount > 0 ? 'handle' : 'skip',
        target: `${input.retrievalHandleCount} retrieval handle(s)`,
        reason:
          'Compacted historical messages and tool payloads are exposed as bounded handles so the next turn can retrieve details only when the summary is insufficient.',
        score: input.retrievalHandleCount > 0 ? 0.8 : 0,
      },
      {
        stage: 'persist-view',
        action: 'retain',
        target: input.request.sourceLastMessageId ?? input.request.sessionId,
        reason:
          'The compacted session-level view is persisted after the model task completes, so manual compaction does not interrupt the current run.',
        metadata: {
          trigger: input.request.trigger,
          sourceLastMessageTimestamp: input.request.sourceLastMessageTimestamp ?? null,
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
    return [
      ...contextView.messages.map((message) => message as ModelMessage),
      ...appendedMessages,
    ]
  }

  private isUsableContextView(
    contextView: ChatSendContextView | null | undefined,
    messageCount: number
  ): contextView is ChatSendContextView {
    return !!contextView
      && Array.isArray(contextView.messages)
      && contextView.messages.length > 0
      && Number.isInteger(contextView.coveredMessageCount)
      && contextView.coveredMessageCount >= 0
      && contextView.coveredMessageCount <= messageCount
  }

  private toDebugModelMessages(messages: ModelMessage[]): DebugModelMessage[] {
    return messages.map((message) => ({
      role: message.role,
      content: message.content,
    }))
  }

}

export { ChatExecutionCoordinator }
