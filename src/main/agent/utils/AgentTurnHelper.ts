import type { ModelMessage, TextStreamPart, ToolSet } from 'ai'
import { AppError } from '@shared/error'
import type { TurnState } from '../../tools/ToolTypes'
import type { ToolRegistry } from '../../tools/ToolRegistry'
import type { ToolExecutor } from '../ToolExecutor'
import { AgentConnectionRetryHelper } from './AgentConnectionRetryHelper'
import { sanitizeHistoryForProvider } from './AgentModelHistoryRequestHelper'
import {
  AgentQueryTurnHelper,
  type ExecuteQueryTurnArgs,
  type QueryTurnResult,
} from './AgentQueryTurnHelper'
import {
  AgentStreamTurnHelper,
  type ExecuteStreamTurnArgs,
  type StreamTurnResult,
} from './AgentStreamTurnHelper'
import {
  AgentTurnHistoryHelper,
  type AssistantContentPart,
} from './AgentTurnHistoryHelper'

export type { ExecuteQueryTurnArgs, ExecuteStreamTurnArgs, QueryTurnResult, StreamTurnResult }

class AgentTurnHelper {
  private readonly connectionRetryHelper = new AgentConnectionRetryHelper()
  private readonly turnHistoryHelper = new AgentTurnHistoryHelper()
  private readonly queryTurnHelper: AgentQueryTurnHelper
  private readonly streamTurnHelper: AgentStreamTurnHelper

  constructor(private readonly toolRegistry: ToolRegistry) {
    this.queryTurnHelper = new AgentQueryTurnHelper(toolRegistry, this.turnHistoryHelper)
    this.streamTurnHelper = new AgentStreamTurnHelper(
      toolRegistry,
      this.connectionRetryHelper,
      this.turnHistoryHelper
    )
  }

  async executeStreamTurn(args: ExecuteStreamTurnArgs): Promise<StreamTurnResult> {
    return this.streamTurnHelper.executeStreamTurn(args)
  }

  async appendToolResultsToHistory(history: ModelMessage[], executor: ToolExecutor): Promise<void> {
    await this.turnHistoryHelper.appendToolResultsToHistory(history, executor)
  }

  async executeQueryTurn(args: ExecuteQueryTurnArgs): Promise<QueryTurnResult> {
    return this.queryTurnHelper.executeQueryTurn(args)
  }

  getAllowedSubAgentTools(tools?: string[]): string[] {
    return tools ? [...tools] : [...this.toolRegistry.names]
  }

  private async consumeAssistantStream(
    fullStream: AsyncIterable<TextStreamPart<ToolSet>>,
    turnState: TurnState,
    args: Pick<ExecuteStreamTurnArgs, 'abortSignal' | 'executor' | 'events' | 'model' | 'toolContext'>
  ): Promise<AssistantContentPart[]> {
    return this.streamTurnHelper.consumeAssistantStream(fullStream, turnState, args)
  }

  private async runWithConnectionRetry<T>(
    operation: () => Promise<T>,
    options: {
      phase: 'stream' | 'query'
      turn: number | null
      abortSignal: AbortSignal
      hasVisibleOutput?: () => boolean
      hasToolUse?: () => boolean
      onRetry?: (error: AppError, attempt: number) => void
    }
  ): Promise<T> {
    return this.connectionRetryHelper.runWithConnectionRetry(operation, options)
  }

  private shouldRetryConnectionError(
    error: unknown,
    attempt: number,
    options: {
      abortSignal: AbortSignal
      hasVisibleOutput?: () => boolean
      hasToolUse?: () => boolean
    }
  ): boolean {
    return this.connectionRetryHelper.shouldRetryConnectionError(error, attempt, options)
  }

  private isTransientConnectionError(error: AppError): boolean {
    return this.connectionRetryHelper.isTransientConnectionError(error)
  }

  private buildErrorFingerprint(error: unknown, depth = 0): string {
    return this.connectionRetryHelper.buildErrorFingerprint(error, depth)
  }

  private getRetryDelayMs(_attempt: number): number {
    return this.connectionRetryHelper.getRetryDelayMs(_attempt)
  }

  private appendAssistantMessage(
    history: ModelMessage[],
    assistantContent: AssistantContentPart[]
  ): void {
    this.turnHistoryHelper.appendAssistantMessage(history, assistantContent)
  }

  private sanitizeHistoryForProvider(
    history: ModelMessage[],
    phase: 'stream' | 'query',
    turn: number | null
  ): ModelMessage[] {
    return sanitizeHistoryForProvider(history, phase, turn)
  }
}

export { AgentTurnHelper }
