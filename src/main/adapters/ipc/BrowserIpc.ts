import { IpcChannel } from '@velaros/ipc'

import type { BrowserServiceApi } from '../../application/services/BrowserService'
import type { WorkspaceRootServiceApi } from '../../application/services/WorkspaceRootService'
import {
  normalizeDesktopBrowserScreenshotRequest,
  withResolvedDesktopSession,
} from '../windows/native'

import { type IpcAdapter, IpcEndpoint } from './IpcEndpoint'
import { typedIpc } from './IpcTransport'

interface BrowserIpcOptions {
  browser: BrowserServiceApi
  roots: Pick<WorkspaceRootServiceApi, 'getOverview'>
}

/** 浏览器空间：受控页面、站点进出、站点工作区与用户脚本，以及站点、视口变化的通知。 */
class BrowserIpc extends IpcEndpoint implements IpcAdapter {
  constructor(private readonly options: BrowserIpcOptions) {
    super()
  }

  protected registerHandlers(): void {
    const { browser, roots } = this.options
    const visibilityOwners = new Map<number, () => void>()
    this.onRelease(() => {
      for (const release of visibilityOwners.values()) release()
    })
    this.handleResult(IpcChannel.Browser_SetWorkspaceVisibility, (event, request) => {
      const sender = event.sender
      if (!visibilityOwners.has(sender.id)) {
        const clear = (): void => browser.releaseWorkspaceVisibility(sender.id)
        const release = (): void => {
          clear()
          sender.removeListener('destroyed', release)
          sender.removeListener('render-process-gone', clear)
          sender.removeListener('did-start-navigation', onNavigation)
          visibilityOwners.delete(sender.id)
        }
        // renderer 重载和崩溃不会走 React 卸载，也要放行仍在运行的后台页面。
        const onNavigation = (
          _event: Electron.Event,
          _url: string,
          isInPlace: boolean,
          isMainFrame: boolean
        ): void => {
          if (isMainFrame && !isInPlace) clear()
        }
        sender.once('destroyed', release)
        sender.on('render-process-gone', clear)
        sender.on('did-start-navigation', onNavigation)
        visibilityOwners.set(sender.id, release)
      }
      browser.setWorkspaceVisible(request.sessionId, sender.id, request.visible)
    })
    this.handleResult(IpcChannel.Browser_AttachPage, (event, request) =>
      browser.attachPage(withResolvedDesktopSession(event, request))
    )
    this.handleResult(IpcChannel.Browser_DetachPage, (event, request) =>
      browser.detachPage(withResolvedDesktopSession(event, request))
    )
    this.handleResult(IpcChannel.Browser_NavigatePage, (event, request) =>
      browser.navigatePage(withResolvedDesktopSession(event, request))
    )
    this.handleResult(IpcChannel.Browser_SetViewport, (event, request) =>
      browser.setViewport(withResolvedDesktopSession(event, request))
    )
    this.handleResult(IpcChannel.Browser_CapturePageScreenshot, (event, request) =>
      browser.captureScreenshot(normalizeDesktopBrowserScreenshotRequest(event, request))
    )
    this.handleResult(IpcChannel.Browser_PageCaptureFrozen, (_event, request) =>
      browser.confirmPageCaptureFrozen(request.freezeId)
    )
    this.handleResult(IpcChannel.Browser_EnterSite, (event, request) => {
      const { sessionId, url } = withResolvedDesktopSession(event, request)
      browser.enterSite(sessionId, url)
      return roots.getOverview(sessionId)
    })
    this.handleResult(IpcChannel.Browser_LeaveSite, async (event, request) => {
      const { sessionId } = withResolvedDesktopSession(event, request)
      await browser.leaveSite(sessionId)
      return roots.getOverview(sessionId)
    })
    this.handleResult(IpcChannel.Browser_GetWorkspaceArtifacts, (event, request) => {
      const normalized = withResolvedDesktopSession(event, request)
      return browser.listArtifacts(normalized.sessionId, normalized.limit)
    })
    this.handleResult(IpcChannel.Browser_ReadWorkspaceFile, (event, request) => {
      const normalized = withResolvedDesktopSession(event, request)
      return browser.readWorkspaceFile(normalized.sessionId, normalized.path, normalized.maxChars)
    })
    this.handleResult(IpcChannel.Browser_ManageUserScripts, (event, request) => {
      const normalized = withResolvedDesktopSession(event, request)
      return browser.manageUserScripts(normalized.sessionId, normalized.request)
    })
    // 站点变化一律经这里通知界面：界面、模型、页面自己导航，哪条路进出站点都一样。
    this.onRelease(
      browser.onSiteChanged((sessionId, navigationHistory) =>
        typedIpc.renderer.broadcast(IpcChannel.Browser_SiteChanged, {
          sessionId,
          overview: roots.getOverview(sessionId),
          navigationHistory,
        })
      )
    )
    // 截图要临时改动页面画面：请显示这个会话页面的界面盖上（或拿掉）定格图。
    this.onRelease(
      browser.onPageCaptureFreeze((event) =>
        typedIpc.renderer.broadcast(IpcChannel.Browser_PageCaptureFreeze, event)
      )
    )
    this.onRelease(
      browser.onViewportChanged((sessionId, viewport) =>
        typedIpc.renderer.broadcast(IpcChannel.Browser_ViewportChanged, {
          sessionId,
          viewport,
          changedAt: Date.now(),
        })
      )
    )
  }
}

/** 浏览器 IPC 由应用注册器统一安装和释放。 */
export function createBrowserIpc(options: BrowserIpcOptions): IpcAdapter {
  return new BrowserIpc(options)
}
