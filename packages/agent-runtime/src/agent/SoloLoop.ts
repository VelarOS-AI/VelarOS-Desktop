import type { ModelMessage } from 'ai'

import { SoloLoopMaxTurnsHardCap } from '@velaros/core/constants/subAgent'
import { logRuntime, type ScopedLog } from '@velaros/core/logger'
import type {
  AgentConfig,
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
  ToolSurfaceProfileId,
} from '@velaros/core/types'
import { ChatRuntimeEvents } from '@velaros/core/types'

import {
  type AutoVerificationEvents,
  type AutoVerificationToolContext,
  runAutomaticVerification,
  tickLoopReminders,
} from '../coding'
import {
  ToolExecutionPolicy,
  type ToolExecutionPolicyContext,
  type ToolExecutionPolicyRegistry,
  ToolExecutor,
  type ToolExecutorEvents,
} from '../tools'

import type { CodingContextSignals } from './CodingContext'
import {
  ModelToolAllocatorAdvisor,
  SessionToolAllocator,
  type SessionToolAllocatorPlan,
  type ToolAllocatorAdvisorInput,
  type ToolAllocatorAdvisorResult,
  type ToolAllocatorRequest,
} from './control-plane'
import { resolveSummarizerLanguageModel, summarizeOlderHistory } from './ContextSemanticSummarizer'
import type { AgentHistoryHelper, AgentTurnToolExecutor } from './history'
import {
  AgentLoopHistoryManager,
  type AgentLoopRuntime,
  type AgentLoopToolRegistry,
  type SemanticHistorySummarizeFn,
} from './LoopHistory'
import type { AgentRoleResolution } from './RoleTypes'
import { refreshSoloCodingSignalsForTurn } from './SoloCodingSignalsRefresher'
import { applySoloContextDegradeAction } from './SoloContextDegradeActionExecutor'
import { executeSoloStreamTurnWithContextRecovery } from './SoloContextOverflowTurnRunner'
import { runSoloFinishingGate } from './SoloFinishingGate'
import {
  buildSoloRunProfileTelemetry,
  buildSoloToolAllocatorTelemetry,
  buildSoloToolSchemaTelemetry,
} from './SoloLoopTelemetryBuilder'
import { prepareSoloPromptHistory } from './SoloPromptHistoryPreparer'
import { prepareSoloRunPlanForTurn } from './SoloRunPlanPreparer'
import type { PromptStatePreparedToolCategories } from './PromptState'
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
  contextWindow?: number
  modelRequestOptions?: ModelRequestOptions
  runProfilePolicy?: RunProfileRuntimePolicy
  resolutionSource: 'provider-pool' | 'chat-config'
  resolutionTrace: Array<{
    provider: ChatProviderId
    model: string
    status: 'selected' | 'skipped'
    reason?: LooseOptional<string>
  }>
  fallbackReason?: LooseOptional<string>
}

interface SoloLoopToolAllocatorRuntimeAdvisor {
  configure(runtime: {
    model: ReturnType<SoloLoopRoleRuntime['provider']>
    abortSignal?: AbortSignal
  }): void
  advise(
    input: ToolAllocatorAdvisorInput
  ): ToolAllocatorAdvisorResult | Promise<ToolAllocatorAdvisorResult>
}

type SoloLoopToolAllocatorAdvisorFactory = (
  sessionKey: string
) => SoloLoopToolAllocatorRuntimeAdvisor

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
      setUsableContextWindowTokens?: (tokens: Nullable<number>) => void
      getLastTurnPlanningTelemetry?: () => StreamTurnContextPayload['turnPlanningTelemetry']
      collectNewlyEvictedPagedInTools?: (evictedToolNames: readonly string[]) => string[]
    }
    hasWorkspaceRoot: () => boolean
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
      'provider' | 'model' | 'apiKey' | 'baseURL' | 'thinkingDepth' | 'runProfile'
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
      contextWindow?: LooseOptional<number>
      resolutionSource: 'provider-pool' | 'chat-config'
      resolutionTrace: Array<{
        provider: ChatProviderId
        model: string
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
  /** 向 UI 输出 agent/state/debug 事件的总线。 */
  events: TEvents
}

type SoloModeStreamLoopResult = { status: 'completed' } | { status: 'aborted' | 'error' }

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
  private readonly toolAllocatorAdvisors = new Map<string, SoloLoopToolAllocatorRuntimeAdvisor>()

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
    /** 为每个会话创建独立工具分配 advisor；测试可注入假实现，生产默认走模型调用。 */
    private readonly createToolAllocatorAdvisor: SoloLoopToolAllocatorAdvisorFactory = () =>
      new ModelToolAllocatorAdvisor()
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

  private getToolAllocatorAdvisor(toolContext: TContext): SoloLoopToolAllocatorRuntimeAdvisor {
    const key = this.getSessionStateKey(toolContext.sessionId)
    const existing = this.toolAllocatorAdvisors.get(key)
    if (existing) return existing
    const created = this.createToolAllocatorAdvisor(key)
    this.toolAllocatorAdvisors.set(key, created)
    return created
  }

  private getToolAllocator(toolContext: TContext): SessionToolAllocator {
    const key = this.getSessionStateKey(toolContext.sessionId)
    const existing = this.toolAllocators.get(key)
    if (existing) return existing
    const advisor = this.getToolAllocatorAdvisor(toolContext)
    const created = new SessionToolAllocator({
      advisor: (input) => advisor.advise(input),
    })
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
    this.toolAllocatorAdvisors.delete(key)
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
    for (let turn = 1; ; turn += 1) {
      // TODO[主链路-26]: 一轮模型调用从这里开始；每次循环最多发起一次 LLM 请求，tool result 可能把流程带回下一轮。
      if (args.abortController.signal.aborted) {
        this.runtimeHelper.emitAbort(args.events)
        return { status: 'aborted' }
      }

      await consumeSoloRuntimeGuidance({
        turn,
        phase: 'turn-start',
        history: args.history,
        consumeGuidance: args.consumeGuidance,
        log: this.log,
      })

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
      const roleRuntime = await this.runtimeHelper.resolveRoleRuntime(args.config, {
        providerRuntimeConfigs: args.systemConfig.providerRuntimeConfigs,
        openRouter: args.systemConfig.openRouter,
      })
      args.events.emitRuntime(ChatRuntimeEvents.phase('preparing-tools'))
      this.getToolAllocatorAdvisor(args.toolContext).configure({
        model: roleRuntime.provider(roleRuntime.model, roleRuntime.modelRequestOptions),
        abortSignal: args.abortController.signal,
      })
      const preparedRunPlan = await prepareSoloRunPlanForTurn({
        turn,
        history: args.history,
        configuredTools: args.config.tools,
        roleAllowedTools: args.resolution.allowedTools,
        roleRuntime: {
          providerId: roleRuntime.providerId,
          model: roleRuntime.model,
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
      const activeContextWindow =
        roleRuntime.contextWindow ?? resolvedRunProfile.contextWindow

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
              roleRuntime.provider(roleRuntime.model, roleRuntime.modelRequestOptions),
            summarizer: args.systemConfig.contextSummarizer,
            providerRuntimeConfigs: args.systemConfig.providerRuntimeConfigs,
            resolveConfigured: (target) =>
              this.runtimeHelper.resolveRoleRuntime(target, {
                providerRuntimeConfigs: args.systemConfig.providerRuntimeConfigs,
                openRouter: args.systemConfig.openRouter,
              }),
            log: this.log,
          }),
          olderMessages: input.olderMessages,
          ruleSummary: input.ruleSummary,
          targetChars: input.targetChars,
          signal: input.signal,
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

      // turn context 会写入执行图和调试面板，让 UI 知道本轮角色、模型和 prompt 片段。
      const turnContextPayload = this.runContextHelper.buildTurnContextPayload({
        turn,
        roleResolution: args.resolution,
        roleRuntimeModel: {
          provider: roleRuntime.providerId,
          model: roleRuntime.model,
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
        toolSchemaTelemetry: buildSoloToolSchemaTelemetry({
          toolContext: args.toolContext,
          allowedTools,
          estimateCurrentSerializedChars: (_toolContext, tools) =>
            this.sumPreparedToolSchemaChars(tools, toolSchemaChars),
          estimateBaselineSerializedChars: (toolContext, profile, tools) =>
            this.toolRegistry.estimateToolsSerializedCharsForProfile?.(toolContext, profile, tools),
        }),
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
        toolAllocatorTelemetry: buildSoloToolAllocatorTelemetry(toolAllocatorPlan),
        turnPlanningTelemetry:
          args.toolContext.codingSession.getLastTurnPlanningTelemetry?.() ?? null,
      })
      args.events.emitTurnContext({
        ...turnContextPayload,
        controlPlaneLedger: runPlan.ledger,
      })
      args.events.emitRuntime(ChatRuntimeEvents.turnStart(turn))
      this.log.debug('turn start', { turn })

      // ToolExecutor 在单轮内收集并执行 tool calls；每轮新建，避免跨轮状态污染。
      // 注入 loop 级共享的 ExecutionPolicy，避免每轮多 new 一个无状态策略对象。
      let executor = new ToolExecutor(args.toolContext, args.events, this.executionPolicy)
      try {
        const recoveredTurn = await executeSoloStreamTurnWithContextRecovery({
          turn,
          recovery: runPlan.recovery,
          abortSignal: args.abortController.signal,
          initialExecutor: executor,
          createExecutor: () => new ToolExecutor(args.toolContext, args.events, this.executionPolicy),
          executeStreamTurn: ({ executor: turnExecutor }) =>
            // TODO[主链路-30]: 进入单轮流式调用；executeStreamTurn 内部会调用 AI SDK streamText。
            // 缺页兜底由 executeSoloStreamTurnWithContextRecovery 负责，不计入对外步数。
            this.turnHelper.executeStreamTurn({
              provider: roleRuntime.provider,
              model: roleRuntime.model,
              modelRequestOptions: roleRuntime.modelRequestOptions,
              systemPrompt,
              stableCutoff,
              history: args.history,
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
        // MMU 反馈：用供应方真实输入 token 校准本模型的估算系数。
        this.loopHistory.recordActualUsage(
          roleRuntime.model,
          predictedInputTokens,
          toNullable(turnResult.inputTokens)
        )
        if (turnResult.hasToolUse) {
          const toolUseContinuation = await runSoloToolUseContinuation({
            turn,
            history: args.history,
            executor,
            bootstrapToolChoice,
            getBootstrapState: () => this.getToolSpaceBootstrapState(args.toolContext),
            setBootstrapState: (state) => this.setToolSpaceBootstrapState(args.toolContext, state),
            appendToolResultsToHistory: (history, turnExecutor) =>
              this.turnHelper.appendToolResultsToHistory(history, turnExecutor),
            autoVerificationMode: args.systemConfig.autoVerificationMode,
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
          if (toolUseContinuation.status === 'completed') return { status: 'completed' }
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
          autoVerificationMode: args.systemConfig.autoVerificationMode,
          toolContext: args.toolContext,
          events: args.events,
          abortSignal: args.abortController.signal,
          emitAbort: () => this.runtimeHelper.emitAbort(args.events),
          tickLoopReminders,
          runAutomaticVerification,
          consumeGuidance: args.consumeGuidance,
          log: this.log,
        })
        if (finishingGate.status === 'continue') {
          continue
        }
        return { status: finishingGate.status }
      } catch (error) {
        // runtimeHelper 会区分 abort、network、provider 等错误并发出合适事件。
        this.runtimeHelper.handleStreamError(
          error,
          turn,
          args.abortController.signal,
          args.events,
          this.log
        )
        // 错误分支也必须 emit turnEnd，否则 UI 上对应轮次会一直停在“进行中”，
        // ChatRuntime 的 turnStart/turnEnd 计数也无法收敛。
        args.events.emitRuntime(ChatRuntimeEvents.turnEnd(turn))
        return { status: 'error' }
      }
    }
  }

}

function resolveTurnCapDisabled(_config: Pick<AgentConfig, 'goalMode'>): boolean {
  return false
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
