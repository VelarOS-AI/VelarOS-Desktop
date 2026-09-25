/** Desktop Browser 空间 IPC contracts. */

import type {
  BrowserCaptureScreenshotOptions,
  BrowserNavigationHistoryRestore,
  BrowserPageNavigationOptions,
  BrowserSiteContext,
  BrowserUserScriptManageRequest,
  BrowserViewportOptions,
} from '@velaros-ai/velaros/browser/contracts'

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

export interface DesktopBrowserPageRuntimeRequest extends DesktopSessionRequest {
  browserScopeId?: LooseOptional<string>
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

/** 外部浏览器由 Platform 自己找本机 Chrome 启动；界面只给起始地址，不给可执行文件与启动参数。 */
export interface DesktopBrowserPageLaunchRequest extends DesktopBrowserPageRuntimeRequest {
  url?: string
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
