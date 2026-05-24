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

import { DefaultSessionPermissionApprovalMode } from '@shared/constants/config'
import { isRunProfileExperimentalFeatureAllowed } from '@shared/constants/runProfiles'
import { normalizeTeamStepCount } from '@shared/constants/steps'
import { ThinkingDepthOrder } from '@shared/constants/team'
import { AppError } from '@shared/error'
import type {
  AgentExperienceMode,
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
  SessionPermissionApprovalMode,
  SystemConfig,
  ThinkingDepth,
} from '@shared/types'
import { ChatRuntimeEvents } from '@shared/types'

import { AgentSurfaceRegistry } from '../agent/surfaces/AgentSurfaceProfile'
import type { ConfigService } from '../config/Service'
import { ExecutionEventBus } from '../execution/Events'
import { type SoloExecutionService } from '../execution/Solo'
import { type TeamExecutionService } from '../execution/team/Service'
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
  'evidenceLedger' | 'retrievalHandles' | 'debugTrace'
>

/**
 * 聊天执行协调器。
 *
 * 聊天服务到这里之后，请求会被转换成智能体执行参数：
 * 1. 创建桌面流桥和事件总线，把执行状态发回渲染端。
 * 2. 读取系统/聊天配置，合并当前请求里临时选择的模型和技能。
 * 3. 根据智能体体验模式选择单智能体或团队执行路径。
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

  /** 执行一次聊天请求，并把智能体运行事件桥接回对应窗口。 */
  public async run(window: BrowserWindow, request: ChatSendRequest): Promise<void> {
    // TODO[主链路-11]: 协调器开始把聊天请求转成执行上下文；流桥负责把模型/工具事件送回渲染端。
    const streamBridge = new ChatStreamBridge({
      windowId: window.id,
      window,
      sourceSessionId: request.sessionId,
    })
    let hasStreamFailureEvent = false
    // 事件总线把智能体文本、工具事件、状态图和调试图统一转成渲染端事件流。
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
      const effectiveChatConfig = resolveExecutionChatConfig(chatConfig, systemConfig, {
        provider: request.provider,
        model: request.model,
      })
      const surfaceProfile = AgentSurfaceRegistry.resolve({
        agentSurfaceId: request.agentSurfaceId,
        developerContext: request.developerContext,
      })
      const normalizedAgentExperienceMode = this.normalizeAgentExperienceMode(
        request.agentExperienceMode,
        systemConfig.agentExperienceMode
      )
      const runProfile = request.runProfile ?? 'auto'
      const canUseTeamForRunProfile = isRunProfileExperimentalFeatureAllowed(runProfile, 'team')
      const canUseOrchestratorForRunProfile = isRunProfileExperimentalFeatureAllowed(
        runProfile,
        'orchestrator'
      )
      const requestAgentExperienceMode = surfaceProfile.modelPolicy.allowTeamMode && canUseTeamForRunProfile
        ? normalizedAgentExperienceMode
        : 'solo'
      const useSoloCoordinator =
        requestAgentExperienceMode === 'solo' &&
        surfaceProfile.modelPolicy.allowOrchestratorMode &&
        canUseOrchestratorForRunProfile &&
        request.orchestratorMode === 'on'
      const orchestratorMode: CodingOrchestratorMode = useSoloCoordinator ? 'on' : 'off'
      const thinkingDepth = this.normalizeThinkingDepth(
        request.thinkingDepth,
        systemConfig.thinkingDepth
      )
      const optionalTeamStepConfig = systemConfig as SystemConfig & { teamMaxSteps?: number }
      const maxSteps = this.normalizeRequestMaxSteps(
        request.maxSteps,
        requestAgentExperienceMode === 'team'
          ? (optionalTeamStepConfig.teamMaxSteps ?? systemConfig.maxSteps)
          : systemConfig.maxSteps
      )
      const permissionApprovalMode = this.normalizePermissionApprovalMode(
        request.permissionApprovalMode
      )

      // TODO[主链路-12]: 这里形成本次模型执行快照：消息历史、模型来源、模型、权限、技能和会话/窗口信息都会透传到智能体运行器。
      const executionParams = {
        sourceSessionId: request.sessionId,
        messages: this.buildRequestModelMessages(request),
        config: {
          maxSteps,
          provider: effectiveChatConfig.provider,
          model: effectiveChatConfig.model,
          apiKey: effectiveChatConfig.apiKey,
          baseURL: effectiveChatConfig.baseURL,
          locale: request.locale,
          sessionId: request.sessionId,
          windowId: window.id,
          promptFeatures: request.promptFeatures,
          orchestratorMode,
          thinkingDepth,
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

      await embeddingChatProviderContext.runWithProvider(effectiveChatConfig.provider, async () => {
        if (requestAgentExperienceMode === 'team' || useSoloCoordinator) {
          // 团队模式或单智能体编排模式先规划再调度多个执行单元。
          await this.teamExecutionService.run(executionParams)
          return
        }

        // TODO[主链路-13]: 本例按默认单智能体模式追踪；团队模式会先规划/调度执行单元，不属于这条“一轮模型调用”示例主线。
        await this.soloExecutionService.run(executionParams)
      })
    } catch (error) {
      const appError = AppError.from(error)
      this.log.error('聊天执行失败', appError)

      if (!hasStreamFailureEvent) {
        // 如果下游已经发过失败/中止事件，就不重复发，避免界面出现双错误。
        events.emitRuntime(ChatRuntimeEvents.error(appError.message, appError.code))
      }
    }
  }

  private normalizeThinkingDepth(
    depth: ChatSendRequest['thinkingDepth'],
    fallback: ThinkingDepth
  ): ThinkingDepth {
    // 防御渲染端传入旧值/非法值；不合法时回落到系统配置。
    return isString(depth) && ThinkingDepthOrder.includes(depth) ? depth : fallback
  }

  private normalizeAgentExperienceMode(
    mode: ChatSendRequest['agentExperienceMode'],
    fallback: AgentExperienceMode
  ): AgentExperienceMode {
    return mode === 'team' || mode === 'solo' ? mode : fallback
  }

  private normalizePermissionApprovalMode(
    mode: ChatSendRequest['permissionApprovalMode']
  ): SessionPermissionApprovalMode {
    return mode === 'full-access' ? 'full-access' : DefaultSessionPermissionApprovalMode
  }

  private normalizeRequestMaxSteps(value: ChatSendRequest['maxSteps'], fallback: number): number {
    // DEV Console 可以临时把 Solo/Team 的总步数预算抬到 Team 上限；普通请求不传时仍使用对应全局值。
    return normalizeTeamStepCount(value, fallback)
  }

  /** 根据当前模型窗口估算上下文用量，并生成可持久化的压缩视图。 */
  public compactContextView(request: ChatCompactContextRequest): ChatCompactContextResponse {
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
    return [
      ...contextView.messages.map((message) => message as ModelMessage),
      ...appendedMessages,
    ]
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
