import type { ModelMessage, ToolSet } from 'ai'

import { AppError } from '@velaros/core/error'
import type { ScopedLog } from '@velaros/core/logger'
import type { ChatRuntimeEvent } from '@velaros/core/types'
import { ChatRuntimeEvents } from '@velaros/core/types'

import {
  buildToolPayloadRefsForProviderMessages,
  collectProviderRequestHistoryToolNames,
  type CompiledProviderRequest,
  type ContextPayloadStore,
} from './context'

/**
 * Stream 与 Query 两条 turn 链路在"把一个 turn 组装成 provider 请求"上的公共逻辑。
 *
 * 这些方法与流式/非流式无关，过去在 StreamTurn 与 QueryTurn 中逐字/近似重复，
 * 漂移风险已经显现（见 docs/agent-pipeline-review.md §1）。这里统一为单一来源，
 * 仅以 `label` 区分日志文案，其余行为对两条链路严格一致。
 */

interface ProviderTurnPayloadContext {
  sessionId?: string
  contextPayloadStore?: ContextPayloadStore
}

interface ToolSchemaCharEstimatorRegistry<TContext> {
  estimateToolSerializedCharsByName?: (
    toolContext: TContext,
    allowedTools?: string[]
  ) => Record<string, number>
}

interface ContextUsageEmitTarget {
  events?: { emitRuntime?: (event: ChatRuntimeEvent) => void }
  turn: LooseOptional<number>
  model: string
}

interface ProviderToolNamePlan {
  providerToolNames: string[] | undefined
  historyToolNames: string[]
}

class ProviderTurnRequestHelper {
  constructor(
    private readonly log: ScopedLog,
    private readonly label: 'stream' | 'query'
  ) {}

  /** 序列化体积估算；JSON.stringify 失败时回退到字符串长度。 */
  public estimateSerializedChars(value: unknown): number {
    try {
      return JSON.stringify(value)?.length ?? String(value).length
    } catch (error) {
      this.log.warn('estimateSerializedChars JSON.stringify failed, using string length fallback', {
        error,
      })
      return String(value).length
    }
  }

  /** 合并 allow-list 与历史中出现过的工具名，排序去重；无 allow-list 时返回 undefined。 */
  public resolveProviderToolNames(
    history: readonly ModelMessage[],
    allowTools?: readonly string[]
  ): string[] | undefined {
    return this.resolveProviderToolNamePlan(history, allowTools).providerToolNames
  }

  public resolveProviderToolNamePlan(
    history: readonly ModelMessage[],
    allowTools?: readonly string[]
  ): ProviderToolNamePlan {
    const historyToolNames = collectProviderRequestHistoryToolNames(history)
    if (!allowTools) return {
        providerToolNames: undefined,
        historyToolNames,
      }

    return {
      providerToolNames: [...new Set([...allowTools, ...historyToolNames])].sort((left, right) =>
        left.localeCompare(right)
      ),
      historyToolNames,
    }
  }

  /**
   * 解析每个工具的 schema 字符数：优先用预备值，其次用注册表实测，最后回退到逐工具序列化。
   */
  public resolveToolSchemaChars<TContext>(
    toolRegistry: ToolSchemaCharEstimatorRegistry<TContext>,
    toolContext: TContext,
    allowTools: readonly string[] | undefined,
    tools: ToolSet,
    preparedToolSchemaChars?: Readonly<Record<string, number>>
  ): Record<string, number> {
    const toolNames = allowTools ? [...allowTools] : Object.keys(tools)
    if (
      preparedToolSchemaChars &&
      toolNames.every((toolName) =>
        Object.prototype.hasOwnProperty.call(preparedToolSchemaChars, toolName)
      )
    ) return Object.fromEntries(
        toolNames.map((toolName) => [toolName, Math.max(0, preparedToolSchemaChars[toolName] ?? 0)])
      )

    const measured = toolRegistry.estimateToolSerializedCharsByName?.(toolContext, toolNames)
    if (measured) return measured

    return Object.fromEntries(
      Object.entries(tools).map(([toolName, tool]) => [
        toolName,
        this.estimateSerializedChars(tool),
      ])
    )
  }

  /** 为本轮 provider 消息构建工具 payload 引用；无 session/store 或无引用时返回 undefined。 */
  public async buildToolPayloadRefs(
    toolContext: ProviderTurnPayloadContext,
    messages: ModelMessage[]
  ): Promise<Record<string, string> | undefined> {
    if (!toolContext.sessionId || !toolContext.contextPayloadStore) return undefined

    const refs = await buildToolPayloadRefsForProviderMessages({
      sessionId: toolContext.sessionId,
      messages,
      store: toolContext.contextPayloadStore,
    })

    return Object.keys(refs).isEmpty ? undefined : refs
  }

  /** 编译结果判定为不可发送时抛上下文超限错误，否则放行。 */
  public assertProviderRequestAllowed(
    compiledRequest: CompiledProviderRequest,
    turn: LooseOptional<number>
  ): void {
    if (compiledRequest.decision.okToSend) return

    this.log.warn(`compiled ${this.label} request blocked before provider send`, {
      turn: toNullable(turn),
      percent: compiledRequest.estimate.percent,
      tokenPercent: compiledRequest.estimate.tokenPercent,
      payloadPercent: compiledRequest.estimate.payloadPercent,
      pressureKind: compiledRequest.decision.pressureKind,
      ledgerEntries: compiledRequest.ledger.length,
    })
    throw new AppError(
      'context_length_exceeded',
      compiledRequest.decision.reason,
      undefined,
      {
        source: 'provider-request-compiler',
        turn: toNullable(turn),
        percent: compiledRequest.estimate.percent,
        pressureKind: compiledRequest.decision.pressureKind,
        requestFingerprint: compiledRequest.requestFingerprint,
      }
    )
  }

  /** 上报本轮上下文用量估算（来源标记为 provider-request-compiler）。 */
  public emitContextUsageEstimate(
    compiledRequest: CompiledProviderRequest,
    target: ContextUsageEmitTarget
  ): void {
    target.events?.emitRuntime?.(
      ChatRuntimeEvents.contextUsageEstimate({
        ...compiledRequest.estimate,
        turn: toNullable(target.turn),
        model: target.model,
        source: 'provider-request-compiler',
        pressureKind: compiledRequest.decision.pressureKind,
        ledger: compiledRequest.ledger,
        zoneDiagnostics: compiledRequest.decision.zoneDiagnostics,
        reclaimAttempts: compiledRequest.reclaimAttempts ?? 0,
        requestFingerprint: compiledRequest.requestFingerprint,
      })
    )
  }
}

export { ProviderTurnRequestHelper }
export type { ProviderToolNamePlan, ProviderTurnPayloadContext }
