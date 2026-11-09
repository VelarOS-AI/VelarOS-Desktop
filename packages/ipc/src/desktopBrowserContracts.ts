/** Desktop Browser 空间 IPC contracts. */

import type {
  BrowserCaptureScreenshotOptions,
  BrowserNavigationHistoryRestore,
  BrowserPageNavigationOptions,
  BrowserPagePreviewFrame,
  BrowserSiteContext,
  BrowserUserScriptManageRequest,
  BrowserViewportOptions,
} from '@velaros-ai/capabilities/browser/contracts'

import type { BrowserRuntimeSessionAddress } from './browserPreviewContracts'
import type { DesktopSessionRequest, DesktopSpaceOverview } from './desktopSpaceContracts'

/**
 * 站点工作区里的产物，按 Platform 落盘的目录分类：截图在 `artifacts/screenshots/`，PDF 在
 * `artifacts/exports/`，录屏在 `artifacts/recordings/`，性能 trace 与堆快照在 `artifacts/performance/`、
 * `artifacts/memory/`；其余（下载、取回的资源、模型指定路径写的文件）归 file。
 */
export type BrowserWorkspaceArtifactKind =
  'screenshot' | 'export' | 'recording' | 'diagnostic' | 'file'

export interface BrowserWorkspaceArtifactListItem {
  kind: BrowserWorkspaceArtifactKind
  /** 绝对路径。 */
  path: string
  /** 相对站点工作区根的路径，分隔符统一为 `/`。 */
  relativePath: string
  name: string
  /** 字节数；读不到是 0。 */
  size: number
  /** 最后修改时间（毫秒）；读不到是 0。 */
  modifiedAt: number
}

export interface BrowserWorkspaceArtifactsOverview {
  browserContext: BrowserSiteContext
  artifacts: BrowserWorkspaceArtifactListItem[]
}

export interface DesktopBrowserSiteChangedEvent {
  sessionId: string
  overview: DesktopSpaceOverview
  navigationHistory?: LooseOptional<BrowserNavigationHistoryRestore>
}

/** 模型或主进程修改受控页面 viewport 后推送给可见浏览器工作区。 */
export interface DesktopBrowserViewportChangedEvent {
  sessionId: string
  viewport: BrowserViewportOptions
  changedAt: number
}

/**
 * 截图要临时改动页面画面（画元素编号、区域与整页按一屏切块重画）时，主进程请可见浏览器工作区用定格图盖住页面：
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

export interface DesktopBrowserPageRuntimeRequest extends BrowserRuntimeSessionAddress {}

/** 工作区是否正在界面中显示；首次网页挂载前也要同步。 */
export interface DesktopBrowserWorkspaceVisibilityRequest extends DesktopSessionRequest {
  visible: boolean
}

export interface DesktopBrowserWorkspaceArtifactsRequest extends DesktopSessionRequest {
  limit?: number
}

export interface DesktopBrowserUserScriptsRequest extends DesktopSessionRequest {
  request: BrowserUserScriptManageRequest
}

export interface DesktopBrowserWorkspaceFileRequest extends DesktopSessionRequest {
  /** 当前站点工作区内的相对路径，或浏览器能力返回的绝对路径。 */
  path: string
  /** Renderer 预览的字符上限；Host 仍会施加硬上限。 */
  maxChars?: number
}

export interface DesktopBrowserPagePresentationRequest extends DesktopBrowserPageRuntimeRequest {
  webContentsId: number
  navigationHistory?: BrowserNavigationHistoryRestore
}

export interface DesktopBrowserPageNavigationRequest
  extends DesktopBrowserPageRuntimeRequest, BrowserPageNavigationOptions {}

export interface DesktopBrowserViewportRequest
  extends DesktopBrowserPageRuntimeRequest, BrowserViewportOptions {}

export interface DesktopBrowserSiteRequest extends DesktopSessionRequest {
  url: string
}

export interface DesktopBrowserScreenshotRequest
  extends DesktopBrowserPageRuntimeRequest, BrowserCaptureScreenshotOptions {}
