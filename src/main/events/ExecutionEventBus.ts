import type {
  AgentEvent,
  ChatRuntimeEvent,
  StreamAssistantRawPayload,
  StreamExecutionGraphPayload,
  StreamReasoningPayload,
  StreamStatePayload,
  StreamToolCallPayload,
  StreamToolResultPayload,
  StreamTurnContextPayload,
} from '@shared/types'

interface ExecutionEventBusHandlers {
  agent?: (event: AgentEvent) => void
  state?: (payload: StreamStatePayload) => void
  debug?: (payload: StreamExecutionGraphPayload) => void
}

class ExecutionEventBus {
  constructor(private readonly handlers: ExecutionEventBusHandlers = {}) {}

  static noop(): ExecutionEventBus {
    return new ExecutionEventBus()
  }

  withAgentTap(tap: (event: AgentEvent) => void): ExecutionEventBus {
    return new ExecutionEventBus({
      agent: (event) => {
        tap(event)
        this.emitAgent(event)
      },
      state: (payload) => this.emitState(payload),
      debug: (payload) => this.emitDebug(payload),
    })
  }

  emitAgent(event: AgentEvent): void {
    this.handlers.agent?.(event)
  }

  emitRuntime(payload: ChatRuntimeEvent): void {
    this.emitAgent({
      type: 'runtime',
      payload,
    })
  }

  emitTextDelta(text: string): void {
    this.emitAgent({
      type: 'text-delta',
      text,
    })
  }

  emitReasoningDelta(payload: StreamReasoningPayload): void {
    this.emitAgent({
      type: 'reasoning-delta',
      id: payload.id,
      text: payload.text,
    })
  }

  emitTurnContext(payload: StreamTurnContextPayload): void {
    this.emitAgent({
      type: 'turn-context',
      payload,
    })
  }

  emitAssistantRaw(payload: StreamAssistantRawPayload): void {
    this.emitAgent({
      type: 'assistant-raw',
      payload,
    })
  }

  emitToolStart(payload: StreamToolCallPayload): void {
    this.emitAgent({
      type: 'tool-start',
      toolCallId: payload.toolCallId,
      toolName: payload.toolName,
      args: payload.args,
    })
  }

  emitToolDone(payload: StreamToolResultPayload): void {
    this.emitAgent({
      type: 'tool-done',
      toolCallId: payload.toolCallId,
      result: payload.result,
      error: payload.error,
    })
  }

  emitState(payload: StreamStatePayload): void {
    this.handlers.state?.(payload)
  }

  emitDebug(payload: StreamExecutionGraphPayload): void {
    this.handlers.debug?.(payload)
  }
}

export { ExecutionEventBus }
export type { ExecutionEventBusHandlers }
