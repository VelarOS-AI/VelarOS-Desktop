import type { BrowserWindow } from 'electron'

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

interface ChatStreamBridgeOptions {
  /** 发起 stream 的窗口 id，用于日志和定向 IPC。 */
  windowId: number
  /** 目标 renderer 窗口；窗口被销毁后不再发 IPC。 */
  window: BrowserWindow
  /** renderer 端 chat session id；snapshot store 按 session 维度缓存。 */
  sourceSessionId: string
}

/**
 * Desktop chat stream 桥接。
 *
 * 把 agent runtime 产生的 AgentEvent/execution state/debug 事件转成 renderer 可消费
 * 的 Chat_StreamEvent，并同步写入 StreamSnapshots，让断线/重连的 UI
 * 能拿到尚未消费的 delta/event。
 */
class ChatStreamBridge {
  private readonly log = Log.tag('ChatRuntime')

  constructor(private readonly options: ChatStreamBridgeOptions) {
    chatStreamSnapshotStore.start(options.sourceSessionId)
  }

  public handleEvent(event: AgentEvent): void {
    switch (event.type) {
      case 'runtime':
        // TODO[主链路-54]: done/error/aborted 等运行态事件会在这里转成 Chat_StreamEvent，并可能结束本次 renderer stream。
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
        // TODO[主链路-55]: 模型文本增量最终通过 Chat_StreamDelta 发回窗口，同时写入 snapshot 支持断线恢复。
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
        // TODO[主链路-56]: 工具开始/结束事件也在这里桥接给 renderer，和文本流共享同一 sourceSessionId 快照。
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
      case 'notice': {
        this.sendStreamEvent({ type: 'notice', kind: event.kind, payload: event.payload })
        break
      }
    }
  }

  public handleExecutionState(payload: StreamStatePayload): void {
    this.sendStreamEvent({ type: 'state', payload })
  }

  public handleExecutionDebug(payload: StreamDebugPayload): void {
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
        // The terminal error event already updates renderer failed state; a
        // preceding state:error would render the same failure twice.
        this.sendStreamEvent({ type: 'error', payload: serializedError })
        this.sendStreamEvent({ type: 'end' })
        return
      }
      default:
        this.sendStreamEvent({ type: 'state', payload })
    }
  }

  private sendToWindow<C extends IpcEventChannel>(channel: C, payload: IpcEventPayload<C>): void {
    if (!this.options.window.isDestroyed()) {
      typedIpc.renderer.send(this.options.window.webContents, channel, payload)
    }
  }
}

export { ChatStreamBridge }
export type { ChatStreamBridgeOptions }
