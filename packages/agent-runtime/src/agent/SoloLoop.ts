import type { ModelMessage } from 'ai'

import { resolveModelContextWindow } from '@velaros/core/constants/chat'
import {
  AgentTurnCapWindDownMargin,
  SoloLoopMaxTurnsHardCap,
} from '@velaros/core/constants/subAgent'
import { expandWorkspaceBundleInCategoryList } from '@velaros/core/constants/toolCategories'
import { WorkspaceKernelToolNames } from '@velaros/core/constants/workspaceToolNames'
import { logRuntime, type ScopedLog } from '@velaros/core/logger'
import type {
  AgentConfig,
  ChatConfig,
  ChatProviderId,
  ModelRequestOptions,
  PromptSegmentTrace,
  RunProfileId,
  SkippedPromptSegmentTrace,
  StreamTurnContextPayload,
  SystemConfig,
  ToolCategoryId,
  ToolDescriptor,
  ToolSchemaTelemetryPayload,
  ToolSurfaceProfileId,
} from '@velaros/core/types'
import { ChatRuntimeEvents } from '@velaros/core/types'
import type { EstimateContextUsageOptions } from '@velaros/core/utils/contextUsage'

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
import { type ContextMemoryBudgetAllocation, ContextMemoryBudgetGovernor } from './context'
import { type ContextDegradeAction, resolveContextDegradeAction } from './ContextDegradeLadder'
import { resolveSummarizerLanguageModel, summarizeOlderHistory } from './ContextSemanticSummarizer'
import {
  type AgentHistoryHelper,
  type AgentTurnToolExecutor,
  createInternalFollowUpMessage,
} from './history'
import {
  AgentLoopHistoryManager,
  type AgentLoopRuntime,
  type AgentLoopToolRegistry,
  type SemanticHistorySummarizeFn,
} from './LoopHistory'
import { resolveSoloLoopTools } from './LoopRuntime'
import { isContextOverflowError } from './retry'
import type { AgentRoleResolution } from './RoleTypes'
import {
  applyRunProfileToolExposure,
  resolveRunProfileForRuntime,
  RunProfileDefinitions,
} from './RunProfile'
import type {
  ExecuteStreamTurnArgs,
  StreamTurnEvents,
  StreamTurnProvider,
  StreamTurnResult,
  StreamTurnToolContext,
} from './StreamTurn'
import {
  markToolSpaceBootstrapDiscoverySatisfied,
  planToolSpaceBootstrap,
  type ToolSpaceBootstrapState,
} from './ToolSpaceBootstrapPlanner'

// 每隔多少轮触发一次 codingSignals 刷新。3 在“吐槽信号过期”和“重复 IO”之间的折中：
// 一轮工具调用通常会动几个文件，3 轮内重新收集一次足以反映最新工作区/记忆状态。
const CodingSignalsRefreshIntervalTurns = 3
const WorkspaceExecuteCommandToolName = 'velaros_workspace_run_command'
const WorkspaceCoreProtectedToolNames = new Set<string>([
  WorkspaceKernelToolNames.status,
  WorkspaceKernelToolNames.read,
  WorkspaceKernelToolNames.stat,
  WorkspaceKernelToolNames.search,
  WorkspaceKernelToolNames.listFiles,
  WorkspaceKernelToolNames.diff,
  WorkspaceKernelToolNames.prepareEdit,
  WorkspaceKernelToolNames.commitEdit,
  WorkspaceKernelToolNames.applyEdit,
  WorkspaceKernelToolNames.validate,
  WorkspaceExecuteCommandToolName,
])

interface SoloLoopToolCategory<TTool extends { name: string } = { name: string }> {
  category: { id: ToolCategoryId }
  tools: TTool[]
}

type SoloLoopProtectedToolCategory = SoloLoopToolCategory

interface ResolveSoloLoopProtectedToolsArgs {
  enabledToolCategories: SoloLoopProtectedToolCategory[]
  budgetOverrideToolCategories: ReadonlySet<ToolCategoryId> | readonly ToolCategoryId[]
  budgetOverrideToolNames: readonly string[]
}

interface ResolveSoloLoopToolCategoriesForExposureArgs<TTool extends { name: string }> {
  visibleEnabledToolCategories: Array<SoloLoopToolCategory<TTool>>
  runtimeToolCategories: Array<SoloLoopToolCategory<TTool>>
  enabledToolCategoryIds: readonly ToolCategoryId[]
  budgetOverrideToolCategories: ReadonlySet<ToolCategoryId> | readonly ToolCategoryId[]
}

function mergeSoloLoopToolCategory<TTool extends { name: string }>(
  target: Map<ToolCategoryId, SoloLoopToolCategory<TTool>>,
  entry: SoloLoopToolCategory<TTool>
): void {
  const existing = target.get(entry.category.id)
  if (!existing) {
    target.set(entry.category.id, {
      category: entry.category,
      tools: [...entry.tools],
    })
    return
  }

  const existingToolNames = new Set(existing.tools.map((tool) => tool.name))
  for (const tool of entry.tools) {
    if (!existingToolNames.has(tool.name)) {
      existing.tools.push(tool)
      existingToolNames.add(tool.name)
    }
  }
}

function resolveSoloLoopToolCategoriesForExposure<TTool extends { name: string }>({
  visibleEnabledToolCategories,
  runtimeToolCategories,
  enabledToolCategoryIds,
  budgetOverrideToolCategories,
}: ResolveSoloLoopToolCategoriesForExposureArgs<TTool>): Array<SoloLoopToolCategory<TTool>> {
  const merged = new Map<ToolCategoryId, SoloLoopToolCategory<TTool>>()
  const budgetOverrideCategoryIds =
    budgetOverrideToolCategories instanceof Set
      ? [...budgetOverrideToolCategories]
      : [...budgetOverrideToolCategories]
  const recoverableCategoryIds = new Set(
    expandWorkspaceBundleInCategoryList([...enabledToolCategoryIds, ...budgetOverrideCategoryIds])
  )

  for (const entry of visibleEnabledToolCategories) {
    mergeSoloLoopToolCategory(merged, entry)
  }

  for (const entry of runtimeToolCategories) {
    if (recoverableCategoryIds.has(entry.category.id)) {
      mergeSoloLoopToolCategory(merged, entry)
    }
  }

  return [...merged.values()]
}

function resolveSoloLoopProtectedTools({
  enabledToolCategories,
  budgetOverrideToolCategories,
  budgetOverrideToolNames,
}: ResolveSoloLoopProtectedToolsArgs): string[] {
  const protectedTools = new Set<string>()
  const budgetOverrideCategorySet =
    budgetOverrideToolCategories instanceof Set
      ? budgetOverrideToolCategories
      : new Set<ToolCategoryId>(budgetOverrideToolCategories)
  const enabledToolNames = new Set(
    enabledToolCategories.flatMap((entry) => entry.tools.map((tool) => tool.name))
  )
  const workspaceEnabled = enabledToolCategories.some((entry) =>
    entry.category.id.startsWith('workspace-')
  )

  for (const entry of enabledToolCategories) {
    if (!budgetOverrideCategorySet.has(entry.category.id)) {
      continue
    }

    for (const tool of entry.tools) {
      protectedTools.add(tool.name)
    }
  }

  if (workspaceEnabled) {
    for (const toolName of WorkspaceCoreProtectedToolNames) {
      if (enabledToolNames.has(toolName)) {
        protectedTools.add(toolName)
      }
    }
  }

  for (const toolName of budgetOverrideToolNames) {
    protectedTools.add(toolName)
  }

  return [...protectedTools]
}

interface SoloLoopRoleRuntime {
  provider: StreamTurnProvider
  providerId: ChatProviderId
  model: string
  contextWindow?: number
  modelRequestOptions?: ModelRequestOptions
  resolutionSource: 'provider-pool' | 'chat-config'
  resolutionTrace: Array<{
    provider: ChatProviderId
    model: string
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
      getEnabledToolCategories: () => ToolCategoryId[]
      getBudgetOverrideToolCategories: () => ToolCategoryId[]
      getBudgetOverrideToolNames: () => string[]
      isToolCategoryAllowed: (category: ToolCategoryId) => boolean
      getToolUsageScores?: () => Readonly<Record<string, number>>
      setUsableContextWindowTokens?: (tokens: Nullable<number>) => void
      collectNewlyEvictedPagedInTools?: (evictedToolNames: readonly string[]) => string[]
    }
    hasWorkspaceRoot: () => boolean
    getCurrentVisibleToolNames: () => string[]
    setCurrentVisibleToolNames: (toolNames: string[]) => void
    listToolCategories(scope?: 'enabled' | 'all' | 'system-enabled'): Array<{
      category: { id: ToolCategoryId }
      tools: ToolDescriptor[]
    }>
  }

interface SoloLoopRuntime<TEvents extends SoloLoopEvents> extends AgentLoopRuntime<TEvents> {
  resolveRoleRuntime(
    config: Pick<AgentConfig, 'provider' | 'model' | 'apiKey' | 'baseURL' | 'thinkingDepth'>,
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
  buildSoloModeSystemPrompt(args: {
    chatConfig: ChatConfig
    systemConfig: SystemConfig
    messages: ModelMessage[]
    roleResolution: AgentRoleResolution
    toolContext: TContext
    codingSignals?: LooseOptional<CodingContextSignals>
    thinkingDepth?: LooseOptional<SystemConfig['thinkingDepth']>
    promptFeatures?: AgentConfig['promptFeatures']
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
 * Solo 模式流式智能体循环。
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
    private readonly toolRegistry: SoloLoopToolRegistry<TContext>
  ) {
    this.loopHistory = new AgentLoopHistoryManager(
      historyHelper,
      runtimeHelper,
      toolRegistry,
      this.log
    )
    this.executionPolicy = new ToolExecutionPolicy(toolRegistry)
  }

  /**
   * 隐藏步数熔断的收尾提醒：接近内部步数上限时注入，要求模型立刻停止调用工具、
   * 基于现有进展给出结论或可交付结果，受阻则说明卡点并向用户提出下一步建议后结束。
   */
  private buildTurnCapWindDownReminder(): string {
    return [
      '[系统] 本次执行已进行很多步，接近内部步数上限。',
      '请立即停止调用工具，基于现有进展给出结论或可交付结果；',
      '若确实受阻，请说明卡点并向用户提出下一步建议，然后结束本次回复。',
    ].join('\n')
  }

  private getToolSpaceBootstrapStateKey(toolContext: TContext): string {
    return toolContext.sessionId ?? '__default__'
  }

  private getToolSpaceBootstrapState(toolContext: TContext): ToolSpaceBootstrapState {
    return this.toolSpaceBootstrapStates.get(this.getToolSpaceBootstrapStateKey(toolContext)) ?? {}
  }

  private setToolSpaceBootstrapState(toolContext: TContext, state: ToolSpaceBootstrapState): void {
    this.toolSpaceBootstrapStates.set(this.getToolSpaceBootstrapStateKey(toolContext), state)
  }

  /**
   * ContextOS 缺页提醒：模型 page-in 的工具因动态工具空间字节预算被换出时，
   * 在下一轮开头告知模型，避免它误以为换入的工具仍然驻留。
   */
  private buildToolSpaceEvictionReminder(evictedTools: readonly string[]): string {
    return [
      `[系统] ContextOS 工具空间：以下你之前 page-in 的工具因超出本轮动态工具 schema 预算被换出，本轮不可直接调用：${evictedTools.join('、')}。`,
      '工具空间按当前模型上下文窗口动态计算，page-in 只提升驻留优先级、不能无限突破预算。',
      '处理建议：用 tool_replace page-out 暂时不需要的工具腾出空间后再换入目标工具；',
      '或对只需偶发一次的目标改用 tool_reflect 一次性调用（先 tool_read 获取其 inputSchema 构造参数）。',
    ].join('\n')
  }

  /** 计算本轮“新缺页”的 page-in 工具：被预算换出（droppedTools ∩ 显式 page-in）且尚未上报过的。 */
  private collectNewlyEvictedPagedInTools(
    toolContext: TContext,
    droppedTools: readonly string[]
  ): string[] {
    const collect = toolContext.codingSession.collectNewlyEvictedPagedInTools
    if (!collect) {
      return []
    }

    const pagedIn = new Set(toolContext.codingSession.getBudgetOverrideToolNames())
    const evicted = droppedTools.filter((toolName) => pagedIn.has(toolName))
    return evicted.isEmpty ? [] : collect(evicted)
  }

  /** 运行完整 solo loop，直到完成、失败、被中断、墙钟超时或触达隐藏步数熔断。 */
  public async execute(
    args: ExecuteSoloModeStreamLoopArgs<TContext, TEvents>
  ): Promise<SoloModeStreamLoopResult> {
    let codingSignals = toNullable(args.codingSignals)
    // maxSteps 已移除（不再暴露给用户/模型）。循环跑到模型自主收手、出错、被中断或墙钟超时为止；
    // 另有隐藏步数熔断兜底「快转」：到软上限注入收尾提醒，之后最多再放行
    // AgentTurnCapWindDownMargin 轮工具调用即强制收尾。
    const turnSoftCap = SoloLoopMaxTurnsHardCap - AgentTurnCapWindDownMargin
    let windDownInjected = false
    let postWindDownTurns = 0
    for (let turn = 1; ; turn += 1) {
      // TODO[主链路-26]: 一轮模型调用从这里开始；每次循环最多发起一次 LLM 请求，tool result 可能把流程带回下一轮。
      if (args.abortController.signal.aborted) {
        this.runtimeHelper.emitAbort(args.events)
        return { status: 'aborted' }
      }

      await this.consumeGuidanceMessage(args, turn, 'turn-start')

      // 隐藏步数熔断：接近硬上限时注入一次收尾提醒（不暴露为可调参数），让模型停手并收尾。
      if (!windDownInjected && turn >= turnSoftCap) {
        windDownInjected = true
        args.history.push(createInternalFollowUpMessage(this.buildTurnCapWindDownReminder()))
        this.log.warn('solo loop approaching hidden turn cap; injected wind-down', {
          turn,
          hardCap: SoloLoopMaxTurnsHardCap,
        })
      }

      // 长会话里按节奏刷新 codingSignals，避免 prompt 长期挂着首轮收集时的过期工作区/记忆状态。
      if (
        args.refreshCodingSignals &&
        turn > 1 &&
        (turn - 1) % CodingSignalsRefreshIntervalTurns === 0
      ) {
        try {
          const refreshStartedAt = Date.now()
          args.events.emitRuntime(ChatRuntimeEvents.phase('collecting-context'))
          this.log.info('coding context refresh start', { turn })
          const refreshed = await args.refreshCodingSignals(args.history)
          if (isPresent(refreshed)) {
            codingSignals = refreshed
            this.log.info('coding context refresh end', {
              turn,
              refreshed: true,
              durationMs: Date.now() - refreshStartedAt,
            })
          } else {
            this.log.info('coding context refresh end', {
              turn,
              refreshed: false,
              durationMs: Date.now() - refreshStartedAt,
            })
          }
        } catch (error) {
          this.log.warn('刷新编码信号失败', {
            turn,
            error: AppError.getMessage(error),
          })
        }
      }

      // TODO[主链路-28]: 解析本轮实际使用的 provider/model；这里会走 ModelRuntime -> AgentModelResolver -> ModelAdapterRegistry，并支持 provider fallback/健康状态变化。
      const roleRuntime = await this.runtimeHelper.resolveRoleRuntime(args.config, {
        providerRuntimeConfigs: args.systemConfig.providerRuntimeConfigs,
        openRouter: args.systemConfig.openRouter,
      })
      const resolvedRunProfile = resolveRunProfileForRuntime({
        requested: args.toolContext.codingSession.getRunProfile(),
        contextWindow: roleRuntime.contextWindow,
      })
      const runProfile = resolvedRunProfile.profile
      const runProfileDefinition = RunProfileDefinitions[runProfile]
      if (!runProfileDefinition.automaticToolCategories.isEmpty) {
        args.toolContext.codingSession.enableToolCategories(
          [...runProfileDefinition.automaticToolCategories],
          `run profile ${runProfile}`
        )
      }
      const runtimeToolCategories = args.toolContext.listToolCategories('all')
      const bootstrapPlan = planToolSpaceBootstrap({
        messages: args.history,
        currentVisibleToolNames: [
          ...new Set([
            ...args.toolContext.getCurrentVisibleToolNames(),
            // 工具空间内核是 resident；这里先允许 planner 表达强制侦察意图，
            // 后面仍会用实际 allowedTools 校验，避免角色/权限变化导致非法 toolChoice。
            'tool_map',
            'tool_find',
          ]),
        ],
        enabledToolCategories: args.toolContext.codingSession.getEnabledToolCategories(),
        allowedToolCategories: runtimeToolCategories
          .map((entry) => entry.category.id)
          .filter((categoryId) => args.toolContext.codingSession.isToolCategoryAllowed(categoryId)),
        hasWorkspaceRoot: args.toolContext.hasWorkspaceRoot(),
        turn,
        state: this.getToolSpaceBootstrapState(args.toolContext),
      })
      if (!bootstrapPlan.pageInCategories.isEmpty) {
        args.toolContext.codingSession.enableToolCategories(
          bootstrapPlan.pageInCategories,
          `tool-space bootstrap: ${bootstrapPlan.decision.reason ?? 'intent'}`
        )
      }
      if (!bootstrapPlan.pageInTools.isEmpty) {
        args.toolContext.codingSession.enableToolNames(
          bootstrapPlan.pageInTools,
          `tool-space bootstrap: ${bootstrapPlan.decision.reason ?? 'intent'}`
        )
      }
      const budgetOverrideCategories = new Set(
        args.toolContext.codingSession.getBudgetOverrideToolCategories()
      )
      const enabledToolCategories = resolveSoloLoopToolCategoriesForExposure({
        visibleEnabledToolCategories: args.toolContext.listToolCategories('enabled'),
        runtimeToolCategories: args.toolContext.listToolCategories('all'),
        enabledToolCategoryIds: args.toolContext.codingSession.getEnabledToolCategories(),
        budgetOverrideToolCategories: budgetOverrideCategories,
      })
      const protectedTools = resolveSoloLoopProtectedTools({
        enabledToolCategories,
        budgetOverrideToolCategories: budgetOverrideCategories,
        budgetOverrideToolNames: args.toolContext.codingSession.getBudgetOverrideToolNames(),
      })
      const enabledToolDescriptors = enabledToolCategories.flatMap((entry) => entry.tools)
      const baseAllowedTools = resolveSoloLoopTools({
        configuredTools: args.config.tools,
        roleAllowedTools: args.resolution.allowedTools,
        enabledToolNames: enabledToolDescriptors.map((tool) => tool.name),
      })
      // 分区分配：把可用窗口切成 ContextOS 细分内存区，工具 schema 上限随真实窗口动态伸缩。
      const resolvedContextWindow =
        roleRuntime.contextWindow ?? resolveModelContextWindow(roleRuntime.model)
      const zoneAllocation: ContextMemoryBudgetAllocation = ContextMemoryBudgetGovernor.allocate({
        contextWindow: resolvedContextWindow,
        ledger: [],
      })
      // 把输入侧可用窗口下发给 coding session，供编辑工具做「上下文感知的编辑预算」。
      args.toolContext.codingSession.setUsableContextWindowTokens?.(
        zoneAllocation.usableContextWindow
      )
      const toolExposure = applyRunProfileToolExposure(baseAllowedTools, runProfile, {
        protectedTools,
        toolDescriptors: enabledToolDescriptors,
        toolSchemaChars: this.toolRegistry.estimateToolSerializedCharsByName?.(
          args.toolContext,
          baseAllowedTools
        ),
        maxToolSchemaCharsOverride: ContextMemoryBudgetGovernor.resolveZoneCharBudget(
          zoneAllocation,
          'tool-schemas'
        ),
        toolUsageScores: args.toolContext.codingSession.getToolUsageScores?.(),
      })
      // 工具列表在缺页降级（narrow-tools 档）时可能被收窄，故用 let。
      let allowedTools = toolExposure.allowedTools
      const bootstrapToolChoice =
        bootstrapPlan.forcedToolChoice &&
        allowedTools.includes(bootstrapPlan.forcedToolChoice.toolName)
          ? bootstrapPlan.forcedToolChoice
          : null
      const nextBootstrapState = bootstrapToolChoice
        ? bootstrapPlan.nextState
        : this.getToolSpaceBootstrapState(args.toolContext)
      this.setToolSpaceBootstrapState(args.toolContext, nextBootstrapState)
      if (bootstrapPlan.forcedToolChoice && !bootstrapToolChoice) {
        this.log.warn('tool-space bootstrap discovery tool is not exposed; skipping toolChoice', {
          turn,
          toolName: bootstrapPlan.forcedToolChoice.toolName,
        })
      }
      args.toolContext.setCurrentVisibleToolNames(allowedTools)
      if (bootstrapToolChoice && bootstrapPlan.internalReminder) {
        args.history.push(createInternalFollowUpMessage(bootstrapPlan.internalReminder))
        this.log.info('tool-space bootstrap forced discovery', {
          turn,
          toolName: bootstrapToolChoice.toolName,
          pageInCategories: bootstrapPlan.pageInCategories,
        })
      }
      // 缺页反馈：模型 page-in 的工具若被动态工具空间预算换出，在本轮开头提醒模型如何腾挪。
      const newlyEvictedPagedInTools = this.collectNewlyEvictedPagedInTools(
        args.toolContext,
        toolExposure.droppedTools
      )
      if (!newlyEvictedPagedInTools.isEmpty) {
        args.history.push(
          createInternalFollowUpMessage(
            this.buildToolSpaceEvictionReminder(newlyEvictedPagedInTools)
          )
        )
        this.log.info('solo loop reported tool-space page-in eviction', {
          turn,
          evicted: newlyEvictedPagedInTools,
        })
      }
      const promptBudget = isNumber(runProfileDefinition.budget.maxSystemPromptChars)
        ? {
            profile: runProfile,
            maxChars: runProfileDefinition.budget.maxSystemPromptChars,
          }
        : null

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
      } = await this.runContextHelper.buildSoloModeSystemPrompt({
        chatConfig: args.chatConfig,
        systemConfig: args.systemConfig,
        messages: args.history,
        roleResolution: {
          ...args.resolution,
          allowedTools,
        },
        toolContext: args.toolContext,
        codingSignals,
        thinkingDepth: args.config.thinkingDepth ?? args.systemConfig.thinkingDepth,
        promptFeatures: args.config.promptFeatures,
        runProfile,
        promptBudget,
      })
      const contextUsageOptions = this.loopHistory.buildContextUsageOptions(
        roleRuntime.model,
        args.toolContext,
        allowedTools,
        roleRuntime.contextWindow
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

      // TODO[主链路-29]: 调模型前清洗/压缩 history，并把工具 schema 预估进上下文预算。
      const preparedHistory = this.loopHistory.prepareHistory({
        mode: 'solo',
        model: roleRuntime.model,
        systemPrompt,
        history: args.history,
        turn,
        events: args.events,
        contextUsageOptions,
        toolContext: args.toolContext,
      })
      // 多级压缩第二级：高水位时把较老历史升级为语义摘要；带无进展冷却,成本封顶。
      let predictedInputTokens = preparedHistory.estimate.estimatedTokens
      if (
        this.loopHistory.shouldAttemptSemanticCompaction(
          preparedHistory.estimate.percent,
          args.history.length
        )
      ) {
        const semantic = await this.loopHistory.semanticCompact({
          mode: 'solo',
          model: roleRuntime.model,
          systemPrompt,
          history: args.history,
          turn,
          events: args.events,
          contextUsageOptions,
          summarize: semanticSummarize,
          signal: args.abortController.signal,
        })
        if (semantic.compacted) {
          predictedInputTokens = semantic.estimatedTokensAfter
        }
      }
      this.log.info('prompt build end', {
        turn,
        promptSegments: promptSegments.length,
        skippedPromptSegments: skippedPromptSegments.length,
        allowedTools: allowedTools.length,
        droppedTools: toolExposure.droppedTools.length,
        durationMs: Date.now() - promptStartedAt,
      })

      // turn context 会写入执行图和调试面板，让 UI 知道本轮角色、模型和 prompt 片段。
      args.events.emitTurnContext(
        this.runContextHelper.buildTurnContextPayload({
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
          toolSchemaTelemetry: this.buildToolSchemaTelemetry(args.toolContext, allowedTools),
          runProfileTelemetry: this.buildRunProfileTelemetry({
            profile: runProfile,
            reason: resolvedRunProfile.reason,
            contextWindow: toNullable(roleRuntime.contextWindow),
            maxToolCount: toolExposure.maxToolCount,
            maxSystemPromptChars: runProfileDefinition.budget.maxSystemPromptChars,
            baseAllowedToolCount: baseAllowedTools.length,
            exposedToolCount: allowedTools.length,
            droppedTools: toolExposure.droppedTools,
            systemPromptChars: systemPrompt.length,
            skippedPromptSegments,
          }),
        })
      )
      args.events.emitRuntime(ChatRuntimeEvents.turnStart(turn))
      this.log.debug('turn start', { turn })

      // ToolExecutor 在单轮内收集并执行 tool calls；每轮新建，避免跨轮状态污染。
      // 注入 loop 级共享的 ExecutionPolicy，避免每轮多 new 一个无状态策略对象。
      let executor = new ToolExecutor(args.toolContext, args.events, this.executionPolicy)
      try {
        // TODO[主链路-30]: 进入单轮流式调用；executeStreamTurn 内部会调用 AI SDK streamText。
        // 缺页兜底：若模型因上下文超限报错，沿降级阶梯逐级释放压力后用同一轮重试（不计入对外步数）。
        let turnResult: StreamTurnResult
        let overflowAttempt = 0
        for (;;) {
          try {
            turnResult = await this.turnHelper.executeStreamTurn({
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
              toolChoice: bootstrapToolChoice ?? undefined,
              executor,
              events: args.events,
              abortSignal: args.abortController.signal,
              turn,
            })
            break
          } catch (error) {
            if (args.abortController.signal.aborted || !isContextOverflowError(error)) {
              throw error
            }
            // 沿阶梯前进，直到某一级真正改变了状态（腾出空间/收窄工具/丢历史）再重试；
            // 阶梯耗尽（surrender）则原样抛出，交由外层 handleStreamError 优雅收口为 error 状态。
            let stateChanged = false
            while (!stateChanged) {
              const action = resolveContextDegradeAction('solo', overflowAttempt)
              overflowAttempt += 1
              if (action.kind === 'surrender') {
                this.log.error('solo loop exhausted context degrade ladder; surrendering', {
                  turn,
                  attempts: overflowAttempt,
                })
                throw error
              }
              stateChanged = await this.applySoloContextDegradeAction(action, {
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
              })
            }
            // 上下文超限发生在请求建立阶段、工具尚未执行，重置 executor 以确保干净重放。
            executor = new ToolExecutor(args.toolContext, args.events, this.executionPolicy)
            continue
          }
        }
        // MMU 反馈：用供应方真实输入 token 校准本模型的估算系数。
        this.loopHistory.recordActualUsage(
          roleRuntime.model,
          predictedInputTokens,
          toNullable(turnResult.inputTokens)
        )
        if (turnResult.hasToolUse) {
          if (bootstrapToolChoice) {
            this.setToolSpaceBootstrapState(
              args.toolContext,
              markToolSpaceBootstrapDiscoverySatisfied(
                this.getToolSpaceBootstrapState(args.toolContext)
              )
            )
          }
          // TODO[主链路-31]: 如果本轮模型发起工具调用，先把工具结果写回 history，然后 continue 进入下一轮 LLM。
          await this.turnHelper.appendToolResultsToHistory(args.history, executor)
          // solo 模式 after-tool phase 当前不注入 reminder（验证失败由后面的 auto-verification gate 处理）；
          // 仍然走 tickLoopReminders 是为了让"未来要不要在 solo after-tool 也加东西"成为单点决定。
          const afterToolReminders = await tickLoopReminders({
            mode: 'solo',
            phase: 'after-tool',
            toolContext: args.toolContext,
            autoVerificationMode: args.systemConfig.autoVerificationMode,
          })
          for (const reminder of afterToolReminders) {
            args.history.push(createInternalFollowUpMessage(reminder))
          }
          // 隐藏步数熔断：收尾提醒注入后模型仍在调工具，放行有限轮后强制收尾，
          // 结束本次执行（done 由上层在 'completed' 时发出，模型收尾轮文本已推流给用户）。
          if (windDownInjected) {
            postWindDownTurns += 1
            if (postWindDownTurns >= AgentTurnCapWindDownMargin) {
              this.log.warn('solo loop hit hidden turn cap; forcing stop', {
                turn,
                hardCap: SoloLoopMaxTurnsHardCap,
              })
              args.events.emitRuntime(ChatRuntimeEvents.turnEnd(turn))
              return { status: 'completed' }
            }
          }
          args.events.emitRuntime(ChatRuntimeEvents.turnEnd(turn))
          this.log.debug('turn end', { turn })
          continue
        }

        if (
          bootstrapToolChoice &&
          bootstrapPlan.internalReminder &&
          (this.getToolSpaceBootstrapState(args.toolContext).forcedDiscoveryCount ?? 0) < 2
        ) {
          args.history.push(
            createInternalFollowUpMessage(
              [
                '[系统] 上一轮未执行必需的工具空间侦察。',
                bootstrapPlan.internalReminder,
              ].join('\n')
            )
          )
          args.events.emitRuntime(ChatRuntimeEvents.turnEnd(turn))
          this.log.debug('turn continued by tool-space bootstrap fallback', { turn })
          continue
        }

        // TODO[主链路-32]: 如果本轮没有工具调用，通常表示模型完成回答；先注入 postEditReminder，再走自动验证 gate。
        // postEditReminder 在收尾轮统一注入：只在模型真正停下来时才提醒，不在每次写文件后都触发。
        const finishingReminders = await tickLoopReminders({
          mode: 'solo',
          phase: 'finishing',
          toolContext: args.toolContext,
          autoVerificationMode: args.systemConfig.autoVerificationMode,
        })
        if (finishingReminders.length > 0) {
          for (const reminder of finishingReminders) {
            args.history.push(createInternalFollowUpMessage(reminder))
          }
          args.events.emitRuntime(ChatRuntimeEvents.turnEnd(turn))
          this.log.debug('turn end with post-edit reminder', { turn })
          continue
        }

        const verificationGate = await runAutomaticVerification({
          mode: args.systemConfig.autoVerificationMode,
          toolContext: args.toolContext,
          turn,
          events: args.events,
        })

        if (verificationGate.followupMessage) {
          // 自动验证 gate 需要模型继续修复/解释时，作为内部系统消息追加并继续下一轮。
          args.history.push(createInternalFollowUpMessage(verificationGate.followupMessage))
          args.events.emitRuntime(ChatRuntimeEvents.turnEnd(turn))
          this.log.debug('turn blocked by verification gate', { turn })
          continue
        }

        // 收尾路径必须 re-check abort：用户在 finishingReminders 与 runAutomaticVerification
        // 之间（或 verification gate 的 abort 短路里）取消时，loop 头部 abort 检查要等到
        // 下一次循环才会触发，但当前轮已经走到了"完成路径"。如果不在这里截断，UI 会把
        // 取消显示成 'completed' 而不是 'aborted'，session 状态也会写错。
        if (args.abortController.signal.aborted) {
          this.runtimeHelper.emitAbort(args.events)
          args.events.emitRuntime(ChatRuntimeEvents.turnEnd(turn))
          return { status: 'aborted' }
        }

        if (await this.consumeGuidanceMessage(args, turn, 'before-complete')) {
          args.events.emitRuntime(ChatRuntimeEvents.turnEnd(turn))
          this.log.debug('turn continued by user guidance', { turn })
          continue
        }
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

      args.events.emitRuntime(ChatRuntimeEvents.turnEnd(turn))
      this.log.debug('agent done', { turns: turn })
      return { status: 'completed' }
    }
  }

  private async consumeGuidanceMessage(
    args: ExecuteSoloModeStreamLoopArgs<TContext, TEvents>,
    turn: number,
    phase: 'turn-start' | 'before-complete'
  ): Promise<boolean> {
    const message = await args.consumeGuidance?.()
    if (!message) {
      return false
    }

    if (message.role !== 'user') {
      this.log.warn('ignored non-user runtime guidance message', { turn, phase })
      return false
    }

    args.history.push(message)
    this.log.info('runtime guidance consumed', { turn, phase })
    return true
  }

  /**
   * 执行一级缺页降级动作；返回 true 表示该级真正改变了状态（可以重试本轮），
   * 返回 false 表示该级无法腾出空间，调用方应继续走下一级阶梯。
   */
  private async applySoloContextDegradeAction(
    action: ContextDegradeAction,
    ctx: {
      roleRuntime: { model: string }
      systemPrompt: string
      history: ModelMessage[]
      turn: number
      events: TEvents
      contextUsageOptions: EstimateContextUsageOptions
      baseAllowedTools: string[]
      protectedTools: string[]
      enabledToolDescriptors: ToolDescriptor[]
      zoneAllocation: ContextMemoryBudgetAllocation
      toolContext: TContext
      currentAllowedTools: string[]
      summarize: SemanticHistorySummarizeFn
      signal: AbortSignal
      onToolsNarrowed: (next: string[]) => void
    }
  ): Promise<boolean> {
    switch (action.kind) {
      case 'compact-soft':
      case 'compact-hard': {
        const recovery = this.loopHistory.emergencyCompact({
          mode: 'solo',
          model: ctx.roleRuntime.model,
          systemPrompt: ctx.systemPrompt,
          history: ctx.history,
          turn: ctx.turn,
          events: ctx.events,
          contextUsageOptions: ctx.contextUsageOptions,
          targetPercent: action.targetPercent,
        })
        if (recovery.recovered) {
          this.log.warn('solo loop recovered context overflow via compaction', {
            turn: ctx.turn,
            level: action.level,
            targetPercent: action.targetPercent,
            removedMessages: recovery.removedMessages,
            percentBefore: recovery.percentBefore,
            percentAfter: recovery.percentAfter,
          })
        }
        return recovery.recovered
      }
      case 'semantic-compact': {
        const semantic = await this.loopHistory.semanticCompact({
          mode: 'solo',
          model: ctx.roleRuntime.model,
          systemPrompt: ctx.systemPrompt,
          history: ctx.history,
          turn: ctx.turn,
          events: ctx.events,
          contextUsageOptions: ctx.contextUsageOptions,
          summarize: ctx.summarize,
          signal: ctx.signal,
        })
        return semantic.compacted
      }
      case 'narrow-tools': {
        const profile = action.narrowToProfile ?? 'tiny'
        const narrowed = applyRunProfileToolExposure(ctx.baseAllowedTools, profile, {
          protectedTools: ctx.protectedTools,
          toolDescriptors: ctx.enabledToolDescriptors,
          toolSchemaChars: this.toolRegistry.estimateToolSerializedCharsByName?.(
            ctx.toolContext,
            ctx.baseAllowedTools
          ),
          maxToolSchemaCharsOverride: ContextMemoryBudgetGovernor.resolveZoneCharBudget(
            ctx.zoneAllocation,
            'tool-schemas'
          ),
          toolUsageScores: ctx.toolContext.codingSession.getToolUsageScores?.(),
        })
        if (narrowed.allowedTools.length >= ctx.currentAllowedTools.length) {
          return false
        }

        ctx.toolContext.setCurrentVisibleToolNames(narrowed.allowedTools)
        ctx.onToolsNarrowed(narrowed.allowedTools)
        this.log.warn('solo loop narrowed tools for context overflow', {
          turn: ctx.turn,
          level: action.level,
          profile,
          before: ctx.currentAllowedTools.length,
          after: narrowed.allowedTools.length,
        })
        return true
      }
      case 'drop-history': {
        const dropped = this.loopHistory.dropHistoryToFallback({
          mode: 'solo',
          history: ctx.history,
          turn: ctx.turn,
        })
        return dropped.dropped
      }
      default:
        return false
    }
  }

  private buildToolSchemaTelemetry(
    toolContext: TContext,
    allowedTools: string[]
  ): Nullable<ToolSchemaTelemetryPayload> {
    const currentSerializedChars = this.toolRegistry.estimateToolsSerializedChars?.(
      toolContext,
      allowedTools
    )
    const baselineProfile: ToolSurfaceProfileId = 'direct'
    const baselineSerializedChars = this.toolRegistry.estimateToolsSerializedCharsForProfile?.(
      toolContext,
      baselineProfile,
      allowedTools
    )

    if (!isNumber(currentSerializedChars) || !isNumber(baselineSerializedChars)) {
      return null
    }

    const savedChars = Math.max(0, baselineSerializedChars - currentSerializedChars)
    const overheadChars = Math.max(0, currentSerializedChars - baselineSerializedChars)
    const currentEstimatedTokens = Math.ceil(currentSerializedChars / 4)
    const baselineEstimatedTokens = Math.ceil(baselineSerializedChars / 4)

    return {
      currentProfile: toolContext.codingSession.getToolSurfaceProfile(),
      baselineProfile,
      currentSerializedChars,
      baselineSerializedChars,
      savedChars,
      overheadChars,
      savedPercent:
        baselineSerializedChars > 0
          ? Math.round((savedChars / baselineSerializedChars) * 1000) / 10
          : 0,
      currentEstimatedTokens,
      baselineEstimatedTokens,
      savedTokens: Math.max(0, baselineEstimatedTokens - currentEstimatedTokens),
    }
  }

  private buildRunProfileTelemetry(input: {
    profile: RunProfileId
    reason: string
    contextWindow: Nullable<number>
    maxToolCount: Nullable<number>
    maxSystemPromptChars: Nullable<number>
    baseAllowedToolCount: number
    exposedToolCount: number
    droppedTools: string[]
    systemPromptChars: number
    skippedPromptSegments: StreamTurnContextPayload['skippedPromptSegments']
  }): NonNullable<StreamTurnContextPayload['runProfileTelemetry']> {
    const { skippedPromptSegments, ...telemetry } = input
    return {
      ...telemetry,
      droppedToolCount: telemetry.droppedTools.length,
      droppedTools: telemetry.droppedTools.slice(0, 40),
      promptTrimmedSegmentCount: skippedPromptSegments.filter((segment) =>
        segment.reason.includes('trimmed by run profile')
      ).length,
    }
  }
}

export { resolveSoloLoopProtectedTools, resolveSoloLoopToolCategoriesForExposure, SoloStreamLoop }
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
