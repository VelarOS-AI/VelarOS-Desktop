import { BrowserWindow } from 'electron'

import { IpcChannel, type IpcEventChannel, type IpcEventPayload } from '@velaros/ipc'

import type { SerializedError } from '@shared/error'
import type {
  AgentEvent,
  ChatStreamEvent,
  StreamDebugPayload,
  StreamReasoningPayload,
  StreamStatePayload,
  StreamToolCallPayload,
  StreamToolResultPayload,
} from '@shared/types'

import { typedIpc } from '../ipc/TypedIpc'

import { chatStreamSnapshotStore } from './StreamSnapshots'

interface ChatStreamBroadcastBridgeOptions {
  sourceSessionId: string
}

class ChatStreamBroadcastBridge {
  private readonly log = Log.tag('ChatRuntime')

  constructor(private readonly options: ChatStreamBroadcastBridgeOptions) {
    chatStreamSnapshotStore.start(options.sourceSessionId)
  }

  public handleEvent(event: AgentEvent): void {
    switch (event.type) {
      case 'runtime':
        this.handleRuntimeEvent(event.payload)
        break
      case 'turn-context':
      case 'assistant-raw':
        this.sendStreamEvent({ type: 'debug', payload: event.payload })
        break
      case 'worker-thread':
        this.sendStreamEvent({ type: 'worker-thread', payload: event.payload })
        break
      case 'text-delta':
        this.sendToAllWindows(
          IpcChannel.Chat_StreamDelta,
          chatStreamSnapshotStore.recordDelta(this.options.sourceSessionId, event.text)
        )
        break
      case 'reasoning-delta': {
        const payload: StreamReasoningPayload = {
          id: event.id,
          text: event.text,
        }
        this.sendStreamEvent({ type: 'reasoning', payload })
        break
      }
      case 'tool-start': {
        const payload: StreamToolCallPayload = {
          toolCallId: event.toolCallId,
          toolName: event.toolName,
          args: event.args,
          categoryId: event.categoryId,
        }
        this.sendStreamEvent({ type: 'tool-call', payload })
        break
      }
      case 'tool-done': {
        const payload: StreamToolResultPayload = {
          toolCallId: event.toolCallId,
          result: event.result,
          error: event.error,
          effects: event.effects,
          evidence: event.evidence,
        }
        this.sendStreamEvent({ type: 'tool-result', payload })
        break
      }
      case 'notice':
        this.sendStreamEvent({ type: 'notice', kind: event.kind, payload: event.payload })
        break
    }
  }

  public handleExecutionState(payload: StreamStatePayload): void {
    this.sendStreamEvent({ type: 'state', payload })
  }

  public handleExecutionDebug(payload: StreamDebugPayload): void {
    this.sendStreamEvent({ type: 'debug', payload })
  }

  private sendStreamEvent(event: ChatStreamEvent): void {
    this.sendToAllWindows(
      IpcChannel.Chat_StreamEvent,
      chatStreamSnapshotStore.recordEvent(this.options.sourceSessionId, event)
    )
  }

  private handleRuntimeEvent(payload: StreamStatePayload): void {
    switch (payload.kind) {
      case 'done':
        this.sendStreamEvent({ type: 'state', payload })
        this.sendStreamEvent({ type: 'end' })
        return
      case 'aborted':
        this.log.info('broadcast stream aborted', {
          code: payload.code,
          message: payload.message,
          executionId: payload.executionId,
          sourceSessionId: this.options.sourceSessionId,
        })
        this.sendStreamEvent({ type: 'state', payload })
        this.sendStreamEvent({ type: 'end' })
        return
      case 'error': {
        const serializedError: SerializedError = {
          code: payload.code ?? 'UNKNOWN',
          message: payload.message,
        }
        this.log.error('broadcast stream failed', serializedError)
        this.sendStreamEvent({ type: 'error', payload: serializedError })
        this.sendStreamEvent({ type: 'end' })
        return
      }
      default:
        this.sendStreamEvent({ type: 'state', payload })
    }
  }

  private sendToAllWindows<C extends IpcEventChannel>(
    channel: C,
    payload: IpcEventPayload<C>
  ): void {
    const windows =
      typeof BrowserWindow?.getAllWindows === 'function' ? BrowserWindow.getAllWindows() : []
    for (const window of windows) {
      if (!window.isDestroyed()) {
        typedIpc.renderer.send(window.webContents, channel, payload)
      }
    }
  }
}

export { ChatStreamBroadcastBridge }
