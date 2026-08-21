import { chatStreamProtocol } from '@velaros-ai/agent'
import type {
  AgentEvent,
  ChatRuntimeEvent,
  ChatStreamEvent,
  StreamErrorPayload,
} from '@velaros-ai/agent/protocol'
import { toOptional } from '@velaros-ai/core'
import type { SerializedError } from '@velaros-ai/core/error'

import { IpcChannel, type IpcEventChannel, type IpcEventPayload } from '@velaros/ipc'

import { chatStreamSnapshotStore } from '../../../../main/chat/StreamSnapshots'
import { typedIpc } from '../../../../main/ipc/TypedIpc'

export interface ScheduledTaskChatStreamSink {
  start: (sourceSessionId: string) => void
  emitAgent: (sourceSessionId: string, event: AgentEvent) => void
  emitRuntime: (sourceSessionId: string, event: ChatRuntimeEvent) => void
}

class ScheduledTaskChatStream implements ScheduledTaskChatStreamSink {
  private readonly serializeError = (payload: StreamErrorPayload): SerializedError => ({
    code: payload.code ?? 'UNKNOWN',
    message: payload.message,
    context: toOptional(payload.context),
  })

  public start(sourceSessionId: string): void {
    chatStreamSnapshotStore.start(sourceSessionId)
  }

  public emitAgent(sourceSessionId: string, event: AgentEvent): void {
    const bridged = chatStreamProtocol.bridgeAgentEvent(event, {
      toSerializedError: this.serializeError,
    })

    for (const output of bridged.outputs) {
      if (output.kind === 'delta') {
        this.broadcast(
          IpcChannel.Chat_StreamDelta,
          chatStreamSnapshotStore.recordDelta(sourceSessionId, output.text)
        )
        continue
      }

      for (const streamEvent of output.events) {
        this.emitStreamEvent(sourceSessionId, streamEvent)
      }
    }
  }

  public emitRuntime(sourceSessionId: string, event: ChatRuntimeEvent): void {
    const streamEvents = chatStreamProtocol.isTerminalRuntimeKind(event.kind)
      ? chatStreamProtocol.materializeRuntimeEvents(event, this.serializeError)
      : chatStreamProtocol.mapExecutionState(event)

    for (const streamEvent of streamEvents) {
      this.emitStreamEvent(sourceSessionId, streamEvent)
    }
  }

  private emitStreamEvent(sourceSessionId: string, event: ChatStreamEvent): void {
    this.broadcast(
      IpcChannel.Chat_StreamEvent,
      chatStreamSnapshotStore.recordEvent(sourceSessionId, event)
    )
  }

  private broadcast<C extends IpcEventChannel>(channel: C, payload: IpcEventPayload<C>): void {
    typedIpc.renderer.broadcast(channel, payload)
  }
}

export const scheduledTaskChatStream = new ScheduledTaskChatStream()
