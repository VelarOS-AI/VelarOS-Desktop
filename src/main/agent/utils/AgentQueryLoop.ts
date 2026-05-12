import type { ModelMessage } from 'ai'
import { AppError } from '@shared/error'
import type {
  AgentDelegationContract,
  AgentRoleExpectedOutputKind,
  ChatConfig,
  SystemConfig,
} from '@shared/types'
import type { EstimateContextUsageOptions } from '@shared/utils/contextUsage'
import type { CodingContextSignals } from './AgentContextHelper'
import type { SubAgentOptions, ToolContext } from '../../tools/ToolTypes'
import type { ToolRegistry } from '../../tools/ToolRegistry'
import { getToolNamesForCategories } from '../../tools/ToolCollections'
import { AgentRoleEngine } from '../AgentRoleEngine'
import { AgentRunContextHelper } from './AgentRunContextHelper'
import { AgentHistoryHelper } from './AgentHistoryHelper'
import { AgentRuntimeHelper } from './AgentRuntimeHelper'
import { AgentTurnHelper } from './AgentTurnHelper'
import { buildWorkspaceHistorySanitizeOptions } from './AgentModelHistoryRequestHelper'
import { buildPostToolCodingReminder, buildUrgentPostToolCodingReminder } from './AutoVerificationHelper'
import type { ExecutionEventBus } from '../../events/ExecutionEventBus'

interface ExecuteQueryLoopArgs {
  /** 父 Agent 委派给子 Agent 的任务文本。 */
  task: string
  /** 子 Agent 运行选项，可限制工具类别、角色和最大步数。 */
  opts: SubAgentOptions
  /** 父工具上下文，子 Agent 会继承大部分能力并收窄工具。 */
  parentCtx: ToolContext
  /** 聊天模型配置快照。 */
  chatConfig: ChatConfig
  /** 系统配置快照。 */
  systemConfig: SystemConfig
  /** 收集父/子任务相关的代码上下文信号。 */
  collectCodingContextSignals: (messages: ModelMessage[]) => Promise<CodingContextSignals | null>
}

/**
 * 子 Agent query loop。
 *
 * 与 solo stream loop 的区别：
 * - 不直接向 renderer 推流，最终文本作为父工具调用结果返回。
 * - 工具列表会按委派合约和目标角色收窄。
 * - 子 Agent 不能继续创建孙 Agent，避免无限委派。
 */
class AgentQueryLoop {
  private readonly log = Log.tag('AgentQueryLoop')

  constructor(
    /** 模型 runtime 和连接错误处理。 */
    private readonly runtimeHelper: AgentRuntimeHelper,
    /** 执行单轮非流式模型调用。 */
    private readonly turnHelper: AgentTurnHelper,
    /** history 清洗、fallback 和压缩。 */
    private readonly historyHelper: AgentHistoryHelper,
    /** 构建子 Agent system prompt。 */
    private readonly runContextHelper: AgentRunContextHelper,
    /** 解析目标角色能力。 */
    private readonly roleEngine: AgentRoleEngine,
    /** 查询工具描述、类别和 provider 可见性。 */
    private readonly toolRegistry: ToolRegistry
  ) {}

  /** 执行一次子 Agent 委派任务。 */
  async execute(args: ExecuteQueryLoopArgs): Promise<string> {
    // opts.delegation 存在时以显式委派合约为准，否则从 task/options 临时构造合约。
    const delegation = this.resolveDelegationContract(args.task, args.opts, args.parentCtx)
    const delegatedInstruction = this.buildDelegatedInstruction(delegation)
    const history: ModelMessage[] = [{ role: 'user', content: delegatedInstruction }]
    // 子 Agent 锁定目标角色，角色决定默认工具、prompt 和下一步委派方向。
    const roleResolution = this.roleEngine.resolve({
      lockedRoleId: delegation.targetRoleId,
      browserModeActive: args.parentCtx.isBrowserModeActive(),
      hasWorkspaceRoot: args.parentCtx.hasWorkspaceRoot(),
      knownToolNames: this.toolRegistry.names,
      selectedSkillIds: args.parentCtx.selectedSkillIds,
    })
    // runtimeOverride 用于 team worker 指定模型；否则沿用聊天配置解析 runtime。
    const roleRuntime = args.opts.runtimeOverride
      ? {
          provider: this.runtimeHelper.createAgentProvider({
            provider: args.opts.runtimeOverride.provider,
            apiKey: args.opts.runtimeOverride.apiKey,
            baseURL: args.opts.runtimeOverride.baseURL,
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
    // 委派合约可按工具类别收窄；最终仍必须落在目标角色允许的工具内。
    const baseAllowedTools = delegation.authorizedToolCategories.length
      ? this.turnHelper.getAllowedSubAgentTools(
          getToolNamesForCategories(delegation.authorizedToolCategories)
        )
      : this.turnHelper.getAllowedSubAgentTools(roleResolution.allowedTools)
    const allowedTools = baseAllowedTools.filter((toolName) =>
      roleResolution.allowedTools.includes(toolName)
    )
    if (delegation.authorizedToolCategories.length && !allowedTools.length) {
      throw new AppError(
        'VALIDATION',
        `目标角色 ${roleResolution.label} 当前拿不到请求的工具分类：${delegation.authorizedToolCategories.join(', ')}`
      )
    }
    // enabled categories 按最终 allowedTools 反推，保证子 Agent 看到的类别和工具一致。
    const allowedCategories = roleResolution.enabledToolCategories.filter((categoryId) =>
      allowedTools.some(
        (toolName) => this.toolRegistry.getDescriptor(toolName)?.categoryId === categoryId
      )
    )
    // 只有需要代码上下文的角色才收集信号，减少无关查询开销。
    const codingSignals = roleResolution.usesCodingContext
      ? await args.collectCodingContextSignals(history)
      : null
    // 子上下文继承父上下文，但替换 role/listTools/query 等边界相关能力。
    const childCtx: ToolContext = {
      ...args.parentCtx,
      log: Log.tag('SubAgent'),
      role: {
        id: roleResolution.id,
        label: roleResolution.label,
        description: roleResolution.description,
        nextAllowedRoles: roleResolution.nextAllowedRoles,
      },
      listTools: (scope = 'enabled') => {
        const visible = args.parentCtx.listTools(scope)
        return visible.filter((tool) => allowedTools.includes(tool.name))
      },
      listToolCategories: (scope = 'enabled') => {
        const visible = args.parentCtx.listToolCategories(scope)
        return visible.filter((category) =>
          category.tools.some((tool) => allowedTools.includes(tool.name))
        )
      },
      getEnabledToolCategories: () => allowedCategories,
      query: async () => {
        // 明确禁止子 Agent 再委派，避免递归失控。
        throw new AppError('VALIDATION', 'Sub-agent cannot spawn further agents')
      },
    }

    this.log.debug('sub-agent start', {
      task: delegation.objective.truncate(80),
      roleId: delegation.targetRoleId,
      tools: allowedTools,
    })

    const maxSteps = args.opts.maxSteps ?? 3

    for (let turn = 1; turn <= maxSteps; turn++) {
      if (args.parentCtx.abortSignal.aborted) {
        throw new AppError('EXECUTION_ABORTED', '子 Agent 运行被终止。')
      }

      const { systemPrompt } = await this.runContextHelper.buildSystemPrompt({
        chatConfig: args.chatConfig,
        systemConfig: args.systemConfig,
        messages: history,
        roleResolution,
        toolContext: childCtx,
        identity: delegation.identity,
        codingSignals,
        stepBudget: {
          turn,
          maxSteps,
        },
      })
      const contextUsageOptions = this.buildContextUsageOptions(
        childCtx,
        allowedTools,
        roleRuntime.contextWindow
      )

      // 子 Agent 也需要清洗/压缩 history，只是不一定有事件总线可通知 UI。
      this.prepareHistory(
        roleRuntime.model,
        systemPrompt,
        history,
        turn,
        args.opts.events,
        contextUsageOptions,
        childCtx,
      )

      // query turn 是非流式调用；有工具调用时结果会直接追加到 history。
      const result = await this.turnHelper.executeQueryTurn({
        provider: roleRuntime.provider,
        model: roleRuntime.model,
        modelRequestOptions: roleRuntime.modelRequestOptions,
        systemPrompt,
        history,
        toolContext: childCtx,
        allowedTools,
        events: args.opts.events,
      })

      if (!result.hasToolUse) {
        // 收尾轮：模型停止工具调用，此时才允许注入 postEditReminder。
        // 这与 AgentSoloModeStreamLoop 保持一致：不在每次 edit 后触发，只在模型真正停下来时才提醒。
        const finishingReminder = await buildPostToolCodingReminder(childCtx)
        if (finishingReminder) {
          history.push({
            role: 'user',
            content: finishingReminder,
          })
          // 注入后进入下一轮，让模型处理提醒再结束
          continue
        }
        this.log.debug('sub-agent done', { turns: turn })
        return result.text
      }

      // 工具调用轮：仅检查紧急提醒（验证失败），不注入 postEditReminder。
      // postEditReminder 属于收尾阶段，在每次 edit 后注入会驱使模型过早进入验证循环。
      const urgentReminder = await buildUrgentPostToolCodingReminder(childCtx)
      if (urgentReminder) {
        history.push({
          role: 'user',
          content: urgentReminder,
        })
      }
    }

    if (args.parentCtx.abortSignal.aborted) {
      throw new AppError('EXECUTION_ABORTED', '子 Agent 运行被终止。')
    }

    const lastAssistant = history.filter((message) => message.role === 'assistant').pop()
    const text = extractAssistantText(lastAssistant)
    this.log.warn('sub-agent max steps reached', { maxSteps })
    throw new AppError(
      'MAX_STEPS',
      text.trim()
        ? `子 Agent 达到最大步数（${maxSteps}），未能完成任务。最后输出：${text.trim().truncate(120)}`
        : `子 Agent 达到最大步数（${maxSteps}），未能完成任务。`
    )
  }

  /** 解析委派合约；无显式合约时从 options 构造一个最小合约。 */
  private resolveDelegationContract(
    task: string,
    opts: SubAgentOptions,
    parentCtx: ToolContext
  ): AgentDelegationContract {
    if (opts.delegation) {
      return opts.delegation
    }

    const targetRoleId = opts.roleId ?? 'operator'
    return {
      title: task.truncate(60),
      objective: task,
      targetRoleId,
      authorizedContext: opts.context?.trim(),
      authorizedToolCategories: opts.toolCategories ?? [],
      expectedOutput: this.resolveExpectedOutput(targetRoleId),
      canDelegateFurther: false,
      delegatedByRoleId: parentCtx.role.id,
      identity: opts.identity?.trim() || undefined,
    }
  }

  /** 把委派合约写成子 Agent 的第一条 user 指令。 */
  private buildDelegatedInstruction(contract: AgentDelegationContract): string {
    return [
      '这是一项由上游角色委派的固定子任务。',
      '你只能基于下方授权上下文和授权工具分类完成任务，不要自行扩展边界。',
      `目标角色：${contract.targetRoleId}`,
      `期望产出：${contract.expectedOutput}`,
      contract.authorizedToolCategories.length
        ? `授权工具分类：${contract.authorizedToolCategories.join(', ')}`
        : '授权工具分类：未额外收缩，使用该角色默认可用能力',
      contract.authorizedContext ? `授权上下文：\n${contract.authorizedContext}` : null,
      `任务：\n${contract.objective}`,
    ]
      .filter(Boolean)
      .join('\n\n')
  }

  /** 按角色决定默认期望产出类型。 */
  private resolveExpectedOutput(roleId: string): AgentRoleExpectedOutputKind {
    switch (roleId) {
      case 'coder':
        return 'implementation'
      case 'architect':
        return 'plan'
      case 'chat':
        return 'conversation'
      default:
        return 'task-result'
    }
  }

  /** 清洗和压缩子 Agent history。 */
  private prepareHistory(
    model: string,
    systemPrompt: string,
    history: ModelMessage[],
    turn: number,
    events: ExecutionEventBus | undefined,
    contextUsageOptions: EstimateContextUsageOptions,
    toolContext: ToolContext,
  ): void {
    const originalHistory = [...history]
    const sanitization = this.historyHelper.sanitizeHistory(
      history,
      buildWorkspaceHistorySanitizeOptions(toolContext.codingSession),
    )
    if (sanitization.removedMessages > 0 || sanitization.changedMessages > 0) {
      history.splice(0, history.length, ...sanitization.history)
      this.log.warn('history sanitized', {
        mode: 'query',
        turn,
        removedMessages: sanitization.removedMessages,
        changedMessages: sanitization.changedMessages,
        remainingMessages: history.length,
      })
    }

    this.ensureNonEmptyHistory(history, originalHistory, turn)

    // 子 Agent 上下文通常短，但工具 schema 仍可能让请求接近窗口，需要同样压缩。
    const compaction = this.historyHelper.compactHistory(
      model,
      systemPrompt,
      history,
      contextUsageOptions
    )
    if (compaction.compacted) {
      history.splice(0, history.length, ...compaction.history)
      if (events) {
        this.runtimeHelper.emitContextCompaction(
          {
            turn,
            estimatedTokensBefore: compaction.estimatedBefore.estimatedTokens,
            estimatedTokensAfter: compaction.estimatedAfter.estimatedTokens,
            percentBefore: compaction.estimatedBefore.percent,
            percentAfter: compaction.estimatedAfter.percent,
            removedMessages: compaction.removedMessages,
            passes: compaction.passes,
            targetPercent: compaction.targetPercent,
          },
          events
        )
      }
      this.log.warn('history compacted', {
        mode: 'query',
        turn,
        removedMessages: compaction.removedMessages,
        passes: compaction.passes,
        keptRecentTurns: compaction.keptRecentTurns,
        estimatedTokensBefore: compaction.estimatedBefore.estimatedTokens,
        estimatedTokensAfter: compaction.estimatedAfter.estimatedTokens,
        percentBefore: compaction.estimatedBefore.percent,
        percentAfter: compaction.estimatedAfter.percent,
        targetPercent: compaction.targetPercent,
      })
      this.ensureNonEmptyHistory(history, originalHistory, turn)
      return
    }

    if (compaction.estimatedBefore.percent >= this.historyHelper.getHighWatermarkPercent()) {
      this.log.info('context usage high', {
        mode: 'query',
        turn,
        estimatedTokens: compaction.estimatedBefore.estimatedTokens,
        estimatedChars: compaction.estimatedBefore.estimatedChars,
        contextWindow: compaction.estimatedBefore.contextWindow,
        percent: compaction.estimatedBefore.percent,
        tokenPercent: compaction.estimatedBefore.tokenPercent,
        payloadPercent: compaction.estimatedBefore.payloadPercent,
        historyMessages: history.length,
      })
    }
  }

  /** 为子 Agent 上下文估算加入工具描述/schema 预算。 */
  private buildContextUsageOptions(
    toolContext: ToolContext,
    allowedTools: string[],
    contextWindow?: number
  ): EstimateContextUsageOptions {
    const tools = this.toolRegistry.listAvailable(toolContext, allowedTools).map((tool) => ({
      name: tool.name,
      description: tool.description,
      categoryId: tool.categoryId,
    }))
    const schemaReserveChars = tools.length * 800

    return {
      contextWindow,
      extraContext: {
        tools,
      },
      extraEstimatedChars: schemaReserveChars,
      extraEstimatedTokens: Math.ceil(schemaReserveChars / 4),
    }
  }

  /** 防御性恢复空 history。 */
  private ensureNonEmptyHistory(
    history: ModelMessage[],
    originalHistory: ModelMessage[],
    turn: number
  ): void {
    if (history.length) {
      return
    }

    const fallbackHistory = this.historyHelper.buildFallbackHistory(originalHistory)
    history.splice(0, history.length, ...fallbackHistory)
    this.log.warn('query history unexpectedly empty; fallback restored', {
      turn,
      fallbackMessages: history.length,
    })
  }
}

/** 从最后一条 assistant 消息里提取纯文本，用于 maxSteps 错误摘要。 */
function extractAssistantText(message?: ModelMessage): string {
  if (!message || message.role !== 'assistant') {
    return ''
  }

  if (typeof message.content === 'string') {
    return message.content
  }

  if (!Array.isArray(message.content)) {
    return ''
  }

  return message.content
    .filter(
      (part): part is { type: 'text'; text: string } =>
        typeof part === 'object' &&
        part !== null &&
        'type' in part &&
        (part as { type?: string }).type === 'text' &&
        'text' in part
    )
    .map((part) => part.text)
    .join(' ')
}

export { AgentQueryLoop }
