import type { BrowserWindow } from 'electron'

import { chatStreamProtocol } from '@velaros/core/chat-stream'
import type { SerializedError } from '@velaros/core/error'
import type {
  AgentEvent,
  ChatStreamEvent,
  StreamDebugPayload,
  StreamStatePayload,
} from '@velaros/core/types'
import { IpcChannel, type IpcEventChannel, type IpcEventPayload } from '@velaros/ipc'

import { typedIpc } from '../ipc/TypedIpc'

import { chatStreamSnapshotStore } from './StreamSnapshots'

/**
 * {@link ChatStreamBridge} 构造参数。
 */
interface ChatStreamBridgeOptions {
  /** stream 事件推送目标窗口（发起 chat:send 的窗口）。 */
  window: BrowserWindow
  /** 逻辑会话 id，与 snapshot store 键一致。 */
  sourceSessionId: string
  /** 同一 session 内的 workspace context scope；缺省时使用 session 级 stream。 */
  sourceWorkspaceContextId?: LooseOptional<string>
}

/**
 * Agent 运行时事件 → renderer **聊天流** 的桥接器。
 *
 * ## 数据流
 * ```
 * SoloExecutionService / AgentEvent
 *   → ExecutionEventBus
 *   → ChatStreamBridge.handleEvent | handleExecutionState | handleExecutionDebug
 *   → chatStreamProtocol（map / bridge）
 *   → chatStreamSnapshotStore.recordDelta | recordEvent（可重放）
 *   → typedIpc Chat_StreamDelta | Chat_StreamEvent → renderer
 * ```
 *
 * 每个 {@link ChatExecutionCoordinator.run} 创建独立 Bridge 实例；
 * 构造时调用 snapshotStore.start(sessionId) 重置/复用该 session 的 log。
 */
class ChatStreamBridge {
  private readonly log = Log.tag('ChatRuntime')

  /** 将 protocol 层错误 payload 转为 renderer 可序列化的 SerializedError。 */
  private readonly serializeError = (payload: {
    message: string
    code?: string
    context?: Record<string, unknown>
  }): SerializedError => ({
    code: payload.code ?? 'UNKNOWN',
    message: payload.message,
    context: toOptional(payload.context),
  })

  constructor(private readonly options: ChatStreamBridgeOptions) {
    chatStreamSnapshotStore.start(
      options.sourceSessionId,
      options.sourceWorkspaceContextId
    )
  }

  /**
   * 处理 `Agent` 层事件（`token delta`、`tool`、`message` 完成、`error` 等）。
   *
   * - `observability` 条目写主进程 `log`
   * - `delta` → `sendDelta`（增量文本）
   * - 其它 → `sendEvent`（结构化 `ChatStreamEvent`）
   */
  public handleEvent(event: AgentEvent): void {
    const bridged = chatStreamProtocol.bridgeAgentEvent(event, {
      toSerializedError: this.serializeError,
    })

    for (const entry of bridged.observability) {
      this.log[entry.level](entry.message, {
        windowId: this.options.window.id,
        ...entry.context,
      })
    }

    for (const output of bridged.outputs) {
      if (output.kind === 'delta') {
        this.sendDelta(output.text)
        continue
      }

      for (const streamEvent of output.events) {
        this.sendEvent(streamEvent)
      }
    }
  }

  /**
   * 执行状态变更（如 running → waiting-input）→ ChatStreamEvent。
   */
  public handleExecutionState(payload: StreamStatePayload): void {
    const streamEvents = chatStreamProtocol.isTerminalRuntimeKind(payload.kind)
      ? chatStreamProtocol.materializeRuntimeEvents(payload, this.serializeError)
      : chatStreamProtocol.mapExecutionState(payload)

    for (const streamEvent of streamEvents) {
      this.sendEvent(streamEvent)
    }
  }

  /**
   * Debug 通道（开发/诊断）→ ChatStreamEvent。
   */
  public handleExecutionDebug(payload: StreamDebugPayload): void {
    for (const streamEvent of chatStreamProtocol.mapExecutionDebug(payload)) {
      this.sendEvent(streamEvent)
    }
  }

  /**
   * 发送文本增量：写入 snapshot 后 IPC Chat_StreamDelta。
   * envelope 含 sequence，供 renderer cursor 重连。
   */
  private sendDelta(text: string): void {
    this.sendToWindow(
      IpcChannel.Chat_StreamDelta,
      chatStreamSnapshotStore.recordDelta(
        this.options.sourceSessionId,
        text,
        this.options.sourceWorkspaceContextId
      )
    )
  }

  /**
   * 发送结构化流事件：写入 snapshot 后 IPC Chat_StreamEvent。
   * terminal 事件会触发 snapshot store 清理计时。
   */
  private sendEvent(event: ChatStreamEvent): void {
    this.sendToWindow(
      IpcChannel.Chat_StreamEvent,
      chatStreamSnapshotStore.recordEvent(
        this.options.sourceSessionId,
        event,
        this.options.sourceWorkspaceContextId
      )
    )
  }

  /** 窗口未 destroy 时才 send；避免关窗后 IPC 抛错。 */
  private sendToWindow<C extends IpcEventChannel>(channel: C, payload: IpcEventPayload<C>): void {
    if (!this.options.window.isDestroyed()) {
      typedIpc.renderer.send(this.options.window.webContents, channel, payload)
    }
  }
}

export { ChatStreamBridge }
export type { ChatStreamBridgeOptions }
