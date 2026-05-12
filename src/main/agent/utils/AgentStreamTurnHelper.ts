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
import { AgentTurnHistoryHelper, type AssistantContentPart } from './AgentTurnHistoryHelper'
import { sanitizeHistoryForProvider, buildWorkspaceHistorySanitizeOptions } from './AgentModelHistoryRequestHelper'

export interface ExecuteStreamTurnArgs {
  /** 当前 provider 的 LanguageModel factory。 */
  provider: AgentProvider
  /** 具体模型 id。 */
  model: string
  /** 温度、推理强度等模型请求选项。 */
  modelRequestOptions?: ModelRequestOptions
  /** 本轮 system prompt。 */
  systemPrompt: string
  /** 当前消息历史；本 helper 会在成功后追加 assistant 消息。 */
  history: ModelMessage[]
  /** 工具执行上下文。 */
  toolContext: ToolContext
  /** 本轮允许暴露给模型的工具名。 */
  allowTools?: string[]
  /** 本轮工具执行器。 */
  executor: ToolExecutor
  /** 向 UI 输出事件。 */
  events: ExecutionEventBus
  /** 取消信号。 */
  abortSignal: AbortSignal
  /** 当前轮次。 */
  turn: number
}

export interface StreamTurnResult {
  /** 本轮 assistant 是否产生过 tool call。 */
  hasToolUse: boolean
}

/**
 * 单轮流式模型调用 helper。
 *
 * 它负责调用 AI SDK streamText、处理连接重试、消费 fullStream、
 * 追加 assistant 消息，并把原始 assistant 内容发到 debug stream。
 */
class AgentStreamTurnHelper {
  /** 逐块消费 fullStream，并把文本/tool call 分发到事件总线和 ToolExecutor。 */
  private readonly streamConsumerHelper: AgentStreamConsumerHelper

  constructor(
    /** 用于生成当前可见 AI tools。 */
    private readonly toolRegistry: ToolRegistry,
    /** 网络/供应商瞬断重试策略。 */
    private readonly connectionRetryHelper: AgentConnectionRetryHelper,
    /** assistant/tool 历史拼接工具。 */
    private readonly turnHistoryHelper: AgentTurnHistoryHelper
  ) {
    this.streamConsumerHelper = new AgentStreamConsumerHelper(toolRegistry)
  }

  /** 执行单个 stream turn。 */
  async executeStreamTurn(args: ExecuteStreamTurnArgs): Promise<StreamTurnResult> {
    const turnState = this.createTurnState(args.turn)
    // TODO[主链路-40]: 连接重试包住真正的模型请求；只有还没产生可见输出/工具副作用时才允许重试。
    const assistantContent = await this.connectionRetryHelper.runWithConnectionRetry(
      async () => {
        this.resetTurnState(turnState)
        // TODO[主链路-41]: 本轮真正发起 LLM streamText 请求；system/history/tools/model 都在这里交给 AI SDK，重试边界由 AgentConnectionRetryHelper 控制。
        const stream = streamText<ToolSet>({
          model: args.provider(args.model, args.modelRequestOptions),
          system: args.systemPrompt,
          messages: sanitizeHistoryForProvider(
            args.history,
            'stream',
            args.turn,
            buildWorkspaceHistorySanitizeOptions(args.toolContext.codingSession),
          ),
          tools: this.toolRegistry.toAiTools(args.toolContext, args.allowTools),
          abortSignal: args.abortSignal,
          maxRetries: AiSdkMaxRetries,
          includeRawChunks: true,
          onError: () => undefined,
        })

        // TODO[主链路-42]: fullStream 消费阶段会把文本增量发给 UI，并在遇到 tool-call 时立即 enqueue 工具执行。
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
    // TODO[主链路-43]: stream 结束后把 assistant 文本/tool-call 写回 history；如果有工具，外层 loop 会继续追加 tool result。
    this.turnHistoryHelper.appendAssistantMessage(args.history, assistantContent)
    args.events.emitAssistantRaw({
      kind: 'assistant-raw',
      turn: args.turn,
      content: this.turnHistoryHelper.toAssistantRawContent(assistantContent),
    })
    return { hasToolUse: turnState.hasToolUse }
  }

  /** 对外暴露给 AgentTurnHelper 的 stream 消费入口。 */
  async consumeAssistantStream(
    fullStream: AsyncIterable<TextStreamPart<ToolSet>>,
    turnState: TurnState,
    args: ConsumeAssistantStreamArgs
  ): Promise<AssistantContentPart[]> {
    return this.streamConsumerHelper.consumeAssistantStream(fullStream, turnState, args)
  }

  /** 初始化本轮状态。 */
  private createTurnState(turn: number): TurnState {
    return {
      turn,
      hasToolUse: false,
      accumulatedText: '',
      hasVisibleOutput: false,
    }
  }

  /** retry 前重置本轮累积状态。 */
  private resetTurnState(turnState: TurnState): void {
    turnState.hasToolUse = false
    turnState.accumulatedText = ''
    turnState.hasVisibleOutput = false
  }
}

export { AgentStreamTurnHelper }
