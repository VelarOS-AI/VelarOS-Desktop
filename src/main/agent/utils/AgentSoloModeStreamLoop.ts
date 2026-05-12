import type { ModelMessage } from 'ai'
import type { AgentRoleResolution } from '../AgentRoleEngine'
import type { AgentConfig, ToolContext } from '../../tools/ToolTypes'
import { ChatRuntimeEvents } from '@shared/types'
import type { ChatConfig, SystemConfig } from '@shared/types'
import type { EstimateContextUsageOptions } from '@shared/utils/contextUsage'
import { ToolExecutor } from '../ToolExecutor'
import { buildWorkspaceHistorySanitizeOptions } from './AgentModelHistoryRequestHelper'
import { AgentRunContextHelper } from './AgentRunContextHelper'
import { AgentHistoryHelper } from './AgentHistoryHelper'
import { AgentRuntimeHelper } from './AgentRuntimeHelper'
import { AgentTurnHelper } from './AgentTurnHelper'
import { buildPostToolCodingReminder, runAutomaticVerification } from './AutoVerificationHelper'
import type { ToolRegistry } from '../../tools/ToolRegistry'
import type { ExecutionEventBus } from '../../events/ExecutionEventBus'

interface ExecuteSoloModeStreamLoopArgs {
  /** 会被循环原地追加 assistant/tool/user reminder 消息的历史。 */
  history: ModelMessage[]
  /** 本次 Agent 执行配置。 */
  config: AgentConfig
  /** 聊天模型配置快照。 */
  chatConfig: ChatConfig
  /** 系统配置快照。 */
  systemConfig: SystemConfig
  /** 外层 ExecutionService 传入的取消控制器。 */
  abortController: AbortController
  /** 最大模型轮数。 */
  maxSteps: number
  /** 工具能力上下文。 */
  toolContext: ToolContext
  /** 当前 solo profile 解析出的角色和工具能力。 */
  resolution: AgentRoleResolution
  /** 向 UI 输出 agent/state/debug 事件的总线。 */
  events: ExecutionEventBus
}

type SoloModeStreamLoopResult =
  | { status: 'completed' }
  | { status: 'aborted' | 'max-steps' | 'error' }

/**
 * Solo 模式流式 Agent loop。
 *
 * 每一轮执行顺序：
 * 1. 检查 abort。
 * 2. 构建 system prompt 和 turn context。
 * 3. 整理/压缩 history，避免超过上下文窗口。
 * 4. 调 AI SDK streamText，并在流式过程中即时执行工具。
 * 5. 若有工具调用，把 tool result 追加回 history 后进入下一轮。
 * 6. 若没有工具调用，运行自动验证 gate，通过后结束。
 */
class AgentSoloModeStreamLoop {
  private readonly log = Log.tag('AgentSoloModeStreamLoop')

  constructor(
    /** 处理模型 runtime、错误、max steps 等通用运行时逻辑。 */
    private readonly runtimeHelper: AgentRuntimeHelper,
    /** 执行单轮模型调用并维护 assistant/tool 历史。 */
    private readonly turnHelper: AgentTurnHelper,
    /** history 清洗、fallback、压缩和上下文水位判断。 */
    private readonly historyHelper: AgentHistoryHelper,
    /** 构建 system prompt、turn context payload 和上下文片段。 */
    private readonly runContextHelper: AgentRunContextHelper,
    /** 用于估算工具 schema 占用并生成 AI SDK tool set。 */
    private readonly toolRegistry: ToolRegistry
  ) {}

  /** 运行完整 solo loop，直到完成、失败、中断或达到 maxSteps。 */
  async execute(args: ExecuteSoloModeStreamLoopArgs): Promise<SoloModeStreamLoopResult> {
    for (let turn = 1; turn <= args.maxSteps; turn += 1) {
      // TODO[主链路-26]: 一轮模型调用从这里开始；每次循环最多发起一次 LLM 请求，tool result 可能把流程带回下一轮。
      if (args.abortController.signal.aborted) {
        this.runtimeHelper.emitAbort(args.events)
        return { status: 'aborted' }
      }

      // TODO[主链路-27]: 调模型前先构建本轮 system prompt、上下文片段和 step budget，这是本轮请求的主要提示词来源。
      const {
        systemPrompt,
        devEnvironmentContext,
        stableCutoff,
        promptSegments,
        skippedPromptSegments,
      } = await this.runContextHelper.buildSoloModeSystemPrompt({
        chatConfig: args.chatConfig,
        systemConfig: args.systemConfig,
        messages: args.history,
        roleResolution: args.resolution,
        toolContext: args.toolContext,
        promptFeatures: args.config.promptFeatures,
        stepBudget: {
          turn,
          maxSteps: args.maxSteps,
        },
      })
      // TODO[主链路-28]: 解析本轮实际使用的 provider/model；这里会走 AgentRuntimeHelper -> AgentModelResolver -> ModelAdapterRegistry，并支持 provider fallback/健康状态变化。
      const roleRuntime = await this.runtimeHelper.resolveRoleRuntime(args.config, {
        providerRuntimeConfigs: args.systemConfig.providerRuntimeConfigs,
        openRouter: args.systemConfig.openRouter,
      })
      // 请求级 tools 可进一步收窄 profile 默认允许的工具。
      const profileAllowedTools = args.config.tools
        ? args.config.tools.filter((toolName) => args.resolution.allowedTools.includes(toolName))
        : args.resolution.allowedTools
      // 每轮只把当前已启用分类的工具 schema 暴露给模型；
      // 未启用分类通过 enable_tool_categories 申请，下一轮才进入 schema。
      const enabledToolNames = new Set(
        args.toolContext
          .listToolCategories('enabled')
          .flatMap((entry) => entry.tools.map((t) => t.name)),
      )
      const allowedTools = profileAllowedTools.filter((name) => enabledToolNames.has(name))
      const contextUsageOptions = this.buildContextUsageOptions(
        args.toolContext,
        allowedTools,
        roleRuntime.contextWindow
      )

      // TODO[主链路-29]: 调模型前清洗/压缩 history，并把工具 schema 预估进上下文预算。
      this.prepareHistory(
        roleRuntime.model,
        systemPrompt,
        args.history,
        turn,
        args.events,
        contextUsageOptions,
        args.toolContext,
      )

      // turn context 会写入执行图和调试面板，让 UI 知道本轮角色、模型和 prompt 片段。
      args.events.emitTurnContext(
        this.runContextHelper.buildTurnContextPayload({
          turn,
          roleResolution: args.resolution,
          roleRuntimeModel: {
            provider: roleRuntime.providerId,
            model: roleRuntime.model,
            contextWindow: roleRuntime.contextWindow ?? null,
            resolutionSource: roleRuntime.resolutionSource,
            resolutionTrace: roleRuntime.resolutionTrace,
            fallbackReason: roleRuntime.fallbackReason ?? null,
          },
          systemPrompt,
          devEnvironmentContext,
          stableCutoff,
          promptSegments,
          skippedPromptSegments,
          history: args.history,
          toolContext: args.toolContext,
          allowedTools,
        })
      )
      args.events.emitRuntime(ChatRuntimeEvents.turnStart(turn))
      this.log.debug('turn start', { turn })

      // ToolExecutor 在单轮内收集并执行 tool calls；每轮新建，避免跨轮状态污染。
      const executor = new ToolExecutor(args.toolContext, args.events, this.toolRegistry)
      try {
        // TODO[主链路-30]: 进入单轮流式调用；executeStreamTurn 内部会调用 AI SDK streamText。
        const turnResult = await this.turnHelper.executeStreamTurn({
          provider: roleRuntime.provider,
          model: roleRuntime.model,
          modelRequestOptions: roleRuntime.modelRequestOptions,
          systemPrompt,
          history: args.history,
          toolContext: args.toolContext,
          allowTools: allowedTools,
          executor,
          events: args.events,
          abortSignal: args.abortController.signal,
          turn,
        })
        if (turnResult.hasToolUse) {
          // TODO[主链路-31]: 如果本轮模型发起工具调用，先把工具结果写回 history，然后 continue 进入下一轮 LLM。
          await this.turnHelper.appendToolResultsToHistory(args.history, executor)
          // postToolCodingReminder 已移到无工具调用轮（收尾阶段）统一注入，避免每次写文件都触发一次。
          args.events.emitRuntime(ChatRuntimeEvents.turnEnd(turn))
          this.log.debug('turn end', { turn })
          continue
        }

        // TODO[主链路-32]: 如果本轮没有工具调用，通常表示模型完成回答；先注入 postEditReminder，再走自动验证 gate。
        // postEditReminder 在收尾轮统一注入：只在模型真正停下来时才提醒，不在每次写文件后都触发。
        const postEditReminder = await buildPostToolCodingReminder(args.toolContext)
        if (postEditReminder) {
          args.history.push({
            role: 'user',
            content: postEditReminder,
          })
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
          // 自动验证 gate 需要模型继续修复/解释时，作为 user 消息追加并继续下一轮。
          args.history.push({
            role: 'user',
            content: verificationGate.followupMessage,
          })
          args.events.emitRuntime(ChatRuntimeEvents.turnEnd(turn))
          this.log.debug('turn blocked by verification gate', { turn })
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

    this.runtimeHelper.emitMaxStepsReached(args.maxSteps, args.events, this.log)
    return { status: 'max-steps' }
  }

  /** 清洗和压缩 history，保证模型请求结构合法并尽量留在上下文预算内。 */
  private prepareHistory(
    model: string,
    systemPrompt: string,
    history: ModelMessage[],
    turn: number,
    events: ExecutionEventBus,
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
        mode: 'solo',
        turn,
        removedMessages: sanitization.removedMessages,
        changedMessages: sanitization.changedMessages,
        remainingMessages: history.length,
      })
    }

    this.ensureNonEmptyHistory(history, originalHistory, turn)

    // 压缩会保留近期上下文并摘要旧消息，避免 prompt + tools + history 超过窗口。
    const compaction = this.historyHelper.compactHistory(
      model,
      systemPrompt,
      history,
      contextUsageOptions
    )
    if (compaction.compacted) {
      history.splice(0, history.length, ...compaction.history)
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
      this.log.warn('history compacted', {
        mode: 'solo',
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

    // 没触发压缩但水位较高时记录日志，方便追查上下文膨胀。
    if (compaction.estimatedBefore.percent >= this.historyHelper.getHighWatermarkPercent()) {
      this.log.info('context usage high', {
        mode: 'solo',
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

  /** 构造上下文估算参数，把工具描述和 schema 预留也算进预算。 */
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

  /** 极端情况下清洗/压缩把 history 清空时，用原始历史构造兜底消息。 */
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
    this.log.warn('solo-mode history unexpectedly empty; fallback restored', {
      turn,
      fallbackMessages: history.length,
    })
  }
}

export { AgentSoloModeStreamLoop }
export type { SoloModeStreamLoopResult, ExecuteSoloModeStreamLoopArgs }
