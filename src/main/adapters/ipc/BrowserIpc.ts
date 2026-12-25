import { IpcChannel } from '@velaros/ipc'

import type { BrowserFeature } from '../../application/services/BrowserFeature'
import type { BrowserServiceApi } from '../../application/services/BrowserService'
import { withResolvedDesktopSession } from '../windows/native'

import { type IpcAdapter, IpcEndpoint } from './IpcEndpoint'
import { typedIpc } from './IpcTransport'

interface BrowserIpcOptions {
  browser: BrowserServiceApi
}

/** 独立浏览器窗口的展示、导航、状态与截图定格通知。 */
class BrowserIpc extends IpcEndpoint implements IpcAdapter {
  constructor(private readonly options: BrowserIpcOptions) {
    super()
  }

  protected registerHandlers(): void {
    const { browser } = this.options
    this.handleResult(IpcChannel.Browser_ShowSessionWindow, (_event, request) =>
      browser.showSessionWindow(request.sessionId)
    )
    this.handleResult(IpcChannel.Browser_ToggleSessionWindow, (_event, request) =>
      browser.toggleSessionWindow(request.sessionId)
    )
    this.handleResult(IpcChannel.Browser_ShowPanelWindow, (_event, request) =>
      browser.showPanelWindow(request.sessionId, request.panel)
    )
    this.handleResult(IpcChannel.Browser_GetSessionState, (_event, request) =>
      browser.getSessionState(request.sessionId)
    )
    this.handleResult(IpcChannel.Browser_OpenHome, (_event, request) =>
      browser.openHome(request.sessionId)
    )
    this.handleResult(IpcChannel.Browser_SetViewport, (_event, { sessionId, ...options }) =>
      browser.setViewport(sessionId, options)
    )
    this.handleResult(IpcChannel.Browser_SetPageZoom, (_event, { sessionId, ...options }) =>
      browser.setPageZoom(sessionId, options)
    )
    this.handleResult(
      IpcChannel.Browser_CapturePageScreenshot,
      (_event, { sessionId, ...options }) => browser.captureScreenshot(sessionId, options)
    )
    this.handleResult(IpcChannel.Browser_ManageUserScripts, (_event, { sessionId, request }) =>
      browser.manageUserScripts(sessionId, request)
    )
    this.handleResult(IpcChannel.Browser_GetWorkspaceArtifacts, (_event, request) =>
      browser.listArtifacts(request.sessionId, request.limit)
    )
    this.handleResult(IpcChannel.Browser_ReadWorkspaceFile, (_event, request) =>
      browser.readWorkspaceFile(request.sessionId, request.path, request.maxChars)
    )
    this.handleResult(IpcChannel.Browser_NavigatePage, (event, request) =>
      browser.navigatePage(withResolvedDesktopSession(event, request))
    )
    this.handleResult(IpcChannel.Browser_PageCaptureFrozen, (_event, request) =>
      browser.confirmPageCaptureFrozen(request.freezeId)
    )
    this.handleResult(IpcChannel.Browser_EnterSite, async (event, request) => {
      const { sessionId, url } = withResolvedDesktopSession(event, request)
      await browser.enterSite(sessionId, url, request.present)
      return browser.getSessionState(sessionId)
    })
    // 站点变化一律经这里通知界面：界面、模型、页面自己导航，哪条路进出站点都一样。
    this.onRelease(
      browser.onSiteChanged((sessionId) =>
        typedIpc.renderer.broadcast(IpcChannel.Browser_SiteChanged, {
          sessionId,
          state: browser.getSessionState(sessionId),
        })
      )
    )
    // 截图要临时改动页面画面：请显示这个会话页面的界面盖上（或拿掉）定格图。
    this.onRelease(
      browser.onPageCaptureFreeze((event) =>
        typedIpc.renderer.broadcast(IpcChannel.Browser_PageCaptureFreeze, event)
      )
    )
  }
}

/** 只有已安装、已启用的浏览器接受工作台请求和截图回执。 */
class BrowserFeatureIpc extends IpcEndpoint {
  constructor(private readonly feature: Pick<BrowserFeature, 'subscribe'>) {
    super()
  }

  protected registerHandlers(): void {
    let detach: (() => void) | undefined
    this.onRelease(() => detach?.())
    this.onRelease(
      this.feature.subscribe((browser) => {
        detach?.()
        detach = browser ? new BrowserIpc({ browser }).register() : undefined
      })
    )
  }
}

export function createBrowserIpc(feature: Pick<BrowserFeature, 'subscribe'>): IpcAdapter {
  return new BrowserFeatureIpc(feature)
}
