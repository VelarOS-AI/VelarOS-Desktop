import { ElectronBrowserRuntime } from '@velaros-ai/browser/runtime'
import { createComputerRuntime } from '@velaros-ai/velaros/computer'
import { BrowserWindow, dialog } from 'electron'
import { Log } from '@velaros-ai/core'
import { IpcChannel } from '@velaros/ipc'
import type {
  DesktopBrowserSiteChangedEvent,
  DesktopBrowserViewportChangedEvent,
  DesktopProjectRootsChangedEvent,
} from '@velaros/ipc'
import { BrowserAutoSnapshotService } from '@mods/browser/main/BrowserSnapshot'
import { BrowserUserScriptService } from '@mods/browser/main/BrowserUserScriptService'
import { selectBrowserWebAuthnAccount } from '@mods/browser/main/security/BrowserWebAuthnAccountSelection'
import {
  typedIpc,
  resolveTrustedRendererIpcOrigins,
  shouldAdmitRendererIpcPermission,
} from '../../adapters/ipc'
import type { SessionPermissionServiceApi } from '../../application/services/SessionPermissionService'
import type { WorkspaceRootServiceApi } from '../../application/services/WorkspaceRootService'
import { computerHelperLocator } from './SharedResources'
import { createMainServiceShutdown } from '../runtime/Lifecycle'

export interface BrowserResources {
  runtime: ElectronBrowserRuntime
  close(): Promise<void>
}

/** 把浏览器站点变化广播给所有 renderer 窗口，保持侧边栏/状态栏同步。 */
function broadcastBrowserSite(event: DesktopBrowserSiteChangedEvent): void {
  typedIpc.renderer.broadcast(IpcChannel.Browser_SiteChanged, event)
}

/** 把模型设置的页面 viewport 投影到固定尺寸的 renderer 浏览器外框。 */
function broadcastViewport(event: DesktopBrowserViewportChangedEvent): void {
  typedIpc.renderer.broadcast(IpcChannel.Browser_ViewportChanged, event)
}

/** 把模型工具或主进程触发的 workspace root 变化广播给 renderer。 */
function broadcastProjectRoots(event: DesktopProjectRootsChangedEvent): void {
  typedIpc.renderer.broadcast(IpcChannel.Project_RootsChanged, event)
}

/** 原生浏览器资源由应用持有，页面与工作区通知通过宿主端口连接。 */
export function assembleBrowserResources(
  workspaces: WorkspaceRootServiceApi,
  sessionPermissions: Pick<SessionPermissionServiceApi, 'registerBrowserHandler'>
): BrowserResources {
  const log = Log.tag('BrowserResources')
  const computerRuntime = createComputerRuntime({
    resolveHelper: () => computerHelperLocator.resolve(),
  })
  let systemPointerAvailability = { available: false, checkedAt: 0 }
  const browserRuntime = new ElectronBrowserRuntime(
    {
      systemPointerDriver: {
        move: async ({ x, y, durationMs }) => {
          const now = Date.now()
          if (now - systemPointerAvailability.checkedAt >= 10_000) {
            const availability = await computerRuntime.ensureAvailable()
            systemPointerAvailability = { available: availability.available, checkedAt: now }
          }
          if (!systemPointerAvailability.available) return false

          try {
            await computerRuntime.mouseMove(x, y, { durationMs })
            return true
          } catch (error) {
            log.caught(
              'System pointer unavailable; browser synthetic input remains available',
              error
            )
            systemPointerAvailability = { available: false, checkedAt: Date.now() }
            return false
          }
        },
      },
    }
  )
  const rendererIpcTrustedOrigins = resolveTrustedRendererIpcOrigins(process.env)
  const browserAutoSnapshotService = new BrowserAutoSnapshotService(workspaces, browserRuntime)
  const browserUserScriptService = new BrowserUserScriptService(workspaces, browserRuntime)
  const releaseRoots = workspaces.addProjectRootsListener((event) => {
    const liveSessionIds = new Set(workspaces.listSessionIds())
    for (const sessionId of event.sessionIds) {
      if (!liveSessionIds.has(sessionId)) continue

      broadcastProjectRoots({
        sessionId,
        overview: workspaces.getOverview(sessionId),
      })
    }
  })
  // 站点上下文 → renderer 的**唯一**广播点。
  //
  // 以前只有「页面自己导航过来」这一路（下面的 onSessionSiteChange）记得广播，而 agent 的
  // `browser:enter_site` 直接写 workspaceRootService 就返回成功——renderer 收不到通知，
  // `hasBrowserContext` 恒假，内嵌 WebView 永不挂载，之后每个浏览器工具都在 `waitForSession`
  // 上 5 秒超时。挂到 service 的变更通知上之后，**所有**入口（agent 工具 / renderer IPC /
  // 外部 agent 端口 / 运行时回调）自动同一条路，不再依赖各调用点自觉。
  const releaseSites = workspaces.addBrowserSiteListener(({ sessionId, navigationHistory }) => {
    broadcastBrowserSite({
      sessionId,
      overview: workspaces.getOverview(sessionId),
      navigationHistory,
    })
  })
  browserRuntime.setOptions({
    onSessionSiteChange: (sessionId, url, navigationHistory) => {
      // 广播由上面的监听器统一发出；这里只负责把导航历史一并带过去。
      workspaces.enterBrowserSiteContext(sessionId, url, {
        navigationHistory,
      })
    },
    onSessionPageReady: (sessionId, url) => {
      browserAutoSnapshotService.schedule(sessionId, url)
      void browserUserScriptService.injectMatchingScripts(sessionId, url)
    },
    onSessionViewportChange: (sessionId, viewport) => {
      broadcastViewport({ sessionId, viewport, changedAt: Date.now() })
    },
    onSessionClosed: (sessionId) => {
      browserAutoSnapshotService.clearSession(sessionId)
      // clearBrowserSiteContext 自己会广播（见上面的监听器）。
      workspaces.clearBrowserSiteContext(sessionId)
    },
    resolveUnmanagedPermissionRequest: (input) =>
      shouldAdmitRendererIpcPermission(input, {
        trustedOrigins: rendererIpcTrustedOrigins,
      }),
    registerPermissionRequestHandler: (electronSession, handler) =>
      sessionPermissions.registerBrowserHandler(electronSession, handler),
    selectWebAuthnAccount: (request) =>
      selectBrowserWebAuthnAccount(request, async (options) => {
        const parent = BrowserWindow.getFocusedWindow()
        return parent ? dialog.showMessageBox(parent, options) : dialog.showMessageBox(options)
      }),
  })

  return {
    runtime: browserRuntime,
    close: createMainServiceShutdown([
      {
        name: '浏览器工作区订阅',
        dispose: () => {
          releaseRoots()
          releaseSites()
        },
      },
      { name: '浏览器快照', dispose: () => browserAutoSnapshotService.dispose() },
      { name: '浏览器运行时', dispose: () => browserRuntime.dispose() },
      { name: '原生输入', dispose: () => computerRuntime.dispose() },
    ]),
  }
}
