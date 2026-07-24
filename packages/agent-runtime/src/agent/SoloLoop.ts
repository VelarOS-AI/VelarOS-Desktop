import { randomUUID } from 'node:crypto'

import type { ModelMessage } from 'ai'

import { isTrue,toNullable, toOptional } from '@velaros/core'
import { SoloLoopMaxTurnsHardCap } from '@velaros/core/constants/subAgent'
import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'
import { AppError } from '@velaros/core/error'
import { logRuntime, type ScopedLog } from '@velaros/core/logger'
import type {
  ActiveContextArtifact,
  ActiveContextArtifactKind,
  ActiveContextArtifactStatus,
  ActiveContextUpsertInput,
  AgentConfig,
  AgentContextPhase,
  ChatConfig,
  ChatProviderId,
  ModelRequestOptions,
  PromptSegmentTrace,
  RunProfileId,
  RunProfileRuntimePolicy,
  SkippedPromptSegmentTrace,
  StreamTurnContextPayload,
  SystemConfig,
  ToolCategoryId,
  ToolDescriptor,
  ToolLayerTelemetryMetrics,
  ToolSurfaceProfileId,
} from '@velaros/core/types'
import { ChatRuntimeEvents } from '@velaros/core/types'

import {
  type AutoVerificationEvents,
  type AutoVerificationToolContext,
  runAutomaticVerification,
  tickLoopReminders,
} from '../coding'
import type { ExecutionSpanScopeFactory, ModelSpanHandle, TurnSpanScope } from '../kernel'
import {
  ToolExecutionPolicy,
  type ToolExecutionPolicyContext,
  type ToolExecutionPolicyRegistry,
  ToolExecutor,
  type ToolExecutorEvents,
} from '../tools'

import type { CodingContextSignals } from './CodingContext'
import { resolveAgentContextPhase } from './ContextPhase'
import { resolveSummarizerLanguageModel, summarizeOlderHistory } from './ContextSemanticSummarizer'
import { SessionToolAllocator, type ToolAllocatorRequest } from './control-plane'
import type { AgentHistoryHelper, AgentTurnToolExecutor } from './history'
import { createInternalFollowUpMessage } from './history'
import {
  AgentLoopHistoryManager,
  type AgentLoopRuntime,
  type AgentLoopToolRegistry,
  type SemanticHistorySummarizeFn,
} from './LoopHistory'
import type { PromptStatePreparedToolCategories } from './PromptState'
import type { AgentRoleResolution } from './RoleTypes'
import { refreshSoloCodingSignalsForTurn } from './SoloCodingSignalsRefresher'
import { applySoloContextDegradeAction } from './SoloContextDegradeActionExecutor'
import { executeSoloStreamTurnWithContextRecovery } from './SoloContextOverflowTurnRunner'
import {
  createSoloFinishingGateBlockTracker,
  resetSoloFinishingGateBlockTracker,
  runSoloFinishingGate,
  type SoloGoalFinishingState,
} from './SoloFinishingGate'
import {
  buildSoloRunProfileTelemetry,
  buildSoloToolAllocatorTelemetry,
  buildSoloToolSchemaTelemetry,
} from './SoloLoopTelemetryBuilder'
import { resolveSoloTurnModelRequestOptions } from './SoloModelRequestOptions'
import { prepareSoloPromptHistory } from './SoloPromptHistoryPreparer'
import { prepareSoloRunPlanForTurn } from './SoloRunPlanPreparer'
import { consumeSoloRuntimeGuidance } from './SoloRuntimeGuidance'
import { runSoloToolSpaceBootstrapFallback } from './SoloToolSpaceBootstrapFallback'
import { runSoloToolUseContinuation } from './SoloToolUseContinuation'
import { runSoloTurnWindDown } from './SoloTurnWindDown'
import type {
  ExecuteStreamTurnArgs,
  StreamTurnEvents,
  StreamTurnProvider,
  StreamTurnResult,
  StreamTurnToolContext,
} from './StreamTurn'
import type { ToolSpaceBootstrapState } from './ToolSpaceBootstrapPlanner'

interface SoloLoopRoleRuntime {
  provider: StreamTurnProvider
  providerId: ChatProviderId
  model: string
  providerModel?: string
  contextWindow?: number
  modelRequestOptions?: ModelRequestOptions
  runProfilePolicy?: RunProfileRuntimePolicy
  resolutionSource: 'provider-pool' | 'chat-config'
  resolutionTrace: Array<{
    provider: ChatProviderId
    model: string
    providerModel?: LooseOptional<string>
    status: 'selected' | 'skipped'
    reason?: LooseOptional<string>
  }>
  fallbackReason?: LooseOptional<string>
}

interface SoloLoopEvents extends StreamTurnEvents, ToolExecutorEvents, AutoVerificationEvents {
  emitTurnContext(payload: StreamTurnContextPayload): void
}

type SoloLoopToolContext = StreamTurnToolContext &
  ToolExecutionPolicyContext &
  AutoVerificationToolContext & {
    codingSession: StreamTurnToolContext['codingSession'] & {
      enableToolCategories: (categories: ToolCategoryId[], reason?: string) => ToolCategoryId[]
      enableToolNames: (toolNames: string[], reason?: string) => string[]
      drainToolAllocatorRequests?: () => ToolAllocatorRequest[]
      getEnabledToolCategories: () => ToolCategoryId[]
      getBudgetOverrideToolCategories: () => ToolCategoryId[]
      getBudgetOverrideToolNames: () => string[]
      isToolCategoryAllowed: (category: ToolCategoryId) => boolean
      getToolUsageScores?: () => Readonly<Record<string, number>>
      getToolLayerTelemetryMetrics?: (turnsPerCompletedTask?: number) => ToolLayerTelemetryMetrics
      setUsableContextWindowTokens?: (tokens: Nullable<number>) => void
      getLastTurnPlanningTelemetry?: () => StreamTurnContextPayload['turnPlanningTelemetry']
      collectNewlyEvictedPagedInTools?: (evictedToolNames: readonly string[]) => string[]
    }
    hasWorkspaceRoot: () => boolean
    activeContext: {
      listActiveContextArtifacts(options?: {
        status?: ActiveContextArtifactStatus | 'all'
        kinds?: ActiveContextArtifactKind[]
      }): Promise<ActiveContextArtifact[]>
      upsertActiveContextArtifact(input: ActiveContextUpsertInput): Promise<ActiveContextArtifact>
    }
    getCurrentVisibleToolNames: () => string[]
    setCurrentVisibleToolNames: (toolNames: string[]) => void
    listToolCategories(scope?: 'enabled' | 'all' | 'system-enabled' | 'catalog'): Array<{
      category: { id: ToolCategoryId }
      tools: ToolDescriptor[]
    }>
  }

interface SoloLoopRuntime<TEvents extends SoloLoopEvents> extends AgentLoopRuntime<TEvents> {
  resolveRoleRuntime(
    config: Pick<
      AgentConfig,
      | 'provider'
      | 'model'
      | 'apiKey'
      | 'baseURL'
      | 'thinkingDepth'
      | 'reasoningLevel'
      | 'runProfile'
    >,
    systemRuntimeConfig: Pick<SystemConfig, 'providerRuntimeConfigs' | 'openRouter'>
  ): Promise<SoloLoopRoleRuntime>
  handleStreamError(
    error: unknown,
    turn: number,
    abortSignal: AbortSignal,
    events: TEvents,
    log: ScopedLog
  ): void
  emitAbort(events: TEvents, message?: string): void
}

interface SoloLoopTurnRunner<TContext extends SoloLoopToolContext, TEvents extends SoloLoopEvents> {
  executeStreamTurn(
    args: Omit<ExecuteStreamTurnArgs, 'toolContext' | 'events'> & {
      toolContext: TContext
      events: TEvents
    }
  ): Promise<StreamTurnResult>
  appendToolResultsToHistory(
    history: ModelMessage[],
    executor: AgentTurnToolExecutor
  ): Promise<void>
}

interface SoloLoopRunContext<TContext extends SoloLoopToolContext> {
  buildPrimaryAgentSystemPrompt(args: {
    chatConfig: ChatConfig
    systemConfig: SystemConfig
    messages: ModelMessage[]
    roleResolution: AgentRoleResolution
    toolContext: TContext
    codingSignals?: LooseOptional<CodingContextSignals>
    thinkingDepth?: LooseOptional<SystemConfig['thinkingDepth']>
    promptFeatures?: AgentConfig['promptFeatures']
    preparedToolCategories?: PromptStatePreparedToolCategories
    goalMode?: AgentConfig['goalMode']
    runProfile?: RunProfileId
    promptBudget?: LooseOptional<{
      profile: RunProfileId
      maxChars: number
    }>
    contextPhase: AgentContextPhase
  }): Promise<{
    systemPrompt: string
    devEnvironmentContext: Nullable<string>
    stableCutoff: number
    promptSegments: PromptSegmentTrace[]
    skippedPromptSegments: SkippedPromptSegmentTrace[]
    recalledMemories: StreamTurnContextPayload['recalledMemories']
  }>
  buildTurnContextPayload(args: {
    turn: number
    roleResolution: AgentRoleResolution
    roleRuntimeModel: LooseOptional<{
      provider: ChatProviderId
      model: string
      providerModel?: LooseOptional<string>
      contextWindow?: LooseOptional<number>
      resolutionSource: 'provider-pool' | 'chat-config'
      resolutionTrace: Array<{
        provider: ChatProviderId
        model: string
        providerModel?: LooseOptional<string>
        status: 'selected' | 'skipped'
        reason?: LooseOptional<string>
      }>
      fallbackReason?: LooseOptional<string>
    }>
    systemPrompt: string
    devEnvironmentContext: Nullable<string>
    stableCutoff: number
    promptSegments: PromptSegmentTrace[]
    skippedPromptSegments: SkippedPromptSegmentTrace[]
    recalledMemories?: StreamTurnContextPayload['recalledMemories']
    history: ModelMessage[]
    toolContext: TContext
    allowedTools: string[]
    toolSchemaTelemetry?: StreamTurnContextPayload['toolSchemaTelemetry']
    runProfileTelemetry?: StreamTurnContextPayload['runProfileTelemetry']
    toolAllocatorTelemetry?: StreamTurnContextPayload['toolAllocatorTelemetry']
    turnPlanningTelemetry?: StreamTurnContextPayload['turnPlanningTelemetry']
    contextPhaseTelemetry: StreamTurnContextPayload['contextPhaseTelemetry']
  }): StreamTurnContextPayload
}

type SoloLoopToolRegistry<TContext extends SoloLoopToolContext> = AgentLoopToolRegistry<TContext> &
  ToolExecutionPolicyRegistry & {
    getDescriptor(toolName: string): LooseOptional<{ categoryId?: LooseOptional<ToolCategoryId> }>
    estimateToolsSerializedCharsForProfile?: (
      toolContext: TContext,
      profile: ToolSurfaceProfileId,
      allowedTools: string[]
    ) => number
    estimateToolSerializedCharsByName?: (
      toolContext: TContext,
      allowedTools: string[]
    ) => Record<string, number>
  }

interface ExecuteSoloModeStreamLoopArgs<
  TContext extends SoloLoopToolContext = SoloLoopToolContext,
  TEvents extends SoloLoopEvents = SoloLoopEvents,
> {
  /** 会被循环原地追加 assistant/tool/system reminder 消息的历史。 */
  history: ModelMessage[]
  /** 本次 Agent 执行配置。 */
  config: AgentConfig
  /** 聊天模型配置快照。 */
  chatConfig: ChatConfig
  /** 系统配置快照。 */
  systemConfig: SystemConfig
  /** 外层 ExecutionService 传入的取消控制器。 */
  abortController: AbortController
  /** 工具能力上下文。 */
  toolContext: TContext
  /** 当前 solo profile 解析出的角色和工具能力。 */
  resolution: AgentRoleResolution
  /** 本次任务的项目/记忆/知识召回信号。 */
  codingSignals?: LooseOptional<CodingContextSignals>
  /**
   * 在长会话中按节奏刷新 codingSignals 的回调；缺省时使用初始 codingSignals 直至 loop 结束。
   * 当前轮无法刷新时保留上一份信号继续使用。
   */
  refreshCodingSignals?: (history: ModelMessage[]) => Promise<Nullable<CodingContextSignals>>
  /** 读取并移除运行中用户引导；有结果时作为下一轮 user message 追加到 history。 */
  consumeGuidance?: () => Nullable<ModelMessage> | Promise<Nullable<ModelMessage>>
  /**
   * 环境回合上下文 mid-run 投递点：每轮开头 peek 本会话新 delta（后台任务完成/失败、
   * 浏览器手动活动、外部文件变化等），渲染成 user note 追加到 history 并立即提交 cursor。
   * 与 pre-send chips 共享同一 cursor——事件到模型恰好一次，走时间上先到的投递点。
   */
  consumeTurnContextNote?: () => Nullable<string>
  /**
   * 隐式等待：模型想收尾时，若本会话还有后台子 agent 在跑，则阻塞等它们完成（返回 true），
   * 不让对话结束；没有在跑的则返回 false 正常收尾。配合 consumeTurnContextNote 形成
   * 「派发 async → 父继续/等待 → 子完成注入结果 → 父收口」的闭环。
   */
  awaitPendingBackgroundJobs?: () => Promise<boolean>
  /** 向 UI 输出 agent/state/debug 事件的总线。 */
  events: TEvents
}

type SoloModeStreamLoopResult = { status: 'completed' } | { status: 'aborted' | 'error' }
type SoloGoalLifecycleStatus =
  | 'active'
  | 'paused'
  | 'complete'
  | 'blocked'
  | 'cancelled'
  | 'removed'

/**
 * 主 Agent 流式智能体循环。
 *
 * 每一轮执行顺序：
 * 1. 检查 abort。
 * 2. 构建系统提示词和本轮上下文。
 * 3. 整理/压缩历史记录，避免超过上下文窗口。
 * 4. 调用模型流式接口，并在流式过程中即时执行工具。
 * 5. 若有工具调用，把 tool result 追加回 history 后进入下一轮。
 * 6. 若没有工具调用，运行自动验证 gate，通过后结束。
 */

/**
 * 超大工具调用输出被上游 serving 层截断（模型把整文件塞进一次工具调用参数，长流式生成中途断裂
 * → MODEL_STREAM_INTERRUPTED）时，反应式自纠的最多重试次数。超过则降级为普通错误，避免死循环。
 */
const SoloOversizedToolCallRecoveryMaxAttempts = 2

/**
 * 构造注入给下一轮的纠正提示。**空间感知**：只有当前空间确实有工作区编辑工具时才提
 * replace_text/分批 ws_edit（系统/浏览器空间没有这些工具，提了会误导）；否则只给通用的
 * “拆成更小的多次调用”建议。
 */
function buildOversizedToolCallRecoveryGuidance(allowedTools: readonly string[]): string {
  const hasWorkspaceEditTools = allowedTools.includes('ws_edit')
  const lines = [
    '上一次工具调用因为一次性输出内容过大，在传输中途被截断、没能执行（这是上游模型服务对超长单次输出的限制，不是你的错）。',
    '请把这次操作拆成更小的多次工具调用，每次只处理一部分，不要再一口气输出超大内容。',
  ]
  if (hasWorkspaceEditTools) {
    lines.push(
      '如果是在写/改文件：改动已有文件优先用 replace_text 只写要变的片段；新建或大范围重写先用一次 ws_edit 建出较小骨架（结构/导出签名/占位），再用后续 ws_edit（append_text/insert_text_at_anchor）分几批补全。'
    )
  }
  lines.push('现在就用更小的分批方式重做这次操作。')
  return lines.join('\n')
}

class SoloStreamLoop<
  TContext extends SoloLoopToolContext = SoloLoopToolContext,
  TEvents extends SoloLoopEvents = SoloLoopEvents,
> {
  private readonly log = logRuntime.tag('SoloStreamLoop')
  private readonly loopHistory: AgentLoopHistoryManager<TEvents, TContext>
  /**
   * 整个 SoloStreamLoop 生命周期共享一个 ToolExecutionPolicy，
   * 每轮创建的 ToolExecutor 会复用它而不是重新 `new` 一份；策略本身无状态，共享即可。
   */
  private readonly executionPolicy: ToolExecutionPolicy
  private readonly toolSpaceBootstrapStates = new Map<string, ToolSpaceBootstrapState>()
  private readonly toolAllocators = new Map<string, SessionToolAllocator>()

  constructor(
    /** 处理模型 runtime、错误、max steps 等通用运行时逻辑。 */
    private readonly runtimeHelper: SoloLoopRuntime<TEvents>,
    /** 执行单轮模型调用并维护 assistant/tool 历史。 */
    private readonly turnHelper: SoloLoopTurnRunner<TContext, TEvents>,
    /** history 清洗、fallback、压缩和上下文水位判断。 */
    historyHelper: AgentHistoryHelper,
    /** 构建 system prompt、turn context payload 和上下文片段。 */
    private readonly runContextHelper: SoloLoopRunContext<TContext>,
    /** 用于估算工具 schema 占用并生成 AI SDK tool set。 */
    private readonly toolRegistry: SoloLoopToolRegistry<TContext>,
    /**
     * 可选执行观测 span 端口（D6 端口纪律）。缺省 no-op——无宿主账本装配（headless / web 桥 /
     * 子 Agent QueryLoop）时零观测零付费；装配时本 loop 产 run/turn/model span，并把 turn scope
     * 作 tool span 开启器注入每轮 ToolExecutor。
     */
    private readonly spanScopeFactory: LooseOptional<ExecutionSpanScopeFactory> = null
  ) {
    this.loopHistory = new AgentLoopHistoryManager(
      historyHelper,
      runtimeHelper,
      toolRegistry,
      this.log
    )
    this.executionPolicy = new ToolExecutionPolicy(toolRegistry)
  }

  private getSessionStateKey(sessionId: LooseOptional<string>): string {
    return sessionId ?? '__default__'
  }

  private getToolSpaceBootstrapStateKey(toolContext: TContext): string {
    return this.getSessionStateKey(toolContext.sessionId)
  }

  private getToolSpaceBootstrapState(toolContext: TContext): ToolSpaceBootstrapState {
    return this.toolSpaceBootstrapStates.get(this.getToolSpaceBootstrapStateKey(toolContext)) ?? {}
  }

  private setToolSpaceBootstrapState(toolContext: TContext, state: ToolSpaceBootstrapState): void {
    this.toolSpaceBootstrapStates.set(this.getToolSpaceBootstrapStateKey(toolContext), state)
  }

  private getToolAllocator(toolContext: TContext): SessionToolAllocator {
    const key = this.getSessionStateKey(toolContext.sessionId)
    const existing = this.toolAllocators.get(key)
    if (existing) return existing
    const created = new SessionToolAllocator()
    this.toolAllocators.set(key, created)
    return created
  }

  private sumPreparedToolSchemaChars(
    allowedTools: readonly string[],
    toolSchemaChars?: Readonly<Record<string, number>>
  ): Nullable<number> {
    if (!toolSchemaChars) return null

    return allowedTools.reduce(
      (sum, toolName) => sum + Math.max(0, toolSchemaChars[toolName] ?? 0),
      0
    )
  }

  /** 清理指定会话在 loop 生命周期内缓存的工具空间和分配器状态。 */
  public clearSession(sessionId: string): void {
    const key = this.getSessionStateKey(sessionId)
    this.toolSpaceBootstrapStates.delete(key)
    this.toolAllocators.delete(key)
  }

  /** 运行完整 solo loop，直到完成、失败、被中断、墙钟超时或触达隐藏步数熔断。 */
  public async execute(
    args: ExecuteSoloModeStreamLoopArgs<TContext, TEvents>
  ): Promise<SoloModeStreamLoopResult> {
    let codingSignals = toNullable(args.codingSignals)
    // maxSteps 已移除（不再暴露给用户/模型）。循环跑到模型自主收手、出错、被中断或墙钟超时为止；
    // 另有隐藏步数熔断兜底「快转」：到软上限注入收尾提醒，之后最多再放行
    // AgentTurnCapWindDownMargin 轮工具调用即强制收尾。
    let windDownInjected = false
    let postWindDownTurns = 0
    // 超大工具调用被上游截断的反应式自纠计数；一旦有工具调用成功即清零（按"卡住的这一段"计，不累计全程）。
    let oversizedToolCallRecoveryAttempts = 0
    const finishingGateBlockTracker = createSoloFinishingGateBlockTracker()
    // 观测：一次完整 solo 执行 = 一个 run span 根；缺省端口时为 null（全链 no-op）。
    // 每个 return 分支就近收敛（scope.end 失败隔离且幂等首闭为准，多次调用后续吞掉）。
    const runScope =
      this.spanScopeFactory?.beginRun({
        runId: randomUUID(),
        sessionId: args.toolContext.sessionId?.trim() || 'unknown-session',
        rootInputId: null,
        // 主 Agent = 根 run，无子 Agent 身份/派发来源标注（缺席用 null）。
        agentName: null,
        dispatchSource: null,
      }) ?? null
    for (let turn = 1; ; turn += 1) {
      // TODO[主链路-26]: 一轮模型调用从这里开始；每次循环最多发起一次 LLM 请求，tool result 可能把流程带回下一轮。
      if (args.abortController.signal.aborted) {
        this.runtimeHelper.emitAbort(args.events)
        runScope?.end({ status: 'aborted' })
        return { status: 'aborted' }
      }

      await consumeSoloRuntimeGuidance({
        turn,
        phase: 'turn-start',
        history: args.history,
        consumeGuidance: args.consumeGuidance,
        log: this.log,
      })

      // 环境回合上下文（统一 mid-run 投递点）：后台任务完成/失败、浏览器手动活动、
      // 外部文件变化等新 delta 渲染成 user note 追加（append-only，不进 dynamic system 层，
      // 保护历史前缀缓存），并已在闭包内提交 cursor——与 pre-send chips 恰好一次不重复。
      const turnContextNote = args.consumeTurnContextNote?.()
      if (turnContextNote) {
        args.history.push({ role: 'user', content: turnContextNote })
        this.log.info('turn context note injected at turn start', { turn })
      }

      const windDown = runSoloTurnWindDown({
        turn,
        hardCap: SoloLoopMaxTurnsHardCap,
        history: args.history,
        windDownInjected,
        turnCapDisabled: resolveTurnCapDisabled(args.config),
        log: this.log,
      })
      windDownInjected = windDown.windDownInjected

      codingSignals = await refreshSoloCodingSignalsForTurn({
        currentSignals: codingSignals,
        turn,
        history: args.history,
        refreshCodingSignals: args.refreshCodingSignals,
        events: args.events,
        log: this.log,
      })

      // TODO[主链路-28]: 解析本轮实际使用的 provider/model；这里会走 ModelRuntime -> AgentModelResolver -> ModelAdapterRegistry，并支持 provider fallback/健康状态变化。
      const resolvedRoleRuntime = await this.runtimeHelper.resolveRoleRuntime(args.config, {
        providerRuntimeConfigs: args.systemConfig.providerRuntimeConfigs,
        openRouter: args.systemConfig.openRouter,
      })
      const roleRuntime: SoloLoopRoleRuntime = {
        ...resolvedRoleRuntime,
        modelRequestOptions: resolveSoloTurnModelRequestOptions(
          resolvedRoleRuntime.modelRequestOptions,
          args.config.promptFeatures
        ),
      }
      args.events.emitRuntime(ChatRuntimeEvents.phase('preparing-tools'))
      const contextPhaseDecision = resolveAgentContextPhase({
        turn,
        history: args.history,
        agentSurfaceId: args.config.agentSurfaceId,
        unattended: args.config.unattended,
        goalMode: args.config.goalMode,
        selectedSkillIds: args.config.selectedSkillIds,
        promptFeatures: args.config.promptFeatures,
      })
      const activeWorkspaceSpace =
        args.toolContext.codingSession.getActiveWorkspaceSpace?.() ??
        (args.toolContext.hasWorkspaceRoot()
          ? WorkspaceSpaceKind.Project
          : WorkspaceSpaceKind.System)
      const preparedRunPlan = await prepareSoloRunPlanForTurn({
        turn,
        history: args.history,
        configuredTools: args.config.tools,
        roleAllowedTools: args.resolution.allowedTools,
        skillAllowedToolNames: args.resolution.selectedSkillAllowedTools,
        promptFeatures: args.config.promptFeatures,
        goalMode: args.config.goalMode,
        contextPhase: contextPhaseDecision.phase,
        activeWorkspaceSpace,
        agentSurfaceId: args.config.agentSurfaceId,
        roleRuntime: {
          providerId: roleRuntime.providerId,
          model: roleRuntime.model,
          providerModel: roleRuntime.providerModel,
          contextWindow: roleRuntime.contextWindow,
          modelRequestOptions: roleRuntime.modelRequestOptions,
          runProfilePolicy: roleRuntime.runProfilePolicy,
        },
        toolContext: args.toolContext,
        toolRegistry: this.toolRegistry,
        bootstrapState: this.getToolSpaceBootstrapState(args.toolContext),
        setBootstrapState: (state) => this.setToolSpaceBootstrapState(args.toolContext, state),
        log: this.log,
        toolAllocator: this.getToolAllocator(args.toolContext),
      })
      const {
        resolvedRunProfile,
        runProfile,
        runProfileDefinition,
        runPlan,
        zoneAllocation,
        bootstrapToolChoice,
        enabledToolDescriptors,
        baseAllowedTools,
        protectedTools,
        toolExposure,
        promptBudget,
        toolAllocatorPlan,
        toolSchemaChars,
        promptToolCategories,
      } = preparedRunPlan
      // 工具列表在缺页降级（narrow-tools 档）时可能被收窄，故用 let。
      let allowedTools = preparedRunPlan.allowedTools
      const activeThinkingDepth = runProfileDefinition.defaults.thinkingDepth
      const activeContextWindow = roleRuntime.contextWindow ?? resolvedRunProfile.contextWindow

      // TODO[主链路-27]: 调模型前先构建本轮 system prompt、上下文片段和 step budget，这是本轮请求的主要提示词来源。
      const promptStartedAt = Date.now()
      args.events.emitRuntime(ChatRuntimeEvents.phase('building-prompt'))
      this.log.info('prompt build start', {
        turn,
        historyMessages: args.history.length,
        hasCodingSignals: !!codingSignals,
        runProfile,
      })
      const {
        systemPrompt,
        devEnvironmentContext,
        stableCutoff,
        promptSegments,
        skippedPromptSegments,
        recalledMemories,
      } = await this.runContextHelper.buildPrimaryAgentSystemPrompt({
        chatConfig: args.chatConfig,
        systemConfig: args.systemConfig,
        messages: args.history,
        roleResolution: {
          ...args.resolution,
          allowedTools,
        },
        toolContext: args.toolContext,
        codingSignals,
        thinkingDepth: activeThinkingDepth,
        promptFeatures: args.config.promptFeatures,
        preparedToolCategories: promptToolCategories,
        goalMode: args.config.goalMode,
        runProfile,
        promptBudget,
        contextPhase: contextPhaseDecision.phase,
      })
      const contextUsageOptions = this.loopHistory.buildContextUsageOptions(
        roleRuntime.model,
        args.toolContext,
        allowedTools,
        activeContextWindow,
        toolSchemaChars
      )

      // 语义摘要器：默认复用主对话模型；设置页指定了可用的摘要模型时改用之，否则自动 fallback。
      const semanticSummarize: SemanticHistorySummarizeFn = async (input) =>
        summarizeOlderHistory({
          model: await resolveSummarizerLanguageModel({
            mainModel: () =>
              roleRuntime.provider(roleRuntime.model, {
                ...(roleRuntime.modelRequestOptions ?? {}),
                runtimeContext: {
                  ...(roleRuntime.modelRequestOptions?.runtimeContext ?? {}),
                  sessionId: args.toolContext.sessionId,
                },
              }),
            summarizer: args.systemConfig.contextSummarizer,
            providerRuntimeConfigs: args.systemConfig.providerRuntimeConfigs,
            resolveConfigured: async (target) => {
              const resolved = await this.runtimeHelper.resolveRoleRuntime(target, {
                providerRuntimeConfigs: args.systemConfig.providerRuntimeConfigs,
                openRouter: args.systemConfig.openRouter,
              })
              return {
                ...resolved,
                modelRequestOptions: {
                  ...(resolved.modelRequestOptions ?? {}),
                  runtimeContext: {
                    ...(resolved.modelRequestOptions?.runtimeContext ?? {}),
                    sessionId: args.toolContext.sessionId,
                  },
                },
              }
            },
            log: this.log,
          }),
          olderMessages: input.olderMessages,
          ruleSummary: input.ruleSummary,
          summaryGuidance: input.summaryGuidance,
          targetChars: input.targetChars,
          signal: input.signal,
          modelRequestOptions: roleRuntime.modelRequestOptions,
        })

      const { predictedInputTokens } = await prepareSoloPromptHistory({
        loopHistory: this.loopHistory,
        model: roleRuntime.model,
        systemPrompt,
        history: args.history,
        turn,
        events: args.events,
        contextUsageOptions,
        toolContext: args.toolContext,
        summarize: semanticSummarize,
        signal: args.abortController.signal,
      })
      this.log.info('prompt build end', {
        turn,
        promptSegments: promptSegments.length,
        skippedPromptSegments: skippedPromptSegments.length,
        allowedTools: allowedTools.length,
        droppedTools: toolExposure.droppedTools.length,
        durationMs: Date.now() - promptStartedAt,
      })
      args.abortController.signal.throwIfAborted()

      // turn context 会写入执行图和调试面板，让 UI 知道本轮角色、模型和 prompt 片段。
      const toolSchemaTelemetry = buildSoloToolSchemaTelemetry({
        toolContext: args.toolContext,
        allowedTools,
        estimateCurrentSerializedChars: (_toolContext, tools) =>
          this.sumPreparedToolSchemaChars(tools, toolSchemaChars),
        estimateBaselineSerializedChars: (toolContext, profile, tools) =>
          this.toolRegistry.estimateToolsSerializedCharsForProfile?.(toolContext, profile, tools),
      })
      const turnContextPayload = this.runContextHelper.buildTurnContextPayload({
        turn,
        roleResolution: args.resolution,
        roleRuntimeModel: {
          provider: roleRuntime.providerId,
          model: roleRuntime.model,
          providerModel: toNullable(roleRuntime.providerModel),
          contextWindow: toNullable(roleRuntime.contextWindow),
          resolutionSource: roleRuntime.resolutionSource,
          resolutionTrace: roleRuntime.resolutionTrace,
          fallbackReason: toNullable(roleRuntime.fallbackReason),
        },
        systemPrompt,
        devEnvironmentContext,
        stableCutoff,
        promptSegments,
        skippedPromptSegments,
        recalledMemories,
        history: args.history,
        toolContext: args.toolContext,
        allowedTools,
        contextPhaseTelemetry: {
          phase: contextPhaseDecision.phase,
          reason: contextPhaseDecision.reason,
          systemPromptChars: systemPrompt.length,
          allowedToolCount: allowedTools.length,
          toolSchemaChars: toolSchemaTelemetry?.currentSerializedChars ?? 0,
          estimatedToolSchemaTokens: toolSchemaTelemetry?.currentEstimatedTokens ?? 0,
        },
        toolSchemaTelemetry,
        runProfileTelemetry: buildSoloRunProfileTelemetry({
          profile: runProfile,
          reason: resolvedRunProfile.reason,
          contextWindow: toNullable(activeContextWindow),
          maxToolCount: toolExposure.maxToolCount,
          maxSystemPromptChars: runProfileDefinition.budget.maxSystemPromptChars,
          baseAllowedToolCount: baseAllowedTools.length,
          exposedToolCount: allowedTools.length,
          droppedTools: toolExposure.droppedTools,
          systemPromptChars: systemPrompt.length,
          skippedPromptSegments,
        }),
        toolAllocatorTelemetry: buildSoloToolAllocatorTelemetry(
          toolAllocatorPlan,
          args.toolContext.codingSession.getToolLayerTelemetryMetrics?.(turn)
        ),
        turnPlanningTelemetry: toNullable(
          args.toolContext.codingSession.getLastTurnPlanningTelemetry?.()
        ),
      })
      args.events.emitTurnContext({
        ...turnContextPayload,
        controlPlaneLedger: runPlan.ledger,
      })
      args.events.emitRuntime(ChatRuntimeEvents.turnStart(turn))
      this.log.debug('turn start', { turn })

      // 观测：本轮 = turn span（run 的子）；provider 请求 = model span（turn 的子，usage 收敛在此 —— D5
      // 确定 turn，无 null turn）。turn scope 兼作 tool span 开启器注入本轮 ToolExecutor（缺省 no-op）。
      const turnScope: Nullable<TurnSpanScope> =
        runScope?.beginTurn({ turn, roleId: args.resolution.id, model: roleRuntime.model }) ?? null
      const modelSpan: Nullable<ModelSpanHandle> =
        turnScope?.beginModelSpan({
          provider: roleRuntime.providerId,
          model: roleRuntime.model,
          requestFingerprint: null,
        }) ?? null

      // ToolExecutor 在单轮内收集并执行 tool calls；每轮新建，避免跨轮状态污染。
      // 注入 loop 级共享的 ExecutionPolicy，避免每轮多 new 一个无状态策略对象。
      let executor = new ToolExecutor(args.toolContext, args.events, this.executionPolicy, {
        toolSpanOpener: toOptional(turnScope),
      })
      try {
        const recoveredTurn = await executeSoloStreamTurnWithContextRecovery({
          turn,
          recovery: runPlan.recovery,
          abortSignal: args.abortController.signal,
          initialExecutor: executor,
          createExecutor: () =>
            new ToolExecutor(args.toolContext, args.events, this.executionPolicy, {
              toolSpanOpener: toOptional(turnScope),
            }),
          executeStreamTurn: ({ executor: turnExecutor }) =>
            // TODO[主链路-30]: 进入单轮流式调用；executeStreamTurn 内部会通过统一请求层发起请求。
            // 缺页兜底由 executeSoloStreamTurnWithContextRecovery 负责，不计入对外步数。
            this.turnHelper.executeStreamTurn({
              provider: roleRuntime.provider,
              model: roleRuntime.model,
              modelRequestOptions: roleRuntime.modelRequestOptions,
              systemPrompt,
              stableCutoff,
              history: args.history,
              reasoningLanguage: args.systemConfig.reasoningLanguage,
              contextWindow: roleRuntime.contextWindow,
              contextUsageOptions,
              toolContext: args.toolContext,
              allowTools: allowedTools,
              toolSchemaChars,
              toolChoice: toOptional(bootstrapToolChoice),
              executor: turnExecutor,
              events: args.events,
              abortSignal: args.abortController.signal,
              turn,
            }),
          applyDegradeAction: (action) =>
            applySoloContextDegradeAction(action, {
              loopHistory: this.loopHistory,
              toolRegistry: this.toolRegistry,
              log: this.log,
              roleRuntime,
              systemPrompt,
              history: args.history,
              turn,
              events: args.events,
              contextUsageOptions,
              baseAllowedTools,
              protectedTools,
              enabledToolDescriptors,
              zoneAllocation,
              toolContext: args.toolContext,
              currentAllowedTools: allowedTools,
              summarize: semanticSummarize,
              signal: args.abortController.signal,
              onToolsNarrowed: (next) => {
                allowedTools = next
              },
            }),
          log: this.log,
        })
        const turnResult = recoveredTurn.turnResult
        executor = recoveredTurn.executor
        // 观测：provider 回合收敛 —— usage 挂在本确定 turn 的 model span（D5，消 C2 的 turn:null）。
        // 富化字段（outputTokens/costUsd/finishReason/requestFingerprint）由 StreamTurnResult 从供应方
        // 回合的 stream diagnostics + 请求指纹回传（#37 阶段 C 片 1，与 inputTokens 同源同通道）。
        modelSpan?.end({
          status: 'ok',
          finishReason: toNullable(turnResult.finishReason),
          tokensIn: toNullable(turnResult.inputTokens),
          tokensOut: toNullable(turnResult.outputTokens),
          costUsd: toNullable(turnResult.costUsd),
          requestFingerprint: toNullable(turnResult.requestFingerprint),
        })
        // D3：本回合重内容（系统提示词全文/promptSegments/recalledMemories）落 prompt 审计侧信道，
        // 靠 requestFingerprint 关联回本 model span（缺省无 sidecar 时 no-op；绝不进会话账本）。
        turnScope?.recordPromptAudit({
          requestFingerprint: toNullable(turnResult.requestFingerprint),
          systemPrompt,
          promptSegments,
          skippedPromptSegments,
          recalledMemories: recalledMemories ?? [],
        })
        turnScope?.end({ status: 'ok' })
        // MMU 反馈：用供应方真实输入 token 校准本模型的估算系数。
        this.loopHistory.recordActualUsage(
          roleRuntime.model,
          predictedInputTokens,
          toNullable(turnResult.inputTokens)
        )
        if (turnResult.hasToolUse) {
          resetSoloFinishingGateBlockTracker(finishingGateBlockTracker)
          oversizedToolCallRecoveryAttempts = 0
          const toolUseContinuation = await runSoloToolUseContinuation({
            turn,
            history: args.history,
            executor,
            bootstrapToolChoice,
            getBootstrapState: () => this.getToolSpaceBootstrapState(args.toolContext),
            setBootstrapState: (state) => this.setToolSpaceBootstrapState(args.toolContext, state),
            appendToolResultsToHistory: (history, turnExecutor) =>
              this.turnHelper.appendToolResultsToHistory(history, turnExecutor),
            toolContext: args.toolContext,
            tickLoopReminders,
            windDownInjected,
            postWindDownTurns,
            hardCap: SoloLoopMaxTurnsHardCap,
            turnCapDisabled: resolveTurnCapDisabled(args.config),
            events: args.events,
            log: this.log,
          })
          postWindDownTurns = toolUseContinuation.postWindDownTurns
          if (toolUseContinuation.status === 'completed') {
            runScope?.end({ status: 'ok' })
            return { status: 'completed' }
          }
          continue
        }

        const bootstrapFallback = runSoloToolSpaceBootstrapFallback({
          turn,
          history: args.history,
          bootstrapToolChoice,
          internalReminders: runPlan.prompt.internalReminders,
          ignoredToolChoice: runPlan.recovery.ignoredToolChoice,
          getBootstrapState: () => this.getToolSpaceBootstrapState(args.toolContext),
          events: args.events,
          log: this.log,
        })
        if (bootstrapFallback.status === 'continue') {
          continue
        }

        const finishingGate = await runSoloFinishingGate<TContext, TEvents>({
          turn,
          history: args.history,
          toolContext: args.toolContext,
          events: args.events,
          abortSignal: args.abortController.signal,
          emitAbort: () => this.runtimeHelper.emitAbort(args.events),
          tickLoopReminders,
          runAutomaticVerification,
          consumeGuidance: args.consumeGuidance,
          // 显式 goalMode 与模型通过 create_goal 自主建立的目标都进入同一收尾门。
          // 非 goal 普通任务没有目标时把 missing 视为无需门控，避免被强迫创建目标。
          goalMode: true,
          inspectGoalState: async () => {
            const state = await inspectSoloGoalState(args.toolContext)
            if (isTrue(args.config.goalMode) || state.exists) return state
            return { ...state, terminal: true }
          },
          recordGoalCompletionAttempt: () => recordSoloGoalCompletionAttempt(args.toolContext),
          finishingGateBlockTracker,
          log: this.log,
        })
        if (finishingGate.status === 'continue') {
          continue
        }
        if (finishingGate.status === 'error') {
          await recordSoloGoalBlockedTerminal(args.toolContext)
        }
        // 隐式等待：模型想收尾，但本会话还有后台子 agent 在跑 → 不结束对话，阻塞等它们完成再继续。
        // 下一轮 turn-start 由 consumeTurnContextNote 把完成结果注入历史，模型据此续作/收口。
        if (finishingGate.status === 'completed' && args.awaitPendingBackgroundJobs) {
          const waitedForPending = await args.awaitPendingBackgroundJobs()
          if (waitedForPending) {
            this.log.info('implicit wait for pending background sub-agents before finishing', {
              turn,
            })
            continue
          }
        }
        runScope?.end({
          status:
            finishingGate.status === 'completed'
              ? 'ok'
              : finishingGate.status === 'aborted'
                ? 'aborted'
                : 'error',
        })
        return { status: finishingGate.status }
      } catch (error) {
        // 观测：本轮 provider 回合出错收敛（幂等——try 内已 ok 收敛则此处吞掉）。
        // 出错路径无 turnResult 富化，指标一律 null（§12.6 缺席值单一）。
        modelSpan?.end({
          status: 'error',
          finishReason: null,
          tokensIn: null,
          tokensOut: null,
          costUsd: null,
          requestFingerprint: null,
        })
        turnScope?.end({ status: 'error' })
        // 反应式自纠：超大工具调用输出被上游 serving 层截断（MODEL_STREAM_INTERRUPTED）时，
        // 不把整条消息判死——注入一条纠正提示引导模型改用定点/分批编辑，continue 重试本轮。
        // 有限次兜底避免上游持续抽风时死循环；仍在中止信号下则不重试。
        if (
          AppError.from(error).code === 'MODEL_STREAM_INTERRUPTED' &&
          !args.abortController.signal.aborted &&
          oversizedToolCallRecoveryAttempts < SoloOversizedToolCallRecoveryMaxAttempts
        ) {
          oversizedToolCallRecoveryAttempts += 1
          args.history.push(
            createInternalFollowUpMessage(
              buildOversizedToolCallRecoveryGuidance(args.resolution.allowedTools)
            )
          )
          this.log.warn(
            'oversized tool-call output truncated upstream; injecting recovery guidance and retrying',
            {
              turn,
              attempt: oversizedToolCallRecoveryAttempts,
            }
          )
          args.events.emitRuntime(ChatRuntimeEvents.turnEnd(turn))
          continue
        }
        // runtimeHelper 会区分 abort、network、provider 等错误并发出合适事件。
        this.runtimeHelper.handleStreamError(
          error,
          turn,
          args.abortController.signal,
          args.events,
          this.log
        )
        if (!args.abortController.signal.aborted) {
          await recordSoloGoalBlockedTerminal(args.toolContext)
        }
        // 错误分支也必须 emit turnEnd，否则 UI 上对应轮次会一直停在“进行中”，
        // ChatRuntime 的 turnStart/turnEnd 计数也无法收敛。
        args.events.emitRuntime(ChatRuntimeEvents.turnEnd(turn))
        runScope?.end({ status: 'error' })
        return { status: 'error' }
      }
    }
  }
}

function resolveTurnCapDisabled(_config: Pick<AgentConfig, 'goalMode'>): boolean {
  return false
}

function isSoloGoalArtifact(artifact: ActiveContextArtifact): boolean {
  return artifact.kind === 'requirement' && isTrue(artifact.metadata?.goal)
}

function readSoloGoalStatus(artifact: ActiveContextArtifact): SoloGoalLifecycleStatus {
  const status = artifact.metadata?.goalStatus
  if (
    status === 'complete' ||
    status === 'blocked' ||
    status === 'active' ||
    status === 'paused' ||
    status === 'cancelled' ||
    status === 'removed'
  )
    return status
  if (artifact.status === 'archived') return 'removed'
  return artifact.status === 'completed' ? 'complete' : 'active'
}

function readSoloGoalBlockedAuditTurns(artifact: ActiveContextArtifact): number {
  const turns = artifact.metadata?.blockedAuditTurns
  return Number.isFinite(turns) ? Math.max(0, Math.floor(Number(turns))) : 1
}

function findSoloCurrentGoalArtifact(
  artifacts: readonly ActiveContextArtifact[]
): Nullable<ActiveContextArtifact> {
  const goals = artifacts
    .filter(isSoloGoalArtifact)
    .filter((artifact) => artifact.status !== 'archived')
    .sort((left, right) => right.updatedAt - left.updatedAt)

  return toNullable(
    goals.find((artifact) => {
      const status = readSoloGoalStatus(artifact)
      return status === 'active' || status === 'paused'
    }) ?? goals[0]
  )
}

async function inspectSoloGoalState(
  toolContext: Pick<SoloLoopToolContext, 'activeContext'>
): Promise<SoloGoalFinishingState> {
  const artifacts = await toolContext.activeContext.listActiveContextArtifacts({
    status: 'all',
    kinds: ['requirement'],
  })
  const goal = findSoloCurrentGoalArtifact(artifacts)
  if (!goal)
    return {
      exists: false,
      terminal: false,
      status: 'missing',
    }

  const status = readSoloGoalStatus(goal)
  return {
    exists: true,
    terminal:
      status === 'complete' ||
      status === 'blocked' ||
      status === 'paused' ||
      status === 'cancelled' ||
      status === 'removed',
    status:
      status === 'paused' || status === 'cancelled' || status === 'removed' ? 'blocked' : status,
    objective: goal.content,
    blockedAuditTurns: readSoloGoalBlockedAuditTurns(goal),
  }
}

async function recordSoloGoalCompletionAttempt(
  toolContext: Pick<SoloLoopToolContext, 'activeContext'>
): Promise<void> {
  const artifacts = await toolContext.activeContext.listActiveContextArtifacts({
    status: 'all',
    kinds: ['requirement'],
  })
  const goal = findSoloCurrentGoalArtifact(artifacts)
  if (!goal || readSoloGoalStatus(goal) !== 'active') return

  await toolContext.activeContext.upsertActiveContextArtifact({
    id: goal.id,
    kind: 'requirement',
    scope: goal.scope,
    status: 'active',
    workspaceRoot: goal.workspaceRoot,
    title: goal.title,
    content: goal.content,
    sourceMessageId: goal.sourceMessageId,
    metadata: {
      ...(goal.metadata ?? {}),
      goal: true,
      goalStatus: 'active',
      blockedAuditTurns: readSoloGoalBlockedAuditTurns(goal) + 1,
    },
  })
}

async function recordSoloGoalBlockedTerminal(
  toolContext: Pick<SoloLoopToolContext, 'activeContext'>
): Promise<void> {
  const artifacts = await toolContext.activeContext.listActiveContextArtifacts({
    status: 'all',
    kinds: ['requirement'],
  })
  const goal = findSoloCurrentGoalArtifact(artifacts)
  if (!goal || readSoloGoalStatus(goal) !== 'active') return

  await toolContext.activeContext.upsertActiveContextArtifact({
    id: goal.id,
    kind: 'requirement',
    scope: goal.scope,
    status: 'completed',
    workspaceRoot: goal.workspaceRoot,
    title: goal.title,
    content: goal.content,
    sourceMessageId: goal.sourceMessageId,
    metadata: {
      ...(goal.metadata ?? {}),
      goal: true,
      goalStatus: 'blocked',
      blockedAuditTurns: Math.max(3, readSoloGoalBlockedAuditTurns(goal)),
      terminalAt: Date.now(),
      blockedAt: Date.now(),
    },
  })
}

export { SoloStreamLoop }
export { SoloStreamLoop as AgentSoloModeStreamLoop }
export type {
  ExecuteSoloModeStreamLoopArgs,
  SoloLoopEvents,
  SoloLoopRoleRuntime,
  SoloLoopRunContext,
  SoloLoopRuntime,
  SoloLoopToolContext,
  SoloLoopToolRegistry,
  SoloLoopTurnRunner,
  SoloModeStreamLoopResult,
}
