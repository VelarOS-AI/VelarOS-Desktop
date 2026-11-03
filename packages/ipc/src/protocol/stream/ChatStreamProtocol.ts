import type { SerializedError } from '@velaros-ai/velaros/core/error'

import type { ChatStreamEvent, StreamStatePayload } from '../index'
import {
  type StreamDonePayload,
  type StreamErrorPayload,
  type StreamStateKind,
  TERMINAL_STREAM_RUNTIME_STATE_KINDS,
  type TerminalStreamRuntimeStateKind,
} from '../index'

/**
 * Chat stream 协议：终态判定与运行状态到流事件的物化。无 session 状态；有状态的部分见渲染端的
 * {@link ChatStreamConsumer} 与主进程的恢复日志。
 */
export class ChatStreamProtocol {
  public isTerminalRuntimeKind(kind: StreamStateKind): kind is TerminalStreamRuntimeStateKind {
    return (TERMINAL_STREAM_RUNTIME_STATE_KINDS as readonly string[]).includes(kind)
  }

  public isDonePayload(payload: StreamStatePayload): payload is StreamDonePayload {
    return payload.kind === 'done'
  }

  public isTerminalEvent(event: ChatStreamEvent): boolean {
    return (
      event.type === 'end' ||
      event.type === 'error' ||
      (event.type === 'state' && this.isTerminalRuntimeKind(event.payload.kind))
    )
  }

  /** 运行状态 → 流事件：done / aborted 之后补一条 end，error 转成错误事件再补 end。 */
  public materializeRuntimeEvents(
    payload: StreamStatePayload,
    toSerializedError: (payload: StreamErrorPayload) => SerializedError
  ): ChatStreamEvent[] {
    switch (payload.kind) {
      case 'done':
      case 'aborted':
        return [{ type: 'state', payload }, { type: 'end' }]
      case 'error':
        return [{ type: 'error', payload: toSerializedError(payload) }, { type: 'end' }]
      default:
        return [{ type: 'state', payload }]
    }
  }
}

/** 进程内共享的无状态协议实例。 */
export const chatStreamProtocol = new ChatStreamProtocol()
