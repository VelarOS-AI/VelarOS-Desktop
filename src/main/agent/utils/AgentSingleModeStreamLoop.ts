import type { ModelMessage } from 'ai'
import type { AgentRoleResolution } from '../AgentRoleEngine'
import type { AgentConfig, ToolContext } from '../../tools/ToolTypes'
import { ChatRuntimeEvents } from '@shared/types'
import type { ChatConfig, SystemConfig } from '@shared/types'
import { ToolExecutor } from '../ToolExecutor'
import { AgentRunContextHelper } from './AgentRunContextHelper'
import { AgentHistoryHelper } from './AgentHistoryHelper'
import { AgentRuntimeHelper } from './AgentRuntimeHelper'
import { AgentTurnHelper } from './AgentTurnHelper'
import { buildPostToolCodingReminder, runAutomaticVerification } from './AutoVerificationHelper'
import type { ToolRegistry } from '../../tools/ToolRegistry'
import type { ExecutionEventBus } from '../../events/ExecutionEventBus'

interface ExecuteSingleModeStreamLoopArgs {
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

type SingleModeStreamLoopResult =
  | { status: 'completed' }
  | { status: 'aborted' | 'max-steps' | 'error' }

class AgentSingleModeStreamLoop {
  private readonly log = Log.tag('AgentSingleModeStreamLoop')

  constructor(
    private readonly runtimeHelper: AgentRuntimeHelper,
    private readonly turnHelper: AgentTurnHelper,
    private readonly historyHelper: AgentHistoryHelper,
    private readonly runContextHelper: AgentRunContextHelper,
    private readonly toolRegistry: ToolRegistry
  ) {}

  async execute(args: ExecuteSingleModeStreamLoopArgs): Promise<SingleModeStreamLoopResult> {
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
      } = await this.runContextHelper.buildSingleModeSystemPrompt({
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

      this.prepareHistory(
        roleRuntime.model,
        systemPrompt,
        args.history,
        turn,
        args.events,
        roleRuntime.contextWindow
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
    contextWindow?: number
  ): void {
    const originalHistory = [...history]
    const sanitization = this.historyHelper.sanitizeHistory(history)
    if (sanitization.removedMessages > 0) {
      history.splice(0, history.length, ...sanitization.history)
      this.log.warn('history sanitized', {
        mode: 'single',
        turn,
        removedMessages: sanitization.removedMessages,
        remainingMessages: history.length,
      })
    }

    this.ensureNonEmptyHistory(history, originalHistory, turn)

    const compaction = this.historyHelper.compactHistory(
      model,
      systemPrompt,
      history,
      contextWindow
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
        mode: 'single',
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
        mode: 'single',
        turn,
        estimatedTokens: compaction.estimatedBefore.estimatedTokens,
        contextWindow: compaction.estimatedBefore.contextWindow,
        percent: compaction.estimatedBefore.percent,
        historyMessages: history.length,
      })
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
    this.log.warn('single-mode history unexpectedly empty; fallback restored', {
      turn,
      fallbackMessages: history.length,
    })
  }
}

export { AgentSingleModeStreamLoop }
export type { SingleModeStreamLoopResult, ExecuteSingleModeStreamLoopArgs }
