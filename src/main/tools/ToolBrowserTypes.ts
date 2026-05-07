import type {
  BrowserCaptureScreenshotOptions,
  BrowserClickCoordinatesOptions,
  BrowserClickCoordinatesResult,
  BrowserElementQueryOptions,
  BrowserElementQueryResult,
  BrowserEvaluateScriptOptions,
  BrowserEvaluateScriptResult,
  BrowserInspectPageOptions,
  BrowserMoveMouseOptions,
  BrowserMoveMouseResult,
  BrowserPageDiagnostics,
  BrowserPageDiagnosticsOptions,
  BrowserPageInspection,
  BrowserPageNavigationOptions,
  BrowserPageNavigationResult,
  BrowserPageScrollOptions,
  BrowserPageScrollResult,
  BrowserPageStorageOptions,
  BrowserPageStorageResult,
  BrowserPageWindowState,
  BrowserPressKeyOptions,
  BrowserPressKeyResult,
  BrowserScreenshotArtifact,
  BrowserSiteContext,
  BrowserTargetActionOptions,
  BrowserTargetActionResult,
  BrowserTypeTextOptions,
  BrowserTypeTextResult,
  BrowserViewportOptions,
  BrowserViewportResult,
  BrowserWaitForSelectorOptions,
  BrowserWaitForSelectorResult,
  WorkspaceFileEntry,
  WorkspaceListOptions,
  WorkspaceReadFileResult,
  WorkspaceWriteFileOptions,
  WorkspaceWriteFileResult,
} from '@shared/types'

export interface ToolBrowserApi {
  isActive: () => boolean
  getContext: () => BrowserSiteContext | null
  enterSite: (url: string) => Promise<BrowserSiteContext>
  leaveSite: () => Promise<void>
  showPage: () => Promise<BrowserPageWindowState>
  hidePage: () => Promise<BrowserPageWindowState>
  inspectPage: (options?: BrowserInspectPageOptions) => Promise<BrowserPageInspection>
  captureScreenshot: (
    options?: BrowserCaptureScreenshotOptions
  ) => Promise<BrowserScreenshotArtifact>
  performTargetAction: (options: BrowserTargetActionOptions) => Promise<BrowserTargetActionResult>
  navigatePage: (options: BrowserPageNavigationOptions) => Promise<BrowserPageNavigationResult>
  scrollPage: (options?: BrowserPageScrollOptions) => Promise<BrowserPageScrollResult>
  queryElements: (options: BrowserElementQueryOptions) => Promise<BrowserElementQueryResult>
  getPageDiagnostics: (options?: BrowserPageDiagnosticsOptions) => Promise<BrowserPageDiagnostics>
  typeText: (options: BrowserTypeTextOptions) => Promise<BrowserTypeTextResult>
  pressKey: (options: BrowserPressKeyOptions) => Promise<BrowserPressKeyResult>
  moveMouse: (options: BrowserMoveMouseOptions) => Promise<BrowserMoveMouseResult>
  clickCoordinates: (
    options: BrowserClickCoordinatesOptions
  ) => Promise<BrowserClickCoordinatesResult>
  waitForSelector: (options: BrowserWaitForSelectorOptions) => Promise<BrowserWaitForSelectorResult>
  setViewport: (options: BrowserViewportOptions) => Promise<BrowserViewportResult>
  readPageStorage: (options?: BrowserPageStorageOptions) => Promise<BrowserPageStorageResult>
  evaluateScript: (options: BrowserEvaluateScriptOptions) => Promise<BrowserEvaluateScriptResult>
  getPageState: () => Promise<BrowserPageState>
  listFiles: (options?: WorkspaceListOptions) => Promise<WorkspaceFileEntry[]>
  readFile: (
    path: string,
    startLine?: number,
    endLine?: number,
    maxChars?: number
  ) => Promise<WorkspaceReadFileResult>
  writeFile: (
    path: string,
    content: string,
    options?: WorkspaceWriteFileOptions
  ) => Promise<WorkspaceWriteFileResult>
}

export interface ToolBrowserRuntimeApi {
  openPage: (
    sessionId: string,
    context: BrowserSiteContext,
    abortSignal?: AbortSignal
  ) => Promise<void>
  showPage: (
    sessionId: string,
    context: BrowserSiteContext,
    abortSignal?: AbortSignal
  ) => Promise<BrowserPageWindowState>
  hideSession: (sessionId: string) => Promise<BrowserPageWindowState>
  closeSession: (sessionId: string) => Promise<void>
  inspectPage: (
    sessionId: string,
    context: BrowserSiteContext,
    options?: BrowserInspectPageOptions,
    abortSignal?: AbortSignal
  ) => Promise<BrowserPageInspection>
  captureScreenshot: (
    sessionId: string,
    context: BrowserSiteContext,
    options?: BrowserCaptureScreenshotOptions,
    abortSignal?: AbortSignal
  ) => Promise<BrowserScreenshotArtifact>
  performTargetAction: (
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserTargetActionOptions,
    abortSignal?: AbortSignal
  ) => Promise<BrowserTargetActionResult>
  navigatePage: (
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserPageNavigationOptions,
    abortSignal?: AbortSignal
  ) => Promise<BrowserPageNavigationResult>
  scrollPage: (
    sessionId: string,
    context: BrowserSiteContext,
    options?: BrowserPageScrollOptions,
    abortSignal?: AbortSignal
  ) => Promise<BrowserPageScrollResult>
  queryElements: (
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserElementQueryOptions,
    abortSignal?: AbortSignal
  ) => Promise<BrowserElementQueryResult>
  getPageDiagnostics: (
    sessionId: string,
    context: BrowserSiteContext,
    options?: BrowserPageDiagnosticsOptions,
    abortSignal?: AbortSignal
  ) => Promise<BrowserPageDiagnostics>
  typeText: (
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserTypeTextOptions,
    abortSignal?: AbortSignal
  ) => Promise<BrowserTypeTextResult>
  pressKey: (
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserPressKeyOptions,
    abortSignal?: AbortSignal
  ) => Promise<BrowserPressKeyResult>
  moveMouse: (
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserMoveMouseOptions,
    abortSignal?: AbortSignal
  ) => Promise<BrowserMoveMouseResult>
  clickCoordinates: (
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserClickCoordinatesOptions,
    abortSignal?: AbortSignal
  ) => Promise<BrowserClickCoordinatesResult>
  waitForSelector: (
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserWaitForSelectorOptions,
    abortSignal?: AbortSignal
  ) => Promise<BrowserWaitForSelectorResult>
  setViewport: (
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserViewportOptions,
    abortSignal?: AbortSignal
  ) => Promise<BrowserViewportResult>
  readPageStorage: (
    sessionId: string,
    context: BrowserSiteContext,
    options?: BrowserPageStorageOptions,
    abortSignal?: AbortSignal
  ) => Promise<BrowserPageStorageResult>
  evaluateScript: (
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserEvaluateScriptOptions,
    abortSignal?: AbortSignal
  ) => Promise<BrowserEvaluateScriptResult>
  getPageState: (
    sessionId: string,
    context: BrowserSiteContext,
    abortSignal?: AbortSignal
  ) => Promise<BrowserPageState>
  dispose: () => void
}

export interface BrowserPageState {
  url: string
  title: string
  loadState: 'loaded' | 'error' | 'unknown'
  lastNavigationError: {
    url: string
    errorCode: number
    errorDescription: string
    failedAt: number
  } | null
}
