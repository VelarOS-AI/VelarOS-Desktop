import { randomUUID } from 'node:crypto'

import type { VelarHookGuideBubbleInput } from '@velaros/ipc'
import { IpcChannel } from '@velaros/ipc'
import type { BrowserWindow } from 'electron'

import { AppError } from '@velaros-ai/velaros/core/error'

import { normalizeHookText } from '../../domain/rules/HooksEvents'
import { HookRendererBridgeReadyTimeoutMs } from '../../domain/rules/HooksWindows'
import type { SessionLease } from '../../domain/types/AccountTypes'
import type { HookApprovalDecision, HookApprovalInput } from '../../domain/types/HooksTypes'
import { type IpcTransportApi } from '../ipc/IpcTransport'
import { subscribeRendererDisconnection } from '../ipc/RendererConnection'

import type { HookBridgeApi } from './HookBridge'
import { HookWindowEffects } from './HookWindowEffects'
import type { VelarHookCommandAdapters } from './VelarHookCommandGateway'
import type { VelarHookGuideRelayApi } from './VelarHookGuideRelay'

export interface HookGuideCommandsOptions {
  relay: VelarHookGuideRelayApi
  bridge: HookBridgeApi
  renderer: Pick<IpcTransportApi['renderer'], 'send'>
  resolveWindow(): Nullable<BrowserWindow>
  controlPlaneAccess(): boolean
}

/** 引导命令与同伴批准共用气泡通道；等待结束只释放该请求仍持有的气泡。 */
export interface HookGuideCommandsApi extends Pick<VelarHookCommandAdapters, 'guideOp'> {
  requestApproval(
    input: HookApprovalInput,
    authorization: SessionLease
  ): Promise<HookApprovalDecision>
}

export class HookGuideCommands implements HookGuideCommandsApi {
  private readonly effects: HookWindowEffects

  constructor(private readonly options: HookGuideCommandsOptions) {
    this.effects = new HookWindowEffects(options.bridge, options.renderer)
  }

  public readonly guideOp: HookGuideCommandsApi['guideOp'] = async (command, authorization) => {
    if (!this.options.controlPlaneAccess())
      throw new AppError(
        'VALIDATION',
        'FEATURE_GATED: control-plane ops require an official/administrator account.'
      )
    const { relay } = this.options
    if (command.op === 'wait_result') {
      const result = await relay.waitForResult(
        normalizeHookText(command.bubbleId),
        command.timeoutMs
      )
      return { waited: true, resolved: !!result, result }
    }
    const window = this.options.resolveWindow()
    if (!window)
      throw new AppError('VALIDATION', 'No Velar main window is available for guide commands.')
    if (command.op === 'hide') {
      this.effects.assert(window, authorization)
      relay.clear()
      this.options.renderer.send(window.webContents, IpcChannel.Onboarding_GuideCommand, {
        kind: 'hide',
      })
      return { dispatched: true }
    }
    if (!command.bubble) throw new AppError('VALIDATION', 'Guide bubble is required.')
    await this.waitForWindow(window, authorization)
    if (window.isMinimized()) window.restore()
    if (!window.isVisible()) window.show()
    window.focus()
    const bubbleId = this.show(window, command.bubble, authorization)
    return { dispatched: true, bubbleId }
  }

  public async requestApproval(
    input: HookApprovalInput,
    authorization: SessionLease
  ): Promise<HookApprovalDecision> {
    const window = this.options.resolveWindow()
    if (!window) return { approved: false, reason: '主窗口不可用，无法向用户征求批准。' }
    await this.waitForWindow(window, authorization)
    // 同伴协作保持窗口可见性和当前会话，仅显示批准请求。
    const bubbleId = this.show(
      window,
      {
        title: input.title,
        body: input.body,
        options: [
          { id: 'approve', label: '批准，新开一条' },
          { id: 'decline', label: '不用' },
        ],
      },
      authorization
    )
    const renderer = window.webContents
    const releaseDocument = subscribeRendererDisconnection(renderer, () => {
      if (this.options.relay.currentBubbleId === bubbleId) this.options.relay.clear()
    })
    try {
      const result = await this.options.relay.waitForResult(bubbleId, input.timeoutMs)
      this.effects.assert(window, authorization)
      if (!result || this.options.relay.currentBubbleId !== bubbleId)
        return { approved: false, reason: '批准请求已结束，未收到有效批准。' }
      if (result.kind === 'option' && result.optionId === 'approve')
        return { approved: true, reason: null }
      return { approved: false, reason: '用户拒绝了新开会话。' }
    } finally {
      releaseDocument()
      this.release(window, bubbleId)
    }
  }

  private show(
    window: BrowserWindow,
    bubble: VelarHookGuideBubbleInput,
    authorization: SessionLease
  ): string {
    const bubbleId = `guide-${randomUUID()}`
    this.effects.assert(window, authorization)
    this.options.relay.register(bubbleId)
    try {
      this.options.renderer.send(window.webContents, IpcChannel.Onboarding_GuideCommand, {
        kind: 'show',
        bubbleId,
        bubble,
      })
    } catch (error) {
      if (this.options.relay.currentBubbleId === bubbleId) this.options.relay.clear()
      throw error
    }
    return bubbleId
  }

  private release(window: BrowserWindow, bubbleId: string): void {
    if (this.options.relay.currentBubbleId !== bubbleId) return
    this.options.relay.clear()
    if (this.options.bridge.isClosed || window.isDestroyed() || window.webContents.isDestroyed())
      return
    this.options.renderer.send(window.webContents, IpcChannel.Onboarding_GuideCommand, {
      kind: 'hide',
    })
  }

  private async waitForWindow(window: BrowserWindow, authorization: SessionLease): Promise<void> {
    const ready = await this.options.bridge.waitFor(
      window.webContents,
      HookRendererBridgeReadyTimeoutMs
    )
    this.effects.assert(window, authorization)
    if (!ready) throw new AppError('TIMEOUT', 'Window renderer did not become hook-ready in time.')
  }
}
