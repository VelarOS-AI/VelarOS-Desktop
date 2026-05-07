import { streamText } from 'ai'
import type { ModelMessage, TextStreamPart, ToolSet } from 'ai'
import { ChatRuntimeEvents } from '@shared/types'
import type { ModelRequestOptions } from '@shared/types'
import type { ToolContext, TurnState } from '../../tools/ToolTypes'
import type { ToolRegistry } from '../../tools/ToolRegistry'
import type { ToolExecutor } from '../ToolExecutor'
import type { ExecutionEventBus } from '../../events/ExecutionEventBus'
import {
  AgentConnectionRetryHelper,
  AiSdkMaxRetries,
  MaxConnectionRetryAttempts,
} from './AgentConnectionRetryHelper'
import type { AgentProvider } from './AgentRuntimeHelper'
import {
  AgentStreamConsumerHelper,
  type ConsumeAssistantStreamArgs,
} from './AgentStreamConsumerHelper'
import {
  AgentTurnHistoryHelper,
  type AssistantContentPart,
} from './AgentTurnHistoryHelper'
import { sanitizeHistoryForProvider } from './AgentModelHistoryRequestHelper'

export interface ExecuteStreamTurnArgs {
  provider: AgentProvider
  model: string
  modelRequestOptions?: ModelRequestOptions
  systemPrompt: string
  history: ModelMessage[]
  toolContext: ToolContext
  allowTools?: string[]
  executor: ToolExecutor
  events: ExecutionEventBus
  abortSignal: AbortSignal
  turn: number
}

export interface StreamTurnResult {
  hasToolUse: boolean
}

class AgentStreamTurnHelper {
  private readonly streamConsumerHelper: AgentStreamConsumerHelper

  constructor(
    private readonly toolRegistry: ToolRegistry,
    private readonly connectionRetryHelper: AgentConnectionRetryHelper,
    private readonly turnHistoryHelper: AgentTurnHistoryHelper
  ) {
    this.streamConsumerHelper = new AgentStreamConsumerHelper(toolRegistry)
  }

  async executeStreamTurn(args: ExecuteStreamTurnArgs): Promise<StreamTurnResult> {
    const turnState = this.createTurnState(args.turn)
    const assistantContent = await this.connectionRetryHelper.runWithConnectionRetry(
      async () => {
        this.resetTurnState(turnState)
        const stream = streamText<ToolSet>({
          model: args.provider(args.model, args.modelRequestOptions),
          system: args.systemPrompt,
          messages: sanitizeHistoryForProvider(args.history, 'stream', args.turn),
          tools: this.toolRegistry.toAiTools(args.toolContext, args.allowTools),
          abortSignal: args.abortSignal,
          maxRetries: AiSdkMaxRetries,
          includeRawChunks: true,
          onError: () => undefined,
        })

        return this.consumeAssistantStream(stream.fullStream, turnState, args)
      },
      {
        phase: 'stream',
        turn: args.turn,
        abortSignal: args.abortSignal,
        hasVisibleOutput: () => turnState.hasVisibleOutput,
        hasToolUse: () => turnState.hasToolUse,
        onRetry: (_error, attempt) => {
          args.events.emitRuntime(
            ChatRuntimeEvents.reconnecting(attempt, MaxConnectionRetryAttempts)
          )
        },
      }
    )
    this.turnHistoryHelper.appendAssistantMessage(args.history, assistantContent)
    args.events.emitAssistantRaw({
      kind: 'assistant-raw',
      turn: args.turn,
      content: this.turnHistoryHelper.toAssistantRawContent(assistantContent),
    })
    return { hasToolUse: turnState.hasToolUse }
  }

  async consumeAssistantStream(
    fullStream: AsyncIterable<TextStreamPart<ToolSet>>,
    turnState: TurnState,
    args: ConsumeAssistantStreamArgs
  ): Promise<AssistantContentPart[]> {
    return this.streamConsumerHelper.consumeAssistantStream(fullStream, turnState, args)
  }

  private createTurnState(turn: number): TurnState {
    return {
      turn,
      hasToolUse: false,
      accumulatedText: '',
      hasVisibleOutput: false,
    }
  }

  private resetTurnState(turnState: TurnState): void {
    turnState.hasToolUse = false
    turnState.accumulatedText = ''
    turnState.hasVisibleOutput = false
  }
}

export { AgentStreamTurnHelper }
