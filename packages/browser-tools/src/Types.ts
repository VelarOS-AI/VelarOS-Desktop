import type { z } from 'zod'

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
  BrowserPageZoomOptions,
  BrowserPageZoomResult,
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
  ToolCapabilitySchema,
  ToolExposurePolicy,
  ToolPermission,
  ToolSurfaceProfileId,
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

export interface VelaToolSurface<
  TSurfaceInput extends Record<string, unknown> = Record<string, unknown>,
  TBaseInput extends Record<string, unknown> = Record<string, unknown>,
> {
  description: string
  schema: z.ZodType<TSurfaceInput>
  normalize?(input: TSurfaceInput, ctx: BrowserToolContext): TBaseInput
}

export interface VelaTool<TInput extends Record<string, unknown> = Record<string, unknown>> {
  description: string
  schema: z.ZodType<TInput>
  surfaces?: Partial<Record<ToolSurfaceProfileId, VelaToolSurface<Record<string, unknown>, TInput>>>
  permissions: ToolPermission[]
  capabilities?: ToolCapabilitySchema
  exposure?: ToolExposurePolicy
  isAvailable?: (ctx: BrowserToolContext) => boolean
  isConcurrencySafe?: (input: TInput) => boolean
  execute: (input: TInput, ctx: BrowserToolContext) => Promise<unknown>
}
