import type { BrowserWindow } from 'electron'
import { IpcChannel } from '@shared/constants/ipc'
import type { SerializedError } from '@shared/error'
import type {
  ChatStreamEvent,
  StreamDebugPayload,
  StreamReasoningPayload,
  StreamStatePayload,
  StreamToolCallPayload,
  StreamToolResultPayload,
} from '@shared/types'
import type { AgentEvent } from '../../../tools/ToolTypes'
import { chatStreamSnapshotStore } from './ChatStreamSnapshotStore'

interface ChatStreamBridgeOptions {
  windowId: number
  window: BrowserWindow
  sourceSessionId: string
}

class ChatStreamHelper {
  private readonly log = Log.tag('ChatRuntime')

  constructor(private readonly options: ChatStreamBridgeOptions) {
    chatStreamSnapshotStore.start(options.sourceSessionId)
  }

  handleEvent(event: AgentEvent): void {
    switch (event.type) {
      case 'runtime':
        this.handleRuntimeEvent(event.payload)
        break
      case 'turn-context':
      case 'assistant-raw':
        this.sendStreamEvent({ type: 'debug', payload: event.payload })
        break
      case 'text-delta':
        this.sendToWindow(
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
        }
        this.sendStreamEvent({ type: 'tool-call', payload })
        break
      }
      case 'tool-done': {
        const payload: StreamToolResultPayload = {
          toolCallId: event.toolCallId,
          result: event.result,
          error: event.error,
        }
        this.sendStreamEvent({ type: 'tool-result', payload })
        break
      }
    }
  }

  handleExecutionState(payload: StreamStatePayload): void {
    this.sendStreamEvent({ type: 'state', payload })
  }

  handleExecutionDebug(payload: StreamDebugPayload): void {
    this.sendStreamEvent({ type: 'debug', payload })
  }

  private sendStreamEvent(event: ChatStreamEvent): void {
    this.sendToWindow(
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
        this.log.info('stream aborted', {
          windowId: this.options.windowId,
          code: payload.code,
          message: payload.message,
          executionId: payload.executionId,
        })
        this.sendStreamEvent({ type: 'state', payload })
        this.sendStreamEvent({ type: 'end' })
        return
      case 'error': {
        const serializedError: SerializedError = {
          code: payload.code ?? 'UNKNOWN',
          message: payload.message,
        }
        this.log.error('stream failed', serializedError)
        this.sendStreamEvent({ type: 'state', payload })
        this.sendStreamEvent({ type: 'error', payload: serializedError })
        this.sendStreamEvent({ type: 'end' })
        return
      }
      default:
        this.sendStreamEvent({ type: 'state', payload })
    }
  }

  private sendToWindow(channel: IpcChannel, payload?: unknown): void {
    if (!this.options.window.isDestroyed()) {
      this.options.window.webContents.send(channel, payload)
    }
  }
}

export { ChatStreamHelper }
