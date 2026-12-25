import { randomUUID } from 'node:crypto'

import type { IpcEventChannel, IpcEventPayload } from '@velaros/ipc'
import { buildMainSettingsWindowRoute, IpcChannel } from '@velaros/ipc'
import type { BrowserWindow } from 'electron'

import { isFalse, Log, toOptional } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import { TimerScope } from '@velaros-ai/velaros/core/utils/TimerScope'

import { normalizeHookText } from '../../domain/rules/HooksEvents'
import { DesktopPageRoutes } from '../../domain/rules/DesktopPageRoutes'
import { HookRendererBridgeReadyTimeoutMs } from '../../domain/rules/HooksWindows'
import type { SessionLease } from '../../domain/types/AccountTypes'
import { type IpcTransportApi } from '../ipc/IpcTransport'

import type { HookBridgeApi } from './HookBridge'
import type { HookCaptureStoreApi } from './HookCaptureStore'
import { HookWindowEffects } from './HookWindowEffects'
import type { VelarHookCommandAdapters } from './VelarHookCommandGateway'

export interface HookWindowCommandsOptions {
  bridge: HookBridgeApi
  renderer: Pick<IpcTransportApi['renderer'], 'send'>
  captures: HookCaptureStoreApi
  resolveWindow(): Nullable<BrowserWindow>
  focusPage?: (route: string) => Promise<void>
  controlPlaneAccess(): boolean
}

/** 窗口命令共用聚焦与绘制屏障；在实际发送与发布截图时确认租约。 */
export interface HookWindowCommandsApi
  extends Pick<
    VelarHookCommandAdapters,
    'focusSession' | 'captureWindow' | 'bridgePing' | 'navigatePage'
  > {
  focus(
    sessionId: string,
    options: { authorization: SessionLease; waitBridgeReady?: boolean; activate?: boolean }
  ): Promise<{ window: BrowserWindow; surface: 'chat' }>
  send<C extends IpcEventChannel>(
    window: BrowserWindow,
    authorization: SessionLease,
    channel: C,
    payload: IpcEventPayload<C>
  ): void
}

export class HookWindowCommands implements HookWindowCommandsApi {
  private readonly effects: HookWindowEffects

  constructor(private readonly options: HookWindowCommandsOptions) {
    this.effects = new HookWindowEffects(options.bridge, options.renderer)
  }

  public send<C extends IpcEventChannel>(
    window: BrowserWindow,
    authorization: SessionLease,
    channel: C,
    payload: IpcEventPayload<C>
  ): void {
    this.effects.send(window, authorization, channel, payload)
  }

  public async focus(
    sessionId: string,
    options: { authorization: SessionLease; waitBridgeReady?: boolean; activate?: boolean }
  ): Promise<{ window: BrowserWindow; surface: 'chat' }> {
    const window = this.options.resolveWindow()
    if (!window)
      throw new AppError('VALIDATION', 'No Velar window is available for the hook session.')
    const ready = options.waitBridgeReady
      ? await this.options.bridge.waitFor(window.webContents, HookRendererBridgeReadyTimeoutMs)
      : true
    this.effects.assert(window, options.authorization)
    if (!ready) throw new AppError('TIMEOUT', 'Window renderer did not become hook-ready in time.')
    // 后台投递仍核对桥与租约，窗口状态和当前会话由用户控制。
    if (!isFalse(options.activate)) {
      if (window.isMinimized()) window.restore()
      if (!window.isVisible()) window.show()
      window.focus()
      this.options.renderer.send(window.webContents, IpcChannel.Chat_HookFocusSession, {
        sessionId,
      })
    }
    return { window, surface: 'chat' }
  }

  public readonly focusSession: HookWindowCommandsApi['focusSession'] = async (
    command,
    authorization
  ) => {
    const { surface } = await this.focus(command.sessionId.trim(), {
      authorization,
      waitBridgeReady: true,
    })
    return { focused: true, surface }
  }

  public readonly captureWindow: HookWindowCommandsApi['captureWindow'] = async (
    command,
    authorization
  ) => {
    const sessionId = normalizeHookText(command.sessionId)
    // 指定会话时选中聊天；省略会话时保留当前页面和窗口可见状态。
    const window = sessionId
      ? (await this.focus(sessionId, { authorization, waitBridgeReady: true })).window
      : this.options.resolveWindow()
    if (!window) throw new AppError('VALIDATION', 'No Velar window is available to capture.')
    await this.settleFrame(window, authorization)
    const image = await window.webContents.capturePage()
    this.effects.assert(window, authorization)
    const size = image.getSize()
    const filePath = await this.options.captures.write({
      outputDir: toOptional(normalizeHookText(command.outputDir)),
      sessionId: sessionId ?? 'window',
      png: image.toPNG(),
    })
    try {
      this.effects.assert(window, authorization)
    } catch (error) {
      // 回收本次截图；删除失败留下精确路径，撤销仍按原错误交回网关。
      try {
        await this.options.captures.remove(filePath)
      } catch (cleanupError) {
        Log.tag('HookWindowCommands').caught(
          `Failed to remove cancelled capture: ${filePath}`,
          cleanupError
        )
      }
      throw error
    }
    return {
      captured: true,
      filePath,
      width: size.width,
      height: size.height,
      focusedSession: sessionId,
    }
  }

  public readonly bridgePing: HookWindowCommandsApi['bridgePing'] = async (
    command,
    authorization
  ) => {
    const window = this.options.resolveWindow()
    if (!window || window.isDestroyed() || window.webContents.isDestroyed())
      return { alive: false, reason: 'no_window' }
    const timeoutMs = Math.min(Math.max(command.timeoutMs ?? 5_000, 500), 30_000)
    const startedAt = Date.now()
    const alive = await this.ping(window, timeoutMs, authorization)
    return { alive, roundTripMs: alive ? Date.now() - startedAt : null, timeoutMs }
  }

  public readonly navigatePage: HookWindowCommandsApi['navigatePage'] = async (
    command,
    authorization
  ) => {
    if (!this.options.controlPlaneAccess()) {
      throw new AppError(
        'VALIDATION',
        'FEATURE_GATED: control-plane ops require an official/administrator account.'
      )
    }
    const focusPage = this.options.focusPage
    if (!focusPage) throw new AppError('VALIDATION', 'Main window navigation is unavailable.')
    const settingsTab = normalizeHookText(command.settingsTab)
    const page = command.page
    const route =
      page === 'settings'
        ? buildMainSettingsWindowRoute({
            tab: toOptional(settingsTab),
            focus: toOptional(normalizeHookText(command.settingsFocus)),
            request: Date.now(),
          })
        : DesktopPageRoutes[page]
    await focusPage(route)
    const window = this.options.resolveWindow()
    if (window) await this.settleFrame(window, authorization)
    return { navigated: true, page, route, settingsTab: page === 'settings' ? settingsTab : null }
  }

  private async ping(
    window: BrowserWindow,
    timeoutMs: number,
    authorization: SessionLease
  ): Promise<boolean> {
    this.effects.assert(window, authorization)
    const nonce = `hook-window-${randomUUID()}`
    const pong = this.options.bridge.waitForPong(window.webContents, nonce, timeoutMs)
    try {
      this.options.renderer.send(window.webContents, IpcChannel.Chat_HookBridgePing, { nonce })
    } catch (error) {
      // 原生发送失败后释放该窗口的等待，避免留到超时才收尾。
      this.options.bridge.forget(window.webContents.id)
      throw error
    }
    return pong
  }

  private async settleFrame(window: BrowserWindow, authorization: SessionLease): Promise<void> {
    // 同通道 pong 确认前序界面指令已消费，再给 React 提交和合成一帧的时间。
    // 桥探测超时仍允许截取当前画面；账号撤销和窗口销毁则立即结束命令。
    await this.ping(window, 2_000, authorization)
    await TimerScope.sleep(180, { label: 'hook.window.settle' })
    this.effects.assert(window, authorization)
  }
}
