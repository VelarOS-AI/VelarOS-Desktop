/** Desktop 浏览器会话合同。 */
import type {
  BrowserCaptureScreenshotOptions,
  BrowserPageNavigationOptions,
  BrowserPagePreviewFrame,
  BrowserPageZoomOptions,
  BrowserSiteContext,
  BrowserUserScriptManageRequest,
  BrowserViewportOptions,
} from '@velaros-ai/capabilities/browser/contracts'

import type { DesktopSessionRequest } from './desktopSpaceContracts'

export type DesktopBrowserPanel = 'artifacts' | 'scripts'

export interface DesktopBrowserPanelWindowRequest extends DesktopSessionRequest {
  panel: DesktopBrowserPanel
}

export type { ProjectReadFileResult } from '@velaros-ai/capabilities/browser/contracts'

export interface DesktopBrowserSessionState {
  site: Nullable<BrowserSiteContext>
  url: string
  title: string
  visible: boolean
  loading: boolean
  canGoBack: boolean
  canGoForward: boolean
  error: Nullable<string>
  viewport: Nullable<BrowserViewportOptions>
  zoomFactor: number
}

export type BrowserWorkspaceArtifactKind =
  | 'screenshot'
  | 'export'
  | 'recording'
  | 'diagnostic'
  | 'file'

export interface BrowserWorkspaceArtifactListItem {
  kind: BrowserWorkspaceArtifactKind
  path: string
  relativePath: string
  name: string
  size: number
  modifiedAt: number
}

export interface BrowserWorkspaceArtifactsOverview {
  browserContext: BrowserSiteContext
  artifacts: BrowserWorkspaceArtifactListItem[]
}

export interface DesktopBrowserViewportRequest
  extends DesktopSessionRequest,
    BrowserViewportOptions {}

export interface DesktopBrowserPageZoomRequest
  extends DesktopSessionRequest,
    BrowserPageZoomOptions {}

export interface DesktopBrowserScreenshotRequest
  extends DesktopSessionRequest,
    BrowserCaptureScreenshotOptions {}

export interface DesktopBrowserUserScriptsRequest extends DesktopSessionRequest {
  request: BrowserUserScriptManageRequest
}

export interface DesktopBrowserWorkspaceArtifactsRequest extends DesktopSessionRequest {
  limit?: number
}

export interface DesktopBrowserWorkspaceFileRequest extends DesktopSessionRequest {
  path: string
  maxChars?: number
}

export interface DesktopBrowserSiteChangedEvent {
  sessionId: string
  state: DesktopBrowserSessionState
}

/**
 * 截图临时改变页面画面时，请可见浏览器窗口绘制定格图。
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
  extends DesktopSessionRequest,
    BrowserPageNavigationOptions {}

export interface DesktopBrowserSiteRequest extends DesktopSessionRequest {
  url: string
  /** 聊天链接先展示窗口，再加载站点。地址栏导航不改变窗口可见性。 */
  present?: boolean
}
