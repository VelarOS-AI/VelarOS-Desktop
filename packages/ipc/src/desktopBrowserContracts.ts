/** Desktop 浏览器会话合同。 */
import type {
  BrowserPageNavigationOptions,
  BrowserPagePreviewFrame,
  BrowserSiteContext,
} from '@velaros-ai/capabilities/browser/contracts'

import type { DesktopSessionRequest } from './desktopSpaceContracts'

export const BrowserSessionToolbarHeight = 56

export interface DesktopBrowserSessionState {
  site: Nullable<BrowserSiteContext>
  url: string
  title: string
  visible: boolean
  loading: boolean
  canGoBack: boolean
  canGoForward: boolean
  error: Nullable<string>
}

export interface DesktopBrowserSiteChangedEvent {
  sessionId: string
  state: DesktopBrowserSessionState
}

/**
 * 截图临时改变页面画面时，请可见浏览器窗口绘制定格图，再由宿主隐藏原生页面。
 * frame 是截之前的这一屏，界面盖好后带着 freezeId 回执；frame 为 null 是截完了、拿掉定格图。
 */
export interface DesktopBrowserPageCaptureFreezeEvent {
  sessionId: string
  /** 这一次定格；界面盖好后带着它回执 `Browser_PageCaptureFrozen`。 */
  freezeId: string
  frame: Nullable<BrowserPagePreviewFrame>
}

/** 界面已经把定格图盖在页面上了。 */
export interface DesktopBrowserPageCaptureFrozenRequest {
  freezeId: string
}

export interface DesktopBrowserPageNavigationRequest
  extends DesktopSessionRequest, BrowserPageNavigationOptions {}

export interface DesktopBrowserSiteRequest extends DesktopSessionRequest {
  url: string
}
