import type { SerializedError } from '@velaros-ai/velaros/core/error'

import type { ChatStreamEvent } from '../types'
import type { StreamErrorPayload, StreamStateKind, StreamStatePayload } from '../types/chatRuntime'

function isTerminalRuntimeKind(kind: StreamStateKind): boolean {
  return kind === 'done' || kind === 'aborted' || kind === 'error'
}

/** 主进程恢复日志与渲染进程共用的终态判定。 */
export function isTerminalChatStreamEvent(event: ChatStreamEvent): boolean {
  return (
    event.type === 'end' ||
    event.type === 'error' ||
    (event.type === 'state' && isTerminalRuntimeKind(event.payload.kind))
  )
}

/** 终态后补 end；运行错误先转成可序列化错误事件。 */
export function materializeChatRuntimeEvents(
  payload: StreamStatePayload,
  toSerializedError: (payload: StreamErrorPayload) => SerializedError
): ChatStreamEvent[] {
  const event: ChatStreamEvent =
    payload.kind === 'error'
      ? { type: 'error', payload: toSerializedError(payload) }
      : { type: 'state', payload }
  return isTerminalRuntimeKind(payload.kind) ? [event, { type: 'end' }] : [event]
}
