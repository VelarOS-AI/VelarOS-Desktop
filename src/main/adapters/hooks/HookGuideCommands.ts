import { randomUUID } from 'node:crypto'

import type { VelarHookGuideBubbleInput } from '@velaros/ipc'
import { IpcChannel } from '@velaros/ipc'
import type { BrowserWindow } from 'electron'

import { AppError } from '@velaros-ai/velaros/core/error'

import { normalizeHookText } from '../../domain/rules/HooksEvents'
import { HookRendererBridgeReadyTimeoutMs } from '../../domain/rules/HooksWindows'
import type { SessionLease } from '../../domain/types/AccountTypes'
import { type IpcTransportApi } from '../ipc/IpcTransport'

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

/** 控制面引导命令共用当前气泡通道与窗口准入。 */
export class HookGuideCommands implements Pick<VelarHookCommandAdapters, 'guideOp'> {
  private readonly effects: HookWindowEffects

  constructor(private readonly options: HookGuideCommandsOptions) {
    this.effects = new HookWindowEffects(options.bridge, options.renderer)
  }

  public readonly guideOp: VelarHookCommandAdapters['guideOp'] = async (command, authorization) => {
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

  private async waitForWindow(window: BrowserWindow, authorization: SessionLease): Promise<void> {
    const ready = await this.options.bridge.waitFor(
      window.webContents,
      HookRendererBridgeReadyTimeoutMs
    )
    this.effects.assert(window, authorization)
    if (!ready) throw new AppError('TIMEOUT', 'Window renderer did not become hook-ready in time.')
  }
}
