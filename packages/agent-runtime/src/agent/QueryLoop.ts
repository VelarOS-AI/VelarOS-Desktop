import type { ModelMessage } from 'ai'

import { AppError } from '@velaros/core/error'
import { logRuntime } from '@velaros/core/logger'
import type {
  AgentProviderAdapterConfig,
  ChatConfig,
  ChatProviderId,
  ModelRequestOptions,
  SystemConfig,
  ThinkingDepth,
  ToolCategoryId,
} from '@velaros/core/types'

import { type AutoVerificationToolContext, tickLoopReminders } from '../coding'

import type { CodingContextSignals } from './CodingContext'
import type { AgentHistoryHelper, AgentHistoryToolContext } from './history'
import {
  AgentLoopHistoryManager,
  type AgentLoopRuntime,
  type AgentLoopToolRegistry,
} from './LoopHistory'
import {
  buildSubAgentInstruction,
  createSubAgentContext,
  extractAssistantText,
  resolveSubAgentDelegation,
  resolveSubAgentToolScope,
  type SubAgentContextBase,
  type SubAgentOptionsLike,
} from './LoopRuntime'
import type {
  ExecuteQueryTurnArgs,
  QueryTurnEvents,
  QueryTurnProvider,
  QueryTurnResult,
  QueryTurnToolContext,
} from './QueryTurn'
import type { AgentRoleResolution, ResolveAgentRoleOptions } from './RoleTypes'

interface QueryLoopSubAgentRuntimeOverride {
  provider: ChatProviderId
  model: string
  modelRequestOptions?: ModelRequestOptions
  thinkingDepth?: LooseOptional<ThinkingDepth>
  apiKey: string
  baseURL: string
  adapter?: LooseOptional<AgentProviderAdapterConfig>
}

interface QueryLoopSubAgentOptions<TEvents extends QueryTurnEvents> extends SubAgentOptionsLike {
  maxSteps?: number
  runtimeOverride?: QueryLoopSubAgentRuntimeOverride
  events?: TEvents
  onStep?: (turn: number) => void
  requestAdditionalSteps?: (usedSteps: number, maxSteps: number) => number
}

type QueryLoopToolContext = QueryTurnToolContext &
  AgentHistoryToolContext &
  AutoVerificationToolContext &
  SubAgentContextBase & {
    selectedSkillIds?: string[]
    isBrowserModeActive(): boolean
    hasWorkspaceRoot(): boolean
  }

interface QueryLoopRoleEngine {
  resolve(options: ResolveAgentRoleOptions): AgentRoleResolution
}

interface QueryLoopRunContext<TContext extends QueryLoopToolContext, TSignals> {
  buildSystemPrompt(args: {
    chatConfig: ChatConfig
    systemConfig: SystemConfig
    messages: ModelMessage[]
    roleResolution: AgentRoleResolution
    toolContext: TContext
    identity?: string
    codingSignals: Nullable<TSignals>
    thinkingDepth?: LooseOptional<SystemConfig['thinkingDepth']>
    stepBudget: {
      turn: number
      maxSteps: number
    }
  }): Promise<{ systemPrompt: string }>
}

interface QueryLoopRoleRuntime {
  provider: QueryTurnProvider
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

interface QueryLoopRuntime<TEvents extends QueryTurnEvents> extends AgentLoopRuntime<TEvents> {
  createAgentProvider(input: {
    provider: ChatProviderId
    apiKey: string
    baseURL: string
    adapter?: LooseOptional<AgentProviderAdapterConfig>
    thinkingDepth?: LooseOptional<ThinkingDepth>
  }): QueryTurnProvider
  resolveRoleRuntime(
    chatConfig: ChatConfig,
    systemRuntimeConfig: Pick<SystemConfig, 'providerRuntimeConfigs' | 'openRouter'>
  ): Promise<QueryLoopRoleRuntime>
}

interface QueryLoopTurnRunner<
  TContext extends QueryLoopToolContext,
  TEvents extends QueryTurnEvents,
> {
  executeQueryTurn(
    args: Omit<ExecuteQueryTurnArgs, 'toolContext' | 'events'> & {
      toolContext: TContext
      events?: TEvents & QueryTurnEvents
    }
  ): Promise<QueryTurnResult>
  getAllowedSubAgentTools(tools?: string[]): string[]
}

interface QueryLoopToolRegistry<
  TContext extends QueryLoopToolContext,
> extends AgentLoopToolRegistry<TContext> {
  names: string[]
  getDescriptor(toolName: string): LooseOptional<{ categoryId?: LooseOptional<ToolCategoryId> }>
}

type QueryLoopToolCategoryResolver = (categories: ToolCategoryId[]) => string[]

interface ExecuteQueryLoopArgs<
  TContext extends QueryLoopToolContext = QueryLoopToolContext,
  TEvents extends QueryTurnEvents = QueryTurnEvents,
  TSignals = CodingContextSignals,
> {
  /** 父 Agent 委派给子 Agent 的任务文本。 */
  task: string
  /** 子 Agent 运行选项，可限制工具类别、角色和最大步数。 */
  opts: QueryLoopSubAgentOptions<TEvents>
  /** 父工具上下文，子 Agent 会继承大部分能力并收窄工具。 */
  parentCtx: TContext
  /** 聊天模型配置快照。 */
  chatConfig: ChatConfig
  /** 系统配置快照。 */
  systemConfig: SystemConfig
  /** 收集父/子任务相关的代码上下文信号。 */
  collectCodingContextSignals: (messages: ModelMessage[]) => Promise<Nullable<TSignals>>
}

function createInternalLoopMessage(content: string): ModelMessage {
  return { role: 'system', content }
}

/**
 * 子 Agent query loop。
 *
 * 与 solo stream loop 的区别：
 * - 不直接向 renderer 推流，最终文本作为父工具调用结果返回。
 * - 工具列表会按委派合约和目标角色收窄。
 * - 子 Agent 不能继续创建孙 Agent，避免无限委派。
 */
class QueryLoop<
  TContext extends QueryLoopToolContext = QueryLoopToolContext,
  TEvents extends QueryTurnEvents = QueryTurnEvents,
  TSignals = CodingContextSignals,
> {
  private readonly log = logRuntime.tag('QueryLoop')
  private readonly loopHistory: AgentLoopHistoryManager<TEvents, TContext>

  constructor(
    /** 模型 runtime 和连接错误处理。 */
    private readonly runtimeHelper: QueryLoopRuntime<TEvents>,
    /** 执行单轮非流式模型调用。 */
    private readonly turnHelper: QueryLoopTurnRunner<TContext, TEvents>,
    /** history 清洗、fallback 和压缩。 */
    historyHelper: AgentHistoryHelper,
    /** 构建子 Agent system prompt。 */
    private readonly runContextHelper: QueryLoopRunContext<TContext, TSignals>,
    /** 解析目标角色能力。 */
    private readonly roleEngine: QueryLoopRoleEngine,
    /** 查询工具描述、类别和 provider 可见性。 */
    private readonly toolRegistry: QueryLoopToolRegistry<TContext>,
    /** 宿主工具集合的类别索引。 */
    private readonly getToolNamesForCategories: QueryLoopToolCategoryResolver
  ) {
    this.loopHistory = new AgentLoopHistoryManager(
      historyHelper,
      runtimeHelper,
      toolRegistry,
      this.log
    )
  }

  /** 执行一次子 Agent 委派任务。 */
  public async execute(args: ExecuteQueryLoopArgs<TContext, TEvents, TSignals>): Promise<string> {
    const startedAt = Date.now()
    const delegation = resolveSubAgentDelegation({
      task: args.task,
      opts: args.opts,
      parentRoleId: args.parentCtx.role.id,
    })
    const delegatedInstruction = buildSubAgentInstruction(delegation)
    const history: ModelMessage[] = [{ role: 'user', content: delegatedInstruction }]
    // 子 Agent 锁定目标角色，角色决定默认工具、prompt 和下一步委派方向。
    const roleResolution = this.roleEngine.resolve({
      lockedRoleId: delegation.targetRoleId,
      browserModeActive: args.parentCtx.isBrowserModeActive(),
      hasWorkspaceRoot: args.parentCtx.hasWorkspaceRoot(),
      knownToolNames: this.toolRegistry.names,
      selectedSkillIds: args.parentCtx.selectedSkillIds ?? [],
    })
    this.log.info('sub-agent prepare start', {
      roleId: delegation.targetRoleId,
    })
    // runtimeOverride 用于 team worker 指定模型；否则沿用聊天配置解析 runtime。
    const roleRuntime = args.opts.runtimeOverride
      ? {
          provider: this.runtimeHelper.createAgentProvider({
            provider: args.opts.runtimeOverride.provider,
            apiKey: args.opts.runtimeOverride.apiKey,
            baseURL: args.opts.runtimeOverride.baseURL,
            adapter: args.opts.runtimeOverride.adapter,
            thinkingDepth: args.opts.runtimeOverride.thinkingDepth,
          }),
          providerId: args.opts.runtimeOverride.provider,
          model: args.opts.runtimeOverride.model,
          contextWindow: undefined,
          modelRequestOptions: args.opts.runtimeOverride.modelRequestOptions,
          resolutionSource: 'chat-config' as const,
          resolutionTrace: [
            {
              provider: args.opts.runtimeOverride.provider,
              model: args.opts.runtimeOverride.model,
              status: 'selected' as const,
            },
          ],
        }
      : await this.runtimeHelper.resolveRoleRuntime(args.chatConfig, {
          providerRuntimeConfigs: args.systemConfig.providerRuntimeConfigs,
          openRouter: args.systemConfig.openRouter,
        })
    const { allowedTools, allowedCategories } = resolveSubAgentToolScope({
      delegation,
      roleResolution,
      getToolNamesForCategories: this.getToolNamesForCategories,
      getAllowedSubAgentTools: (tools) => this.turnHelper.getAllowedSubAgentTools(tools),
      getToolCategoryId: (toolName) =>
        toNullable(this.toolRegistry.getDescriptor(toolName)?.categoryId),
    })
    // 只有需要代码上下文的角色才收集信号，减少无关查询开销。
    // TODO: 子 Agent 通常短命（默认 maxSteps=6），暂不做 incremental refresh；如未来 profile 显示长命子 Agent，可参考 SoloStreamLoop 的 refresh 节奏。
    const codingSignals = roleResolution.usesCodingContext
      ? await args.collectCodingContextSignals(history)
      : null
    const childCtx = createSubAgentContext<TContext>({
      parentCtx: args.parentCtx,
      log: logRuntime.tag('SubAgent'),
      roleResolution,
      allowedTools,
      allowedCategories,
    })

    this.log.info('sub-agent start', {
      roleId: delegation.targetRoleId,
      allowedTools: allowedTools.length,
    })

    let maxSteps = args.opts.maxSteps ?? 6
    // 收尾提醒不应消耗模型步数：模型已经停下来，此时注入提醒只是一次软引导，
    // 不应让真正的工具迭代被挤压到 maxSteps 之外。最多退还 2 步以避免提醒生产者出现循环时形成无限轮询。
    const MaxFinishingReminderRefunds = 2
    let reminderStepsRefunded = 0

    for (let turn = 1; ; turn++) {
      if (turn > maxSteps) {
        const additionalSteps = Math.max(
          0,
          Math.floor(args.opts.requestAdditionalSteps?.(turn - 1, maxSteps) ?? 0)
        )
        if (additionalSteps > 0) {
          maxSteps += additionalSteps
          continue
        }
        break
      }

      if (args.parentCtx.abortSignal.aborted) {
        throw new AppError('EXECUTION_ABORTED', '子 Agent 运行被终止。')
      }
      args.opts.onStep?.(turn)

      const { systemPrompt } = await this.runContextHelper.buildSystemPrompt({
        chatConfig: args.chatConfig,
        systemConfig: args.systemConfig,
        messages: history,
        roleResolution,
        toolContext: childCtx,
        identity: delegation.identity,
        codingSignals,
        thinkingDepth: args.opts.runtimeOverride?.thinkingDepth ?? args.systemConfig.thinkingDepth,
        stepBudget: {
          turn,
          maxSteps,
        },
      })
      const contextUsageOptions = this.loopHistory.buildContextUsageOptions(
        childCtx,
        allowedTools,
        roleRuntime.contextWindow
      )

      // 子 Agent 也需要清洗/压缩 history，只是不一定有事件总线可通知 UI。
      this.loopHistory.prepareHistory({
        mode: 'query',
        model: roleRuntime.model,
        systemPrompt,
        history,
        turn,
        events: args.opts.events,
        contextUsageOptions,
        toolContext: childCtx,
      })

      // query turn 是非流式调用；有工具调用时结果会直接追加到 history。
      const result = await this.turnHelper.executeQueryTurn({
        provider: roleRuntime.provider,
        model: roleRuntime.model,
        turn,
        modelRequestOptions: roleRuntime.modelRequestOptions,
        systemPrompt,
        history,
        toolContext: childCtx,
        allowedTools,
        events: args.opts.events,
        streamTextDeltas: !!args.opts.streamTextDeltas,
      })

      if (!result.hasToolUse) {
        // 收尾轮：模型停止工具调用，此时才允许注入 postEditReminder。
        // 这与 SoloStreamLoop 保持一致：不在每次 edit 后触发，只在模型真正停下来时才提醒。
        const finishingReminders = await tickLoopReminders({
          mode: 'sub-agent',
          phase: 'finishing',
          toolContext: childCtx,
          autoVerificationMode: args.systemConfig.autoVerificationMode,
        })
        if (finishingReminders.length > 0) {
          for (const reminder of finishingReminders) {
            history.push(createInternalLoopMessage(reminder))
          }
          if (reminderStepsRefunded < MaxFinishingReminderRefunds) {
            reminderStepsRefunded += 1
            turn -= 1
          }
          continue
        }
        // 早退路径前 re-check abort：tickLoopReminders 是异步的，期间父 Agent 可能取消；
        // 如果不在这里截断，子 Agent 会返回 result.text 让父 Agent 继续派活，而父 Agent
        // 已经处于 aborted 状态，整条链路状态会错位。
        if (args.parentCtx.abortSignal.aborted) {
          throw new AppError('EXECUTION_ABORTED', '子 Agent 运行被终止。')
        }
        this.log.info('sub-agent end', {
          status: 'completed',
          turns: turn,
          durationMs: Date.now() - startedAt,
        })
        return result.text
      }

      // 工具调用轮：仅检查紧急提醒（验证失败），不注入 postEditReminder。
      // postEditReminder 属于收尾阶段，在每次 edit 后注入会驱使模型过早进入验证循环。
      const afterToolReminders = await tickLoopReminders({
        mode: 'sub-agent',
        phase: 'after-tool',
        toolContext: childCtx,
        autoVerificationMode: args.systemConfig.autoVerificationMode,
      })
      for (const reminder of afterToolReminders) {
        history.push(createInternalLoopMessage(reminder))
      }
    }

    if (args.parentCtx.abortSignal.aborted) {
      throw new AppError('EXECUTION_ABORTED', '子 Agent 运行被终止。')
    }

    const lastAssistant = [...history].reverse().find((message) => message.role === 'assistant')
    const text = extractAssistantText(lastAssistant)
    this.log.warn('sub-agent end', {
      status: 'max-steps',
      maxSteps,
      durationMs: Date.now() - startedAt,
    })
    throw new AppError(
      'MAX_STEPS',
      text.trim()
        ? `子 Agent 达到最大步数（${maxSteps}），未能完成任务。最后输出：${text.trim().truncate(120)}`
        : `子 Agent 达到最大步数（${maxSteps}），未能完成任务。`
    )
  }
}

export { QueryLoop }
export { QueryLoop as AgentQueryLoop }
export type {
  ExecuteQueryLoopArgs,
  QueryLoopRoleEngine,
  QueryLoopRoleRuntime,
  QueryLoopRunContext,
  QueryLoopRuntime,
  QueryLoopSubAgentOptions,
  QueryLoopSubAgentRuntimeOverride,
  QueryLoopToolCategoryResolver,
  QueryLoopToolContext,
  QueryLoopToolRegistry,
  QueryLoopTurnRunner,
}
