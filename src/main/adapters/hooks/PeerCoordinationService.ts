import { randomUUID } from 'node:crypto'

import type { VelarHookListPeersData, VelarHookSendPeerMessageData } from '@velaros/ipc'
import { IpcChannel } from '@velaros/ipc'
import type { BrowserWindow } from 'electron'

import { toNullable } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'

import { userFacingError } from '@shared/UserFacingError'

import type { SessionInspectionApi } from '../../application/services/SessionInspectionService'
import {
  buildPeerListing,
  findPeerContext,
  formatPeerMessage,
  resolvePeerTarget,
  throwNotInFolder,
} from '../../domain/rules/HooksPeers'
import { HookRendererBridgeReadyTimeoutMs } from '../../domain/rules/HooksWindows'
import type { SessionLease } from '../../domain/types/AccountTypes'
import type { PeerContext } from '../../domain/types/HooksTypes'
import { type IpcTransportApi } from '../ipc/IpcTransport'

import type { HookBridgeApi } from './HookBridge'
import { HookWindowEffects } from './HookWindowEffects'

export interface PeerCoordinationOptions {
  sessions: Pick<SessionInspectionApi, 'resolveHookMemberSessionId' | 'handleListHookSessions'>
  renderer: Pick<IpcTransportApi['renderer'], 'send'>
  bridge: HookBridgeApi
  resolveWindow(): Nullable<BrowserWindow>
}

/** 现有同组会话寻址与投递；异步操作后确认归属及调用生命周期。 */
export interface PeerCoordinationApi {
  listPeers(sessionId: string): Promise<VelarHookListPeersData>
  sendPeerMessage(
    input: { fromSessionId: string; toSessionId: string; message: string },
    authorization: SessionLease
  ): Promise<VelarHookSendPeerMessageData>
}

export class PeerCoordinationService implements PeerCoordinationApi {
  private readonly effects: HookWindowEffects

  constructor(private readonly options: PeerCoordinationOptions) {
    this.effects = new HookWindowEffects(options.bridge, options.renderer)
  }

  public async listPeers(sessionId: string): Promise<VelarHookListPeersData> {
    return buildPeerListing(await this.resolveContext(sessionId))
  }

  public async sendPeerMessage(
    input: { fromSessionId: string; toSessionId: string; message: string },
    authorization: SessionLease
  ): Promise<VelarHookSendPeerMessageData> {
    const target = await this.options.sessions.resolveHookMemberSessionId(input.toSessionId)
    const window = await this.readyWindow(authorization)
    const context = await this.resolveContext(input.fromSessionId)
    if (!context) throwNotInFolder(input.fromSessionId)
    const sessionId = resolvePeerTarget({ context, targetSessionId: target.sessionId })
    const self = context.folder.members.find((member) => member.sessionId === context.selfSessionId)
    this.effects.send(window, authorization, IpcChannel.Chat_HookSendTask, {
      sessionId,
      folderId: context.folderId,
      messageId: `peer:${randomUUID()}`,
      timestamp: Date.now(),
      message: formatPeerMessage(context.selfSessionId, toNullable(self?.title), input.message),
      peerOrigin: {
        sessionId: context.selfSessionId,
        title: toNullable(self?.title),
        folderId: context.folderId,
      },
    })
    return {
      delivered: true,
      fromSessionId: context.selfSessionId,
      toSessionId: sessionId,
      folderId: context.folderId,
    }
  }

  private async resolveContext(rawId: string): Promise<Nullable<PeerContext>> {
    const { sessionId } = await this.options.sessions.resolveHookMemberSessionId(rawId)
    const catalog = await this.options.sessions.handleListHookSessions()
    this.assertOpen()
    return findPeerContext(catalog.folders, sessionId)
  }

  private assertOpen(): void {
    if (this.options.bridge.isClosed)
      throw new AppError('UNAVAILABLE', 'Peer coordination is closed.')
  }

  private async readyWindow(authorization: SessionLease): Promise<BrowserWindow> {
    authorization.assertCurrent()
    const window = this.options.resolveWindow()
    if (!window)
      throw userFacingError('UNAVAILABLE', '主窗口不可用，同伴消息无处投递。', {
        key: 'errors.peer.noWindow',
      })
    const ready = await this.options.bridge.waitFor(
      window.webContents,
      HookRendererBridgeReadyTimeoutMs
    )
    this.effects.assert(window, authorization)
    if (!ready) throw new AppError('TIMEOUT', 'Window renderer did not become hook-ready in time.')
    return window
  }
}
