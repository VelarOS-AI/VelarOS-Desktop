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
import { AgentTurnHistoryHelper, type AssistantContentPart } from './AgentTurnHistoryHelper'

export type { ExecuteQueryTurnArgs, ExecuteStreamTurnArgs, QueryTurnResult, StreamTurnResult }

/**
 * Agent turn 门面。
 *
 * 这个类把 stream turn、query turn、history 拼接、连接重试等 helper 统一挂在一起。
 * 许多 private 方法是为了兼容旧测试/内部访问形态而保留的薄代理。
 */
class AgentTurnHelper {
  /** 网络/连接类错误重试策略。 */
  private readonly connectionRetryHelper = new AgentConnectionRetryHelper()
  /** assistant/tool 消息历史拼接。 */
  private readonly turnHistoryHelper = new AgentTurnHistoryHelper()
  /** 非流式 query turn helper。 */
  private readonly queryTurnHelper: AgentQueryTurnHelper
  /** 流式 stream turn helper。 */
  private readonly streamTurnHelper: AgentStreamTurnHelper

  constructor(private readonly toolRegistry: ToolRegistry) {
    this.queryTurnHelper = new AgentQueryTurnHelper(toolRegistry, this.turnHistoryHelper)
    this.streamTurnHelper = new AgentStreamTurnHelper(
      toolRegistry,
      this.connectionRetryHelper,
      this.turnHistoryHelper
    )
  }

  /** 执行一轮流式模型调用。 */
  async executeStreamTurn(args: ExecuteStreamTurnArgs): Promise<StreamTurnResult> {
    // TODO[主链路-38]: turn 门面把“一轮流式模型调用”交给 AgentStreamTurnHelper，后者负责 streamText 和 assistant/tool 历史拼接。
    return this.streamTurnHelper.executeStreamTurn(args)
  }

  /** 等待工具执行完成，并把结果追加到 history。 */
  async appendToolResultsToHistory(history: ModelMessage[], executor: ToolExecutor): Promise<void> {
    // TODO[主链路-39]: 工具调用完成后必须追加 tool result 到 history，下一轮模型才能看到工具输出。
    await this.turnHistoryHelper.appendToolResultsToHistory(history, executor)
  }

  /** 执行一轮子 Agent query 模型调用。 */
  async executeQueryTurn(args: ExecuteQueryTurnArgs): Promise<QueryTurnResult> {
    return this.queryTurnHelper.executeQueryTurn(args)
  }

  /** 子 Agent 默认可用全部工具；调用方可传入列表进一步收窄。 */
  getAllowedSubAgentTools(tools?: string[]): string[] {
    return tools ? [...tools] : [...this.toolRegistry.names]
  }

  private async consumeAssistantStream(
    fullStream: AsyncIterable<TextStreamPart<ToolSet>>,
    turnState: TurnState,
    args: Pick<
      ExecuteStreamTurnArgs,
      'abortSignal' | 'executor' | 'events' | 'model' | 'toolContext'
    >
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
