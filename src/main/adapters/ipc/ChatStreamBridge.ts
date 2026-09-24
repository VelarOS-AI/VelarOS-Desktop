import { userFacingError } from '@shared/errors/UserFacingError'
import { chatStreamProtocol } from '@velaros/ipc/protocol'
import type {
  ChatStreamEvent,
  ChatStreamEventEnvelope,
  ChatStreamNoticeEvent,
  StreamStatePayload,
} from '@velaros/ipc/protocol'
import { Log, toOptional } from '@velaros-ai/core'
import type { SerializedError } from '@velaros-ai/core/error'
import type { BrowserWindow } from 'electron'
import { createEventDelivery, type EventDeliveryApi } from '@velaros-ai/velaros'

import { IpcChannel, type IpcEventChannel, type IpcEventPayload } from '@velaros/ipc'

import { typedIpc } from './IpcTransport'

import type { StreamRecoveryStoreApi } from '../../application/state/StreamRecoveryStore'

/**
 * {@link ChatStreamBridge} 构造参数。
 */
interface ChatStreamBridgeOptions {
  recovery: Pick<StreamRecoveryStoreApi, 'start' | 'recordEvent'>
  onRecoveryFailure?: (error: unknown) => void
  /** stream 事件推送目标窗口（发起 chat:send 的窗口）。 */
  window: BrowserWindow
  /** 逻辑会话 id，与 snapshot store 键一致。 */
  sourceSessionId: string
  /** 同一 session 内的 workspace context scope；缺省时使用 session 级 stream。 */
  sourceWorkspaceContextId?: LooseOptional<string>
}

/**
 * 会话运行的产品事件 → renderer **聊天流** 的桥接器。
 *
 * ## 数据流
 * ```
 * ConversationRuntime 事件投影
 *   → ChatStreamBridge.handleEvent（notice）| handleExecutionState（运行状态）
 *   → streamRecoveryStore.recordEvent（写盘后才可重放）
 *   → typedIpc Chat_StreamEvent → renderer
 * ```
 *
 * 每次 Platform 会话执行创建独立 Bridge 实例；
 * 构造时调用 options.recovery.start(sessionId) 保留未确认日志并开启本轮。
 */
class ChatStreamBridge {
  private readonly log = Log.tag('ChatRuntime')
  private recoveryFailureReported = false
  private readonly delivery: Promise<EventDeliveryApi<ChatStreamEvent>>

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
    const started = options.recovery.start(options.sourceSessionId)
    this.delivery = started.then(() => {
      return createEventDelivery<ChatStreamEvent, ChatStreamEventEnvelope>({
        persist: (event) => options.recovery.recordEvent(options.sourceSessionId, event),
        deliver: (envelope) => this.sendToWindow(IpcChannel.Chat_StreamEvent, envelope),
      })
    })
    void this.delivery.catch((error) => this.reportRecoveryFailure(error))
  }

  /** 产品消息（脚本卡、正文快照、封存请求）原样入流。 */
  public handleEvent(event: ChatStreamNoticeEvent): void {
    this.enqueue(event)
  }

  /** 运行状态 → 流事件；终态之后补 end，错误转成可序列化的错误事件。 */
  public handleExecutionState(payload: StreamStatePayload): void {
    for (const event of chatStreamProtocol.materializeRuntimeEvents(payload, this.serializeError))
      this.enqueue(event)
  }

  /** 当前执行收尾必须等待所有产品事件落盘并交给传输层。 */
  public async flush(): Promise<void> {
    await (await this.delivery).flush()
  }

  /** 已产生事件合批持久化成功后才推送；回收由会话快照落盘确认驱动。 */
  private enqueue(event: ChatStreamEvent): void {
    // Promise.then 的登记顺序与消息生产顺序一致，初始化期间也不丢事件。
    void this.delivery
      .then((delivery) => delivery.append(event))
      .catch((error) => this.reportRecoveryFailure(error))
  }

  private reportRecoveryFailure(error: unknown): void {
    this.log.error('聊天流未能持久化，不能确认可恢复', {
      error,
      sourceSessionId: this.options.sourceSessionId,
    })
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
      event: {
        type: 'error',
        payload: userFacingError(
          'STORAGE_WRITE_FAILED',
          '聊天流写入失败，后续内容无法保证恢复。请检查磁盘空间和权限。',
          { key: 'errors.storage.streamRecoveryUnavailable' }
        ).toJSON(),
      },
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
