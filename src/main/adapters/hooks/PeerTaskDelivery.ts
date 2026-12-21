import { IpcChannel } from '@velaros/ipc'
import type { BrowserWindow } from 'electron'

import { AppError } from '@velaros-ai/velaros/core/error'

import { userFacingError } from '@shared/UserFacingError'

import type { PeerTask } from '../../application/services/SessionPeersService'
import { HookRendererBridgeReadyTimeoutMs } from '../../domain/rules/HooksWindows'
import type { SessionLease } from '../../domain/types/AccountTypes'
import type { SessionExecutionResolver } from '../../domain/types/ConversationTypes'
import { type IpcTransportApi } from '../ipc/IpcTransport'

import type { HookBridgeApi } from './HookBridge'
import { HookWindowEffects } from './HookWindowEffects'
import type { HookTaskDeliveryApi } from './VelarHookTaskDeliveryRegistry'

/**
 * 把同伴消息交给界面去投：界面持有会话与对话的落盘，新成员得由它建进对话、用户消息得由它写下。
 * 等主窗口的桥就绪，发 `Chat_HookSendTask`（带投递票据，不切界面、不抢焦点），主进程接下这一轮才回；
 * 界面没交上（目标正忙、窗口没了、超时）就以错误回。
 */
export function createPeerTaskDelivery(deps: {
  resolveWindow(): Nullable<BrowserWindow>
  bridge: HookBridgeApi
  delivery: HookTaskDeliveryApi
  renderer: Pick<IpcTransportApi['renderer'], 'send'>
  guide?: boolean
  execution?: SessionExecutionResolver
  createLease(): SessionLease
}): (task: PeerTask, signal: AbortSignal) => Promise<void> {
  const effects = new HookWindowEffects(deps.bridge, deps.renderer)
  return async (task, signal) => {
    const account = deps.createLease()
    const authorization: SessionLease = {
      assertCurrent: () => {
        account.assertCurrent()
        signal.throwIfAborted()
      },
    }
    authorization.assertCurrent()
    const window = deps.resolveWindow()
    if (!window)
      throw userFacingError('UNAVAILABLE', '主窗口不可用，会话消息暂时无法送达。', {
        key: 'errors.peer.noWindow',
      })
    const ready = await deps.bridge.waitFor(
      window.webContents,
      HookRendererBridgeReadyTimeoutMs,
      signal
    )
    effects.assert(window, authorization)
    if (!ready) throw new AppError('TIMEOUT', 'Window renderer did not become hook-ready in time.')
    if (deps.guide) {
      const timestamp = Date.now()
      if (!deps.execution) throw new AppError('INVARIANT', 'Guidance execution port is missing.')
      const peerAuthorization = {
        peerSessionId: task.peerOrigin.sessionId,
        assertCurrent: () => account.assertCurrent(),
      }
      await deps.execution.resolve(task.sessionId).guidance(
        {
          messageId: task.messageId,
          timestamp,
          role: 'user',
          textBlocks: [task.message],
          toolCalls: [],
        },
        peerAuthorization,
        signal
      )
      effects.send(window, account, IpcChannel.Chat_HookProvideGuidance, {
        sessionId: task.sessionId,
        messageId: task.messageId,
        message: task.message,
        timestamp,
        peerOrigin: task.peerOrigin,
      })
      return
    }
    if (task.queued) {
      effects.send(window, authorization, IpcChannel.Chat_HookSendTask, {
        ...task,
        timestamp: Date.now(),
      })
      return
    }
    await deps.delivery.deliver({
      commandId: task.messageId,
      sessionId: task.sessionId,
      fingerprint: task.messageId,
      peerSessionId: task.peerOrigin.sessionId,
      sender: window.webContents,
      authorization: account,
      signal,
      dispatch: (hookSubmission) =>
        effects.send(window, authorization, IpcChannel.Chat_HookSendTask, {
          ...task,
          timestamp: Date.now(),
          hookSubmission,
        }),
    })
  }
}
