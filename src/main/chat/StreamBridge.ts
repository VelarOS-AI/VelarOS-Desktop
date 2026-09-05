import { userFacingError } from '@shared/errors/UserFacingError'
import { chatStreamProtocol } from '@velaros-ai/agent'
import type {
  AgentEvent,
  ChatStreamEvent,
  StreamDebugPayload,
  StreamStatePayload,
} from '@velaros-ai/agent/protocol'
import { Log, toOptional } from '@velaros-ai/core'
import type { SerializedError } from '@velaros-ai/core/error'
import type { BrowserWindow } from 'electron'

import { IpcChannel, type IpcEventChannel, type IpcEventPayload } from '@velaros/ipc'

import { typedIpc } from '../ipc/TypedIpc'

import { chatStreamSnapshotStore } from './StreamSnapshots'

/**
 * {@link ChatStreamBridge} 构造参数。
 */
interface ChatStreamBridgeOptions {
  onRecoveryFailure?: (error: unknown) => void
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
 * 构造时调用 snapshotStore.start(sessionId) 保留未确认日志并开启本轮。
 */
class ChatStreamBridge {
  private readonly log = Log.tag('ChatRuntime')
  private recoveryFailureReported = false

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
    chatStreamSnapshotStore.start(options.sourceSessionId, (error) => this.reportRecoveryFailure(error))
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
    void chatStreamSnapshotStore.recordDelta(this.options.sourceSessionId, text).then(
      (envelope) => this.sendToWindow(IpcChannel.Chat_StreamDelta, envelope),
      (error) => this.reportRecoveryFailure(error)
    )
  }

  /**
   * 发送结构化流事件：写入 snapshot 后 IPC Chat_StreamEvent。
   * 已产生事件合批持久化成功后才推送；回收由会话快照落盘确认驱动。
   */
  private sendEvent(event: ChatStreamEvent): void {
    void chatStreamSnapshotStore.recordEvent(this.options.sourceSessionId, event).then(
      (envelope) => this.sendToWindow(IpcChannel.Chat_StreamEvent, envelope),
      (error) => this.reportRecoveryFailure(error)
    )
  }

  private reportRecoveryFailure(error: unknown): void {
    this.log.error('聊天流未能持久化，不能确认可恢复', { error, sourceSessionId: this.options.sourceSessionId })
    if (this.recoveryFailureReported) return
    this.recoveryFailureReported = true
    try {
      this.options.onRecoveryFailure?.(error)
    } catch (cancelError) {
      this.log.error('聊天流写盘失败后的取消回调失败', {
        error: cancelError,
        sourceSessionId: this.options.sourceSessionId,
      })
    }
    this.sendToWindow(IpcChannel.Chat_StreamEvent, {
      sourceSessionId: this.options.sourceSessionId,
      event: { type: 'error', payload: userFacingError('STORAGE_WRITE_FAILED', '聊天流写入失败，后续内容无法保证恢复。请检查磁盘空间和权限。', { key: 'errors.storage.streamRecoveryUnavailable' }).toJSON() },
    })
  }

  /** 窗口销毁或重载时保留已写盘事件，等待恢复请求；发送失败不能变成未处理的 Promise rejection。 */
  private sendToWindow<C extends IpcEventChannel>(channel: C, payload: IpcEventPayload<C>): void {
    try {
      if (this.options.window.isDestroyed() || this.options.window.webContents.isDestroyed()) return
      typedIpc.renderer.send(this.options.window.webContents, channel, payload)
    } catch (error) {
      this.log.warn('聊天流 IPC 发送失败，等待窗口恢复后重放', {
        error,
        sourceSessionId: this.options.sourceSessionId,
      })
    }
  }
}

export { ChatStreamBridge }
