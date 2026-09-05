import { userFacingError } from '@shared/errors/UserFacingError'
import { chatStreamProtocol } from '@velaros-ai/agent'
import type {
  AgentEvent,
  ChatRuntimeEvent,
  ChatStreamEvent,
  StreamErrorPayload,
} from '@velaros-ai/agent/protocol'
import { Log, toOptional } from '@velaros-ai/core'
import type { SerializedError } from '@velaros-ai/core/error'

import { IpcChannel, type IpcEventChannel, type IpcEventPayload } from '@velaros/ipc'

import { chatStreamSnapshotStore } from '../../chat/StreamSnapshots'
import { typedIpc } from '../../ipc/TypedIpc'

/** 定时任务、建议任务等无人值守执行向 renderer 投影执行流的共用窄口。 */
export interface UnattendedTaskChatStreamReceipt {
  /** 仅在本轮任务转录及终态已成功保存后调用，不能由 renderer 收到事件替代。 */
  confirmPersisted: () => Promise<void>
}

export interface UnattendedTaskChatStreamSink {
  start: (
    sourceSessionId: string,
    onRecoveryFailure?: (error: unknown) => void
  ) => UnattendedTaskChatStreamReceipt | void
  emitAgent: (sourceSessionId: string, event: AgentEvent) => void
  emitRuntime: (sourceSessionId: string, event: ChatRuntimeEvent) => void
  closeSession?: (sourceSessionId: string) => Promise<void>
  reopenSession?: (sourceSessionId: string) => void
}

interface RecoveryRun {
  callback?: (error: unknown) => void
  reported: boolean
  pending: Set<Promise<void>>
  terminalSequence: number
}

class UnattendedTaskChatStream implements UnattendedTaskChatStreamSink {
  private readonly failureHandlers = new Map<string, RecoveryRun>()
  private readonly serializeError = (payload: StreamErrorPayload): SerializedError => ({
    code: payload.code ?? 'UNKNOWN',
    message: payload.message,
    context: toOptional(payload.context),
  })

  public start(
    sourceSessionId: string,
    onRecoveryFailure?: (error: unknown) => void
  ): UnattendedTaskChatStreamReceipt {
    const run: RecoveryRun = {
      callback: onRecoveryFailure,
      reported: false,
      pending: new Set(),
      terminalSequence: 0,
    }
    this.failureHandlers.set(sourceSessionId, run)
    const started = chatStreamSnapshotStore.start(sourceSessionId, (error) =>
      this.reportRecoveryFailure(sourceSessionId, error, run)
    )
    return {
      confirmPersisted: async () => {
        const afterSequence = await started
        await Promise.all([...run.pending])
        if (run.reported || afterSequence === null || !run.terminalSequence) {
          throw userFacingError(
            'STORAGE_WRITE_FAILED',
            '后台聊天流尚未完整保存，不能确认恢复记录。',
            { key: 'errors.storage.streamRecoveryUnavailable' }
          )
        }
        await chatStreamSnapshotStore.acknowledge(
          sourceSessionId,
          run.terminalSequence,
          afterSequence
        )
        if (this.failureHandlers.get(sourceSessionId) === run)
          this.failureHandlers.delete(sourceSessionId)
      },
    }
  }

  public async closeSession(sourceSessionId: string): Promise<void> {
    this.failureHandlers.delete(sourceSessionId)
    await chatStreamSnapshotStore.closeSession(sourceSessionId)
  }

  public reopenSession(sourceSessionId: string): void {
    chatStreamSnapshotStore.reopenSession(sourceSessionId)
  }

  public emitAgent(sourceSessionId: string, event: AgentEvent): void {
    const bridged = chatStreamProtocol.bridgeAgentEvent(event, {
      toSerializedError: this.serializeError,
    })

    for (const output of bridged.outputs) {
      if (output.kind === 'delta') {
        const handler = this.failureHandlers.get(sourceSessionId)
        const pending = chatStreamSnapshotStore.recordDelta(sourceSessionId, output.text).then(
          (envelope) => this.broadcast(IpcChannel.Chat_StreamDelta, envelope),
          (error) => this.reportRecoveryFailure(sourceSessionId, error, handler)
        )
        this.trackPending(handler, pending)
        continue
      }

      for (const streamEvent of output.events) this.emitStreamEvent(sourceSessionId, streamEvent)
    }
  }

  public emitRuntime(sourceSessionId: string, event: ChatRuntimeEvent): void {
    const streamEvents = chatStreamProtocol.isTerminalRuntimeKind(event.kind)
      ? chatStreamProtocol.materializeRuntimeEvents(event, this.serializeError)
      : chatStreamProtocol.mapExecutionState(event)

    for (const streamEvent of streamEvents) this.emitStreamEvent(sourceSessionId, streamEvent)
  }

  private emitStreamEvent(sourceSessionId: string, event: ChatStreamEvent): void {
    const handler = this.failureHandlers.get(sourceSessionId)
    const pending = chatStreamSnapshotStore.recordEvent(sourceSessionId, event).then(
      (envelope) => {
        this.broadcast(IpcChannel.Chat_StreamEvent, envelope)
        if (handler && chatStreamProtocol.isTerminalEvent(event))
          handler.terminalSequence = envelope.sequence ?? 0
      },
      (error) => this.reportRecoveryFailure(sourceSessionId, error, handler)
    )
    this.trackPending(handler, pending)
  }

  private trackPending(handler: RecoveryRun | undefined, pending: Promise<void>): void {
    if (!handler) return
    handler.pending.add(pending)
    void pending.finally(() => handler.pending.delete(pending))
  }

  private reportRecoveryFailure(
    sourceSessionId: string,
    error: unknown,
    handler?: RecoveryRun
  ): void {
    Log.tag('UnattendedTaskChatStream').error('后台聊天流写入失败', { error, sourceSessionId })
    if (handler?.reported) return
    if (handler) {
      handler.reported = true
      try {
        handler.callback?.(error)
      } catch (callbackError) {
        Log.tag('UnattendedTaskChatStream').error('后台聊天流故障回调失败', {
          error: callbackError,
          sourceSessionId,
        })
      }
    }
    this.broadcast(IpcChannel.Chat_StreamEvent, {
      sourceSessionId,
      event: {
        type: 'error',
        payload: userFacingError('STORAGE_WRITE_FAILED', '后台聊天流写入失败，内容无法保证恢复。', {
          key: 'errors.storage.streamRecoveryUnavailable',
        }).toJSON(),
      },
    })
  }

  private broadcast<C extends IpcEventChannel>(channel: C, payload: IpcEventPayload<C>): void {
    try {
      typedIpc.renderer.broadcast(channel, payload)
    } catch (error) {
      Log.tag('UnattendedTaskChatStream').warn('后台聊天流 IPC 广播失败，保留日志等待恢复', {
        error,
      })
    }
  }
}

export const unattendedTaskChatStream = new UnattendedTaskChatStream()
