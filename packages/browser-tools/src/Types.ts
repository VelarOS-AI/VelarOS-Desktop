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
  BrowserPageZoomOptions,
  BrowserPageZoomResult,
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
  BrowserPendingEventsResult,
  BrowserHandleDialogOptions,
  BrowserHandleDialogResult,
  BrowserHandleDownloadOptions,
  BrowserHandleDownloadResult,
  BrowserHandlePermissionOptions,
  BrowserHandlePermissionResult,
  BrowserUploadFileOptions,
  BrowserUploadFileResult,
  BrowserFetchResourceOptions,
  BrowserFetchResourceResult,
  BrowserListMediaSourcesOptions,
  BrowserListMediaSourcesResult,
  BrowserListPageResourcesOptions,
  BrowserListPageResourcesResult,
  BrowserExportPagePdfOptions,
  BrowserExportPagePdfResult,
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
  waitForSelector: (options: BrowserWaitForSelectorOptions) => Promise<BrowserWaitForSelectorResult>
  setViewport: (options: BrowserViewportOptions) => Promise<BrowserViewportResult>
  setPageZoom: (options: BrowserPageZoomOptions) => Promise<BrowserPageZoomResult>
  listPendingEvents: () => Promise<BrowserPendingEventsResult>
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
