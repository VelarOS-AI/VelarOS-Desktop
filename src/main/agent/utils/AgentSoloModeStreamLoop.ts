import type { ModelMessage } from 'ai'
import type { AgentRoleResolution } from '../AgentRoleEngine'
import type { AgentConfig, ToolContext } from '../../tools/ToolTypes'
import { ChatRuntimeEvents } from '@shared/types'
import type { ChatConfig, SystemConfig } from '@shared/types'
import type { EstimateContextUsageOptions } from '@shared/utils/contextUsage'
import { ToolExecutor } from '../ToolExecutor'
import { AgentRunContextHelper } from './AgentRunContextHelper'
import { AgentHistoryHelper } from './AgentHistoryHelper'
import { AgentRuntimeHelper } from './AgentRuntimeHelper'
import { AgentTurnHelper } from './AgentTurnHelper'
import { buildPostToolCodingReminder, runAutomaticVerification } from './AutoVerificationHelper'
import type { ToolRegistry } from '../../tools/ToolRegistry'
import type { ExecutionEventBus } from '../../events/ExecutionEventBus'

interface ExecuteSoloModeStreamLoopArgs {
  history: ModelMessage[]
  config: AgentConfig
  chatConfig: ChatConfig
  systemConfig: SystemConfig
  abortController: AbortController
  maxSteps: number
  toolContext: ToolContext
  resolution: AgentRoleResolution
  events: ExecutionEventBus
}

type SoloModeStreamLoopResult =
  | { status: 'completed' }
  | { status: 'aborted' | 'max-steps' | 'error' }

class AgentSoloModeStreamLoop {
  private readonly log = Log.tag('AgentSoloModeStreamLoop')

  constructor(
    private readonly runtimeHelper: AgentRuntimeHelper,
    private readonly turnHelper: AgentTurnHelper,
    private readonly historyHelper: AgentHistoryHelper,
    private readonly runContextHelper: AgentRunContextHelper,
    private readonly toolRegistry: ToolRegistry
  ) {}

  async execute(args: ExecuteSoloModeStreamLoopArgs): Promise<SoloModeStreamLoopResult> {
    for (let turn = 1; turn <= args.maxSteps; turn += 1) {
      if (args.abortController.signal.aborted) {
        this.runtimeHelper.emitAbort(args.events)
        return { status: 'aborted' }
      }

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
      const roleRuntime = await this.runtimeHelper.resolveRoleRuntime(args.config, {
        providerRuntimeConfigs: args.systemConfig.providerRuntimeConfigs,
        openRouter: args.systemConfig.openRouter,
      })
      const allowedTools = args.config.tools
        ? args.config.tools.filter((toolName) => args.resolution.allowedTools.includes(toolName))
        : args.resolution.allowedTools
      const contextUsageOptions = this.buildContextUsageOptions(
        args.toolContext,
        allowedTools,
        roleRuntime.contextWindow
      )

      this.prepareHistory(
        roleRuntime.model,
        systemPrompt,
        args.history,
        turn,
        args.events,
        contextUsageOptions
      )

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

      const executor = new ToolExecutor(args.toolContext, args.events, this.toolRegistry)
      try {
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
          await this.turnHelper.appendToolResultsToHistory(args.history, executor)
          const postToolReminder = await buildPostToolCodingReminder(args.toolContext)
          if (postToolReminder) {
            args.history.push({
              role: 'user',
              content: postToolReminder,
            })
          }
          args.events.emitRuntime(ChatRuntimeEvents.turnEnd(turn))
          this.log.debug('turn end', { turn })
          continue
        }

        const verificationGate = await runAutomaticVerification({
          mode: args.systemConfig.autoVerificationMode,
          toolContext: args.toolContext,
          turn,
          events: args.events,
        })

        if (verificationGate.followupMessage) {
          args.history.push({
            role: 'user',
            content: verificationGate.followupMessage,
          })
          args.events.emitRuntime(ChatRuntimeEvents.turnEnd(turn))
          this.log.debug('turn blocked by verification gate', { turn })
          continue
        }
      } catch (error) {
        this.runtimeHelper.handleStreamError(
          error,
          turn,
          args.abortController.signal,
          args.events,
          this.log
        )
        return { status: 'error' }
      }

      args.events.emitRuntime(ChatRuntimeEvents.turnEnd(turn))
      this.log.debug('agent done', { turns: turn })
      return { status: 'completed' }
    }

    this.runtimeHelper.emitMaxStepsReached(args.maxSteps, args.events, this.log)
    return { status: 'max-steps' }
  }

  private prepareHistory(
    model: string,
    systemPrompt: string,
    history: ModelMessage[],
    turn: number,
    events: ExecutionEventBus,
    contextUsageOptions: EstimateContextUsageOptions
  ): void {
    const originalHistory = [...history]
    const sanitization = this.historyHelper.sanitizeHistory(history)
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
    this.log.warn('solo-mode history unexpectedly empty; fallback restored', {
      turn,
      fallbackMessages: history.length,
    })
  }
}

export { AgentSoloModeStreamLoop }
export type { SoloModeStreamLoopResult, ExecuteSoloModeStreamLoopArgs }
