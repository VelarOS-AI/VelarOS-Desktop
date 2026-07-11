import {
  defineToolRuntimeSpec,
  type DefineToolRuntimeSpecInput,
  type ToolContractRuntimeSpec,
  type ToolContractSurface,
} from '@velaros/core/tool-contract'
import type {
  BrowserCaptureScreenshotOptions,
  BrowserClickCoordinatesOptions,
  BrowserClickCoordinatesResult,
  BrowserDragOptions,
  BrowserDragResult,
  BrowserElementQueryOptions,
  BrowserElementQueryResult,
  BrowserEmulationOptions,
  BrowserEmulationResult,
  BrowserEvaluateScriptOptions,
  BrowserEvaluateScriptResult,
  BrowserExportPagePdfOptions,
  BrowserExportPagePdfResult,
  BrowserFetchResourceOptions,
  BrowserFetchResourceResult,
  BrowserHandleDialogOptions,
  BrowserHandleDialogResult,
  BrowserHandleDownloadOptions,
  BrowserHandleDownloadResult,
  BrowserHandlePermissionOptions,
  BrowserHandlePermissionResult,
  BrowserHeapSnapshotOptions,
  BrowserHeapSnapshotResult,
  BrowserInspectPageOptions,
  BrowserListMediaSourcesOptions,
  BrowserListMediaSourcesResult,
  BrowserListPageResourcesOptions,
  BrowserListPageResourcesResult,
  BrowserMoveMouseOptions,
  BrowserMoveMouseResult,
  BrowserNetworkControlOptions,
  BrowserNetworkControlResult,
  BrowserNetworkRequestDetailsOptions,
  BrowserNetworkRequestDetailsResult,
  BrowserNetworkResponseBodyOptions,
  BrowserNetworkResponseBodyResult,
  BrowserPageDiagnostics,
  BrowserPageDiagnosticsOptions,
  BrowserPageInspection,
  BrowserPageNavigationOptions,
  BrowserPageNavigationResult,
  BrowserPageScrollOptions,
  BrowserPageScrollResult,
  BrowserPageStorageOptions,
  BrowserPageStorageResult,
  BrowserPageTargetsResult,
  BrowserPageWaitOptions,
  BrowserPageWaitResult,
  BrowserPageWindowState,
  BrowserPageZoomOptions,
  BrowserPageZoomResult,
  BrowserPendingEventsResult,
  BrowserPerformanceInsightOptions,
  BrowserPerformanceInsightResult,
  BrowserPerformanceTraceStartOptions,
  BrowserPerformanceTraceStartResult,
  BrowserPerformanceTraceStopResult,
  BrowserPressKeyOptions,
  BrowserPressKeyResult,
  BrowserScreencastStartOptions,
  BrowserScreencastStartResult,
  BrowserScreencastStopOptions,
  BrowserScreencastStopResult,
  BrowserScreenshotArtifact,
  BrowserSiteContext,
  BrowserSwitchPageTargetOptions,
  BrowserSwitchPageTargetResult,
  BrowserTargetActionOptions,
  BrowserTargetActionResult,
  BrowserTypeTextOptions,
  BrowserTypeTextResult,
  BrowserUploadFileOptions,
  BrowserUploadFileResult,
  BrowserUserScriptManageRequest,
  BrowserUserScriptMutationResult,
  BrowserViewportOptions,
  BrowserViewportResult,
  BrowserWaitForSelectorOptions,
  BrowserWaitForSelectorResult,
  ToolPermission,
  WorkspaceFileEntry,
  WorkspaceListOptions,
  WorkspaceReadFileResult,
  WorkspaceWriteFileOptions,
  WorkspaceWriteFileResult,
} from '@velaros/core/types'

export interface BrowserPageState {
  url: string
  title: string
  loadState: 'loaded' | 'error' | 'unknown'
  lastNavigationError: LooseOptional<{
    url: string
    errorCode: number
    errorDescription: string
    failedAt: number
  }>
}

export interface ToolBrowserApi {
  isActive: () => boolean
  getContext: () => Nullable<BrowserSiteContext>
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
  clickCoordinates: (options: BrowserClickCoordinatesOptions) => Promise<BrowserClickCoordinatesResult>
  dragTargets: (options: BrowserDragOptions) => Promise<BrowserDragResult>
  waitForSelector: (options: BrowserWaitForSelectorOptions) => Promise<BrowserWaitForSelectorResult>
  waitForPage: (options: BrowserPageWaitOptions) => Promise<BrowserPageWaitResult>
  setViewport: (options: BrowserViewportOptions) => Promise<BrowserViewportResult>
  setPageZoom: (options: BrowserPageZoomOptions) => Promise<BrowserPageZoomResult>
  configureNetwork: (options: BrowserNetworkControlOptions) => Promise<BrowserNetworkControlResult>
  readNetworkResponseBody: (
    options: BrowserNetworkResponseBodyOptions
  ) => Promise<BrowserNetworkResponseBodyResult>
  readNetworkRequestDetails: (
    options: BrowserNetworkRequestDetailsOptions
  ) => Promise<BrowserNetworkRequestDetailsResult>
  configureEmulation: (options: BrowserEmulationOptions) => Promise<BrowserEmulationResult>
  /** 开始录制性能 trace。 */
  startPerformanceTrace: (
    options: BrowserPerformanceTraceStartOptions
  ) => Promise<BrowserPerformanceTraceStartResult>
  /** 停止录制并返回 DevTools trace 引擎分析摘要。 */
  stopPerformanceTrace: () => Promise<BrowserPerformanceTraceStopResult>
  /** 对最近一次 trace 的指定 insight 输出详细分析。 */
  analyzePerformanceInsight: (
    options: BrowserPerformanceInsightOptions
  ) => Promise<BrowserPerformanceInsightResult>
  /** 采集 V8 堆快照并落盘到浏览器工作区。 */
  captureHeapSnapshot: (
    options?: BrowserHeapSnapshotOptions
  ) => Promise<BrowserHeapSnapshotResult>
  /** 开始页面录屏。 */
  startScreencast: (
    options?: BrowserScreencastStartOptions
  ) => Promise<BrowserScreencastStartResult>
  /** 停止录屏并合成 GIF 落盘。 */
  stopScreencast: (
    options?: BrowserScreencastStopOptions
  ) => Promise<BrowserScreencastStopResult>
  listPendingEvents: () => Promise<BrowserPendingEventsResult>
  listPageTargets: () => Promise<BrowserPageTargetsResult>
  switchPageTarget: (
    options: BrowserSwitchPageTargetOptions
  ) => Promise<BrowserSwitchPageTargetResult>
  handleDialog: (options: BrowserHandleDialogOptions) => Promise<BrowserHandleDialogResult>
  handleDownload: (options: BrowserHandleDownloadOptions) => Promise<BrowserHandleDownloadResult>
  handlePermission: (options: BrowserHandlePermissionOptions) => Promise<BrowserHandlePermissionResult>
  uploadFile: (options: BrowserUploadFileOptions) => Promise<BrowserUploadFileResult>
  fetchResource: (options: BrowserFetchResourceOptions) => Promise<BrowserFetchResourceResult>
  listMediaSources: (
    options?: BrowserListMediaSourcesOptions
  ) => Promise<BrowserListMediaSourcesResult>
  listPageResources: (
    options?: BrowserListPageResourcesOptions
  ) => Promise<BrowserListPageResourcesResult>
  exportPagePdf: (options?: BrowserExportPagePdfOptions) => Promise<BrowserExportPagePdfResult>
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
  manageUserScripts: (
    request: BrowserUserScriptManageRequest
  ) => Promise<BrowserUserScriptMutationResult>
}

export interface BrowserToolContext {
  abortSignal: AbortSignal
  browser: ToolBrowserApi
}

export type ToolContext = BrowserToolContext

export type VelaToolSurface<
  TSurfaceInput extends Record<string, unknown> = Record<string, unknown>,
  TBaseInput extends Record<string, unknown> = Record<string, unknown>,
> = ToolContractSurface<TSurfaceInput, TBaseInput, BrowserToolContext>

export type VelaTool<TInput extends Record<string, unknown> = Record<string, unknown>> =
  ToolContractRuntimeSpec<TInput, BrowserToolContext, unknown, ToolPermission>

type DefineBrowserToolInput<TInput extends Record<string, unknown>> = Omit<
  DefineToolRuntimeSpecInput<TInput, BrowserToolContext, unknown, ToolPermission>,
  'category'
>

export function defineBrowserTool<TInput extends Record<string, unknown>>(
  input: DefineBrowserToolInput<TInput>
): VelaTool<TInput> {
  return defineToolRuntimeSpec({ ...input, category: 'browser' })
}
