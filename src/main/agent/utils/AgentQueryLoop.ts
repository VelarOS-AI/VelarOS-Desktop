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
import { buildPostToolCodingReminder } from './AutoVerificationHelper'
import type { ExecutionEventBus } from '../../events/ExecutionEventBus'

interface ExecuteQueryLoopArgs {
  task: string
  opts: SubAgentOptions
  parentCtx: ToolContext
  chatConfig: ChatConfig
  systemConfig: SystemConfig
  collectCodingContextSignals: (messages: ModelMessage[]) => Promise<CodingContextSignals | null>
}

class AgentQueryLoop {
  private readonly log = Log.tag('AgentQueryLoop')

  constructor(
    private readonly runtimeHelper: AgentRuntimeHelper,
    private readonly turnHelper: AgentTurnHelper,
    private readonly historyHelper: AgentHistoryHelper,
    private readonly runContextHelper: AgentRunContextHelper,
    private readonly roleEngine: AgentRoleEngine,
    private readonly toolRegistry: ToolRegistry
  ) {}

  async execute(args: ExecuteQueryLoopArgs): Promise<string> {
    const delegation = this.resolveDelegationContract(args.task, args.opts, args.parentCtx)
    const delegatedInstruction = this.buildDelegatedInstruction(delegation)
    const history: ModelMessage[] = [{ role: 'user', content: delegatedInstruction }]
    const roleResolution = this.roleEngine.resolve({
      lockedRoleId: delegation.targetRoleId,
      browserModeActive: args.parentCtx.isBrowserModeActive(),
      hasWorkspaceRoot: args.parentCtx.hasWorkspaceRoot(),
      knownToolNames: this.toolRegistry.names,
      selectedSkillIds: args.parentCtx.selectedSkillIds,
    })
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
    const allowedCategories = roleResolution.enabledToolCategories.filter((categoryId) =>
      allowedTools.some(
        (toolName) => this.toolRegistry.getDescriptor(toolName)?.categoryId === categoryId
      )
    )
    const codingSignals = roleResolution.usesCodingContext
      ? await args.collectCodingContextSignals(history)
      : null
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

      this.prepareHistory(
        roleRuntime.model,
        systemPrompt,
        history,
        turn,
        args.opts.events,
        contextUsageOptions
      )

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
        this.log.debug('sub-agent done', { turns: turn })
        return result.text
      }

      const postToolReminder = await buildPostToolCodingReminder(childCtx)
      if (postToolReminder) {
        history.push({
          role: 'user',
          content: postToolReminder,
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

  private prepareHistory(
    model: string,
    systemPrompt: string,
    history: ModelMessage[],
    turn: number,
    events?: ExecutionEventBus,
    contextUsageOptions: EstimateContextUsageOptions = {}
  ): void {
    const originalHistory = [...history]
    const sanitization = this.historyHelper.sanitizeHistory(history)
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

  private buildContextUsageOptions(
    toolContext: ToolContext,
    allowedTools: string[],
    contextWindow?: number
  ): EstimateContextUsageOptions {
    const tools = this.toolRegistry
      .listAvailable(toolContext, allowedTools)
      .map((tool) => ({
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
