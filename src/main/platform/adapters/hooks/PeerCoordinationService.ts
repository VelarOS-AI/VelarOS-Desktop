import { randomUUID } from 'node:crypto'
import { stableStringify, toNullable, toOptional } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import type { BrowserWindow } from 'electron'
import { IpcChannel } from '@velaros/ipc'
import type {
  VelarHookListPeersData,
  VelarHookSendPeerMessageData,
  VelarHookSpawnMemberData,
} from '@velaros/ipc'
import { isWorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import { userFacingError } from '@shared/errors/UserFacingError'
import type { SessionLease } from '../../domain/types/AccountTypes'
import type { IpcTransportApi } from '../ipc'
import type { SessionInspectionApi } from '../../application/services/SessionInspectionService'
import type { HookBridgeApi } from './HookBridge'
import type { HookApprovalInput, HookApprovalDecision, PeerContext } from '../../domain/types/HooksTypes'
import {
  buildPeerListing,
  findPeerContext,
  formatPeerMessage,
  resolvePeerTarget,
  throwNotInFolder,
} from '../../domain/rules/HooksPeers'
import { HookRendererBridgeReadyTimeoutMs } from '../../domain/rules/HooksWindows'
import { HookWindowEffects } from './HookWindowEffects'

export type PeerApprovalRequest = (input: HookApprovalInput) => Promise<HookApprovalDecision>
export interface PeerCoordinationOptions {
  sessions: Pick<SessionInspectionApi, 'resolveHookMemberSessionId' | 'handleListHookSessions'>
  renderer: Pick<IpcTransportApi['renderer'], 'send'>
  bridge: HookBridgeApi
  resolveWindow(): Nullable<BrowserWindow>
}

/** 同组寻址与投递；异步寻址和用户批准后重新确认组归属及调用生命周期。 */
export interface PeerCoordinationApi {
  listPeers(sessionId: string): Promise<VelarHookListPeersData>
  sendPeerMessage(
    input: { fromSessionId: string; toSessionId: string; message: string },
    authorization: SessionLease
  ): Promise<VelarHookSendPeerMessageData>
  spawnMember(
    input: {
      fromSessionId: string
      purpose: string
      initialTask: string
      timeoutMs?: number
      requestApproval: PeerApprovalRequest
    },
    authorization: SessionLease
  ): Promise<VelarHookSpawnMemberData>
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

  public async spawnMember(
    input: {
      fromSessionId: string
      purpose: string
      initialTask: string
      timeoutMs?: number
      requestApproval: PeerApprovalRequest
    },
    authorization: SessionLease
  ): Promise<VelarHookSpawnMemberData> {
    const context = await this.resolveContext(input.fromSessionId)
    authorization.assertCurrent()
    if (!context)
      return {
        approved: false,
        sessionId: null,
        folderId: null,
        reason: '调用方不属于任何对话组，无处新建成员。',
      }
    const self = context.folder.members.find(
      (member) => member.sessionId === context.selfSessionId
    )!
    const binding = stableStringify({
      folderId: context.folderId,
      workspaceRoot: self.workspaceRoot,
      space: self.space,
      executionBinding: self.executionBinding,
    })
    const decision = await input.requestApproval({
      title: '新开一条协作会话？',
      body: [
        input.purpose.trim(),
        '',
        `工作区：${self.workspaceRoot ?? '（与当前会话相同）'}`,
        `首个任务：${input.initialTask.trim().slice(0, 200)}`,
      ].join('\n'),
      timeoutMs: Math.min(Math.max(input.timeoutMs ?? 180_000, 1000), 600_000),
    })
    if (!decision.approved)
      return {
        approved: false,
        sessionId: null,
        folderId: context.folderId,
        reason: decision.reason ?? '用户未批准新开会话。',
      }
    const window = await this.readyWindow(authorization)
    const current = await this.resolveContext(input.fromSessionId)
    const member = current?.folder.members.find(
      (candidate) => candidate.sessionId === current.selfSessionId
    )
    if (
      !current ||
      !member ||
      current.selfSessionId !== context.selfSessionId ||
      binding !==
        stableStringify({
          folderId: current.folderId,
          workspaceRoot: member.workspaceRoot,
          space: member.space,
          executionBinding: member.executionBinding,
        })
    ) {
      throw new AppError(
        'CONFLICT',
        'Peer workspace changed while awaiting approval. Request approval again.'
      )
    }
    const sessionId = `peer-spawn:${randomUUID()}`
    this.effects.send(window, authorization, IpcChannel.Chat_HookSendTask, {
      sessionId,
      folderId: current.folderId,
      workspaceRoot: toOptional(member.executionBinding?.workspaceRoot ?? member.workspaceRoot),
      engineId: toOptional(member.executionBinding?.engineId),
      space: isWorkspaceSpaceKind(member.space) ? member.space : undefined,
      messageId: `peer-spawn:${randomUUID()}`,
      timestamp: Date.now(),
      peerOrigin: {
        sessionId: current.selfSessionId,
        title: member.title,
        folderId: current.folderId,
      },
      message: formatPeerMessage(
        current.selfSessionId,
        member.title,
        `${input.purpose.trim()}\n\n${input.initialTask.trim()}`
      ),
    })
    return { approved: true, sessionId, folderId: current.folderId, reason: null }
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
