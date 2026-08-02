/** Desktop Browser 空间 IPC contracts. */

import type {
  BrowserCaptureScreenshotOptions,
  BrowserElementSelection,
  BrowserNavigationHistoryRestore,
  BrowserPageNavigationOptions,
  BrowserRecipeSkeletonStepKind,
  BrowserUserScriptManageRequest,
  BrowserViewportOptions,
  BrowserWorkspaceArtifactKind,
} from '@velaros-ai/browser/core/contracts'

import type { DesktopSessionRequest, DesktopSpaceOverview } from './desktopSpaceContracts'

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
  kind?: BrowserWorkspaceArtifactKind
  limit?: number
}

export interface DesktopBrowserUserScriptsRequest extends DesktopSessionRequest {
  request: BrowserUserScriptManageRequest
}

export interface DesktopBrowserWorkspaceFileRequest extends DesktopSessionRequest {
  /** 当前站点工作区内的相对路径，或由 browser:files 返回的绝对路径。 */
  path: string
  /** Renderer 预览的字符上限；Host 仍会施加硬上限。 */
  maxChars?: number
}

export interface DesktopBrowserRecipeSkeletonPreviewRequest extends DesktopSessionRequest {
  path: string
}

export interface DesktopBrowserSaveRecipeStepRequest extends DesktopSessionRequest {
  selection: BrowserElementSelection
  stepKind?: BrowserRecipeSkeletonStepKind
  recipePath?: string
}

export interface DesktopBrowserSaveRecipeStepResult {
  recipePath: string
  stepId: string
  stepCount: number
}

export interface DesktopBrowserPagePresentationRequest extends DesktopBrowserPageRuntimeRequest {
  webContentsId: number
  navigationHistory?: BrowserNavigationHistoryRestore
}

export interface DesktopBrowserPageLaunchRequest extends DesktopBrowserPageRuntimeRequest {
  url?: string
  executablePath?: string
  userDataDir?: string
  profileDirectory?: string
  useRealKeychain?: boolean
  args?: string[]
  timeoutMs?: number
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
