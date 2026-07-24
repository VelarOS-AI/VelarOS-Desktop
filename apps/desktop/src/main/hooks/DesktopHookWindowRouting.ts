import type { BrowserWindow } from 'electron'

import { isNonBlankString } from '@velaros/core'
import { AppError } from '@velaros/core/error'
import { IpcChannel } from '@velaros/ipc'

import { typedIpc } from '../ipc/TypedIpc'
import type { SystemRuntimeDesktopActions } from '../system/Runtime'

import { velarHookBridgeReady } from './VelarHookBridgeReady'

/** 新开/冷启动窗口的 renderer 完成水合并挂上 hook 桥订阅的等待上限。 */
const HookWorkbenchBridgeReadyTimeoutMs = 15_000

type HookSessionSurface = 'chat' | 'workbench'

function normalizeHookText(value: unknown): Nullable<string> {
  return isNonBlankString(value) ? value.trim() : null
}

interface DesktopHookWindowRouterDependencies {
  /** 解析 hook 目标会话的 surface 与项目根（ChatService 提供）。 */
  resolveHookSessionSurface: (
    sessionId: string
  ) => Promise<{ surface: HookSessionSurface; projectRoot: Nullable<string> }>
  desktopActions: SystemRuntimeDesktopActions
  /** hook 目标窗口窄查询（WindowIdentity 标签判定，由装配注入避免反向依赖 bootstrap）。 */
  resolveHookTargetWindow: (projectRoot?: string) => Nullable<BrowserWindow>
}

/**
 * hook 目标窗口解析+聚焦（所有可见性操作的共同前置）。
 * 界面反馈硬要求：不论 send/focus/screenshot，都要把用户视线带到实际操作的会话上。
 * - workbench 会话：路由到该项目根的 standalone 窗口（无则打开，window-first）；
 * - chat 会话：主窗口。
 * 随后 restore/show/focus，可选等 renderer hook 桥就绪（发消息前必须等，避免丢事件）。
 */
class DesktopHookWindowRouter {
  constructor(private readonly deps: DesktopHookWindowRouterDependencies) {}

  public async resolveAndFocusHookWindow(
    sessionId: string,
    options: { waitBridgeReady?: boolean; assertCurrent?: () => void } = {}
  ): Promise<{
    window: BrowserWindow
    surface: HookSessionSurface
    projectRoot: Nullable<string>
  }> {
    const { desktopActions, resolveHookTargetWindow } = this.deps
    const { surface, projectRoot } = await this.deps.resolveHookSessionSurface(sessionId)
    options.assertCurrent?.()
    const openWindowForRoot = desktopActions.openWorkbenchWindowForRoot

    options.assertCurrent?.()
    const window =
      surface === 'workbench' && projectRoot
        ? (desktopActions.findWorkbenchWindowByRootPath?.(projectRoot) ??
          (openWindowForRoot
            ? await openWindowForRoot({ projectRootPath: projectRoot })
            : resolveHookTargetWindow(projectRoot)))
        : resolveHookTargetWindow()
    options.assertCurrent?.()
    if (!window) {
      throw new AppError('VALIDATION', 'No Velar window is available for the hook session.')
    }

    if (options.waitBridgeReady) {
      const ready = await velarHookBridgeReady.waitFor(
        window.webContents,
        HookWorkbenchBridgeReadyTimeoutMs
      )
      options.assertCurrent?.()
      if (!ready) {
        throw new AppError('TIMEOUT', 'Window renderer did not become hook-ready in time.')
      }
    }

    options.assertCurrent?.()
    if (window.isMinimized()) window.restore()
    if (!window.isVisible()) window.show()
    window.focus()
    // 界面反馈硬要求的另一半:窗口前置只是 OS 级,聊天界面还要真的切到目标会话。
    // chat 面通知 renderer 把目标会话选中(等价侧边栏点击;成员/folder id 由 renderer 解析,
    // 不存在的目标由 renderer 静默忽略——send 新建路径会自己激活)。缺这一步时 focus/send
    // 对已存在会话只聚焦窗口、界面永远停在原成员(真机踩坑)。workbench 面窗口本身即目标。
    if (surface === 'chat') {
      typedIpc.renderer.send(window.webContents, IpcChannel.Chat_HookFocusSession, { sessionId })
    }
    return { window, surface, projectRoot }
  }
}

export { DesktopHookWindowRouter, HookWorkbenchBridgeReadyTimeoutMs, normalizeHookText }
export type { HookSessionSurface }
