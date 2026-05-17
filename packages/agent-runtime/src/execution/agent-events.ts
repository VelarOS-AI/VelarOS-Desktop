import type {
  AgentEvent,
  ExecutionEventSeverity,
  StreamStatePayload,
} from '@velaros/core/types'
import { compactToolResultForDisplay } from '@velaros/core/utils/toolResultSerialization'

import type { ExecutionAgentEventLedgerStore } from './store-types'

/**
 * Agent 事件账本。
 *
 * AgentRunner 在执行过程中发出的事件（turn-context/assistant-raw/runtime/tool-start/tool-done）
 * 会经过 ExecutionService 的 tap 转交给本类，落到 ExecutionRecord.events 时间线供调试面板回放。
 * 高频的 text-delta/reasoning-delta 不入账本，避免账本爆炸。
 */
class ExecAgentEvents {
  constructor(
    private readonly store: ExecutionAgentEventLedgerStore,
    private readonly emitExecutionDebug: (executionId: string) => void
  ) {}

  public appendAgentEvent(executionId: string, event: AgentEvent): void {
    const execution = this.store.get(executionId)
    if (!execution) {
      return
    }

    const currentTaskId = execution.currentTaskId

    switch (event.type) {
      case 'text-delta':
      case 'reasoning-delta':
        return
      case 'turn-context':
        this.store.appendEvent(executionId, {
          kind: 'turn-context-captured',
          severity: 'info',
          title: '运行上下文已捕获',
          message: `第 ${event.payload.turn} 轮 · ${event.payload.roleLabel}`,
          taskId: currentTaskId,
          planStepId: null,
          payload: {
            turn: event.payload.turn,
            roleId: event.payload.roleId,
            roleLabel: event.payload.roleLabel,
            workflowType: event.payload.workflowType,
            provider: (isPresent(event.payload.roleRuntimeModel?.provider) ? event.payload.roleRuntimeModel?.provider : null),
            model: (isPresent(event.payload.roleRuntimeModel?.model) ? event.payload.roleRuntimeModel?.model : null),
            contextWindow: (isPresent(event.payload.roleRuntimeModel?.contextWindow) ? event.payload.roleRuntimeModel?.contextWindow : null),
            allowedTools: event.payload.allowedTools,
            enabledToolCategories: event.payload.enabledToolCategories,
            promptSegmentCount: event.payload.promptSegments.length,
            skippedPromptSegmentCount: event.payload.skippedPromptSegments.length,
            messageCount: event.payload.messages.length,
          },
        })
        return
      case 'assistant-raw':
        this.store.appendEvent(executionId, {
          kind: 'assistant-output-captured',
          severity: 'info',
          title: '助手输出已捕获',
          message: `第 ${event.payload.turn} 轮`,
          taskId: currentTaskId,
          planStepId: null,
          payload: {
            turn: event.payload.turn,
            contentShape: this.describeAssistantRawContent(event.payload.content),
          },
        })
        this.emitExecutionDebug(executionId)
        return
      case 'runtime':
        this.store.appendEvent(executionId, {
          kind: 'runtime-state-captured',
          severity: this.resolveRuntimeEventSeverity(event.payload.kind),
          title: '运行状态已记录',
          message: event.payload.kind,
          taskId: currentTaskId,
          planStepId: null,
          payload: compactToolResultForDisplay(event.payload) as Record<string, unknown>,
        })
        this.emitExecutionDebug(executionId)
        return
      case 'tool-start':
        this.store.appendEvent(executionId, {
          kind: 'tool-call-started',
          severity: 'info',
          title: '工具调用已开始',
          message: event.toolName,
          taskId: currentTaskId,
          planStepId: null,
          payload: {
            toolCallId: event.toolCallId,
            toolName: event.toolName,
            args: compactToolResultForDisplay(event.args),
          },
        })
        this.emitExecutionDebug(executionId)
        return
      case 'tool-done':
        this.store.appendEvent(executionId, {
          kind: 'tool-call-completed',
          severity: event.error ? 'error' : 'success',
          title: event.error ? '工具调用失败' : '工具调用完成',
          message: event.error ?? event.toolCallId,
          taskId: currentTaskId,
          planStepId: null,
          payload: {
            toolCallId: event.toolCallId,
            error: (isPresent(event.error) ? event.error : null),
            result: compactToolResultForDisplay(event.result),
          },
        })
        this.emitExecutionDebug(executionId)
        return
    }
  }

  private resolveRuntimeEventSeverity(kind: StreamStatePayload['kind']): ExecutionEventSeverity {
    switch (kind) {
      case 'done':
        return 'success'
      case 'aborted':
      case 'max-steps':
        return 'warning'
      case 'error':
        return 'error'
      default:
        return 'info'
    }
  }

  private describeAssistantRawContent(content: unknown): Record<string, unknown> {
    if (!Array.isArray(content)) {
      return {
        type: typeof content,
      }
    }

    return {
      type: 'array',
      count: content.length,
      itemTypes: content
        .map((item) =>
          item && typeof item === 'object' && 'type' in item
            ? String((item as { type?: unknown }).type)
            : typeof item
        )
        .slice(0, 20),
    }
  }
}

export { ExecAgentEvents }
export { ExecAgentEvents as ExecutionAgentEventLedger }
