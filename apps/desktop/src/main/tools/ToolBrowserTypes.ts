// ToolBrowserApi / BrowserPageState 的权威定义在 @velaros-ai/browser/tools(包工具与 app 共用,
// 曾双份维护并漂移过 getTurnContextSnapshot——不要在本文件重新定义)。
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
  BrowserNavigationHistoryRestore,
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
  BrowserPagePreviewFrame,
  BrowserPagePreviewStreamEvent,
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
  BrowserTurnContextSnapshot,
  BrowserTypeTextOptions,
  BrowserTypeTextResult,
  BrowserUploadFileOptions,
  BrowserUploadFileResult,
  BrowserUserScriptLastRun,
  BrowserUserScriptRecord,
  BrowserViewportOptions,
  BrowserViewportResult,
  BrowserWaitForSelectorOptions,
  BrowserWaitForSelectorResult,
} from '@velaros-ai/browser/core'
import type { BrowserPageState, ToolBrowserApi } from '@velaros-ai/browser/tools'

export type { BrowserPageState, ToolBrowserApi }

/**
 * 浏览器运行时接口。
 *
 * 这是 ToolBrowserApi 背后的底层适配层：每个调用都显式传入 sessionId 和
 * BrowserSiteContext，由 ElectronBrowserRuntime/SessionManager 负责真正控制页面。
 */
export interface ToolBrowserRuntimeApi {
  /** 打开并初始化指定 session 的受控页面。 */
  openPage: (
    sessionId: string,
    context: BrowserSiteContext,
    abortSignal?: AbortSignal
  ) => Promise<void>
  /** 显示某个 session 的页面窗口。 */
  showPage: (
    sessionId: string,
    context: BrowserSiteContext,
    abortSignal?: AbortSignal
  ) => Promise<BrowserPageWindowState>
  /** Rebind the same managed page session to a renderer-owned webview. */
  presentPage?: (
    sessionId: string,
    context: BrowserSiteContext,
    webContentsId: number,
    navigationHistory?: BrowserNavigationHistoryRestore,
    abortSignal?: AbortSignal
  ) => Promise<BrowserPageWindowState>
  /** 隐藏 session 页面，但不销毁底层状态。 */
  hideSession: (sessionId: string) => Promise<BrowserPageWindowState>
  /** 关闭 session 并释放页面资源。 */
  closeSession: (sessionId: string) => Promise<void>
  /** 底层页面结构检查，工具侧的 inspectPage 最终会走到这里。 */
  inspectPage: (
    sessionId: string,
    context: BrowserSiteContext,
    options?: BrowserInspectPageOptions,
    abortSignal?: AbortSignal
  ) => Promise<BrowserPageInspection>
  /** 生成页面截图产物。 */
  captureScreenshot: (
    sessionId: string,
    context: BrowserSiteContext,
    options?: BrowserCaptureScreenshotOptions,
    abortSignal?: AbortSignal
  ) => Promise<BrowserScreenshotArtifact>
  /** 捕获不落盘的轻量预览帧；仅宿主观察后台浏览器时使用。 */
  capturePreviewFrame?: (
    sessionId: string,
    context: BrowserSiteContext,
    options?: { maxWidth?: number; quality?: number },
    abortSignal?: AbortSignal
  ) => Promise<BrowserPagePreviewFrame>
  /** 启动 CDP 实时预览帧流；只供宿主原生画中画使用。 */
  startPreviewFrameStream?: (
    sessionId: string,
    context: BrowserSiteContext,
    options: { maxWidth?: number; quality?: number },
    onEvent: (event: BrowserPagePreviewStreamEvent) => void,
    abortSignal?: AbortSignal
  ) => Promise<void>
  /** 停止指定浏览器 session 的实时预览流。 */
  stopPreviewFrameStream?: (sessionId: string) => Promise<void>
  /** 执行目标元素动作。 */
  performTargetAction: (
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserTargetActionOptions,
    abortSignal?: AbortSignal
  ) => Promise<BrowserTargetActionResult>
  /** 页面导航。 */
  navigatePage: (
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserPageNavigationOptions,
    abortSignal?: AbortSignal
  ) => Promise<BrowserPageNavigationResult>
  /** 页面滚动。 */
  scrollPage: (
    sessionId: string,
    context: BrowserSiteContext,
    options?: BrowserPageScrollOptions,
    abortSignal?: AbortSignal
  ) => Promise<BrowserPageScrollResult>
  /** 页面元素查询。 */
  queryElements: (
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserElementQueryOptions,
    abortSignal?: AbortSignal
  ) => Promise<BrowserElementQueryResult>
  /** 页面运行状态诊断。 */
  getPageDiagnostics: (
    sessionId: string,
    context: BrowserSiteContext,
    options?: BrowserPageDiagnosticsOptions,
    abortSignal?: AbortSignal
  ) => Promise<BrowserPageDiagnostics>
  /** 文本输入。 */
  typeText: (
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserTypeTextOptions,
    abortSignal?: AbortSignal
  ) => Promise<BrowserTypeTextResult>
  /** 键盘按键。 */
  pressKey: (
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserPressKeyOptions,
    abortSignal?: AbortSignal
  ) => Promise<BrowserPressKeyResult>
  /** 鼠标移动。 */
  moveMouse: (
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserMoveMouseOptions,
    abortSignal?: AbortSignal
  ) => Promise<BrowserMoveMouseResult>
  /** 坐标点击。 */
  clickCoordinates: (
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserClickCoordinatesOptions,
    abortSignal?: AbortSignal
  ) => Promise<BrowserClickCoordinatesResult>
  /** 按两个目标元素拖拽。 */
  dragTargets: (
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserDragOptions,
    abortSignal?: AbortSignal
  ) => Promise<BrowserDragResult>
  /** 等待选择器状态变化。 */
  waitForSelector: (
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserWaitForSelectorOptions,
    abortSignal?: AbortSignal
  ) => Promise<BrowserWaitForSelectorResult>
  /** 等待页面 readyState 或短暂停顿。 */
  waitForPage: (
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserPageWaitOptions,
    abortSignal?: AbortSignal
  ) => Promise<BrowserPageWaitResult>
  listPendingEvents: (
    sessionId: string,
    context: BrowserSiteContext,
    abortSignal?: AbortSignal
  ) => Promise<BrowserPendingEventsResult>
  listPageTargets: (
    sessionId: string,
    context: BrowserSiteContext,
    abortSignal?: AbortSignal
  ) => Promise<BrowserPageTargetsResult>
  switchPageTarget: (
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserSwitchPageTargetOptions,
    abortSignal?: AbortSignal
  ) => Promise<BrowserSwitchPageTargetResult>
  handleDialog: (
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserHandleDialogOptions,
    abortSignal?: AbortSignal
  ) => Promise<BrowserHandleDialogResult>
  handleDownload: (
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserHandleDownloadOptions,
    abortSignal?: AbortSignal
  ) => Promise<BrowserHandleDownloadResult>
  handlePermission: (
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserHandlePermissionOptions,
    abortSignal?: AbortSignal
  ) => Promise<BrowserHandlePermissionResult>
  uploadFile: (
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserUploadFileOptions,
    abortSignal?: AbortSignal
  ) => Promise<BrowserUploadFileResult>
  fetchResource: (
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserFetchResourceOptions,
    abortSignal?: AbortSignal
  ) => Promise<BrowserFetchResourceResult>
  listMediaSources: (
    sessionId: string,
    context: BrowserSiteContext,
    options?: BrowserListMediaSourcesOptions,
    abortSignal?: AbortSignal
  ) => Promise<BrowserListMediaSourcesResult>
  listPageResources: (
    sessionId: string,
    context: BrowserSiteContext,
    options?: BrowserListPageResourcesOptions,
    abortSignal?: AbortSignal
  ) => Promise<BrowserListPageResourcesResult>
  exportPagePdf: (
    sessionId: string,
    context: BrowserSiteContext,
    options?: BrowserExportPagePdfOptions,
    abortSignal?: AbortSignal
  ) => Promise<BrowserExportPagePdfResult>
  /** 设置页面 viewport。 */
  setViewport: (
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserViewportOptions,
    abortSignal?: AbortSignal
  ) => Promise<BrowserViewportResult>
  /** 设置页面缩放比例。 */
  setPageZoom: (
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserPageZoomOptions,
    abortSignal?: AbortSignal
  ) => Promise<BrowserPageZoomResult>
  /** 配置外部 CDP 浏览器页面网络状态。 */
  configureNetwork: (
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserNetworkControlOptions,
    abortSignal?: AbortSignal
  ) => Promise<BrowserNetworkControlResult>
  /** 按 requestId 读取当前外部 CDP 页面捕获到的响应体。 */
  readNetworkResponseBody: (
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserNetworkResponseBodyOptions,
    abortSignal?: AbortSignal
  ) => Promise<BrowserNetworkResponseBodyResult>
  /** 按 requestId 读取当前外部 CDP 页面捕获到的请求详情。 */
  readNetworkRequestDetails: (
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserNetworkRequestDetailsOptions,
    abortSignal?: AbortSignal
  ) => Promise<BrowserNetworkRequestDetailsResult>
  /** 配置外部 CDP 浏览器页面环境模拟。 */
  configureEmulation: (
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserEmulationOptions,
    abortSignal?: AbortSignal
  ) => Promise<BrowserEmulationResult>
  /** 开始录制性能 trace。 */
  startPerformanceTrace: (
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserPerformanceTraceStartOptions,
    abortSignal?: AbortSignal
  ) => Promise<BrowserPerformanceTraceStartResult>
  /** 停止性能 trace 录制并返回分析摘要。 */
  stopPerformanceTrace: (
    sessionId: string,
    context: BrowserSiteContext,
    abortSignal?: AbortSignal
  ) => Promise<BrowserPerformanceTraceStopResult>
  /** 对最近一次 trace 的指定 insight 输出详细分析。 */
  analyzePerformanceInsight: (
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserPerformanceInsightOptions,
    abortSignal?: AbortSignal
  ) => Promise<BrowserPerformanceInsightResult>
  /** 采集 V8 堆快照并落盘。 */
  captureHeapSnapshot: (
    sessionId: string,
    context: BrowserSiteContext,
    options?: BrowserHeapSnapshotOptions,
    abortSignal?: AbortSignal
  ) => Promise<BrowserHeapSnapshotResult>
  /** 开始页面录屏。 */
  startScreencast: (
    sessionId: string,
    context: BrowserSiteContext,
    options?: BrowserScreencastStartOptions,
    abortSignal?: AbortSignal
  ) => Promise<BrowserScreencastStartResult>
  /** 停止录屏并合成 GIF 落盘。 */
  stopScreencast: (
    sessionId: string,
    context: BrowserSiteContext,
    options?: BrowserScreencastStopOptions,
    abortSignal?: AbortSignal
  ) => Promise<BrowserScreencastStopResult>
  /** 读取页面存储。 */
  readPageStorage: (
    sessionId: string,
    context: BrowserSiteContext,
    options?: BrowserPageStorageOptions,
    abortSignal?: AbortSignal
  ) => Promise<BrowserPageStorageResult>
  /** 在页面中执行脚本。 */
  evaluateScript: (
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserEvaluateScriptOptions,
    abortSignal?: AbortSignal
  ) => Promise<BrowserEvaluateScriptResult>
  /** 在当前页面运行一个已校验的持久用户脚本。 */
  runUserScript: (
    sessionId: string,
    context: BrowserSiteContext,
    input: { script: BrowserUserScriptRecord; code: string; force?: boolean },
    abortSignal?: AbortSignal
  ) => Promise<BrowserUserScriptLastRun>
  /** 读取当前页面状态。 */
  getPageState: (
    sessionId: string,
    context: BrowserSiteContext,
    abortSignal?: AbortSignal
  ) => Promise<BrowserPageState>
  /** 等待用户停止操作当前浏览器页面，避免模型基于旧页面状态继续执行。 */
  waitForUserActivityIdle?: (
    sessionId: string,
    abortSignal?: AbortSignal,
    onWaitStateChange?: (sessionId: string, state: 'waiting' | 'idle') => void
  ) => Promise<{ waited: boolean; waitedMs: number }>
  /** 模型浏览器动作租约，用于过滤模型自身触发的页面 bridge 事件。 */
  withModelAction?: <T>(sessionId: string, action: () => Promise<T>) => Promise<T>
  /** 启动外部 CDP 浏览器窗口并挂接为当前 session 的页面 driver。 */
  launchExternalBrowserPage?: (
    sessionId: string,
    context: BrowserSiteContext,
    options?: Record<string, unknown>,
    abortSignal?: AbortSignal
  ) => Promise<BrowserPageWindowState>
  /** 启动后台 CloakBrowser 页面并挂接为当前 session 的页面 driver。 */
  launchBackgroundBrowserPage?: (
    sessionId: string,
    context: BrowserSiteContext,
    options?: Record<string, unknown>,
    abortSignal?: AbortSignal
  ) => Promise<BrowserPageWindowState>
  /** 每回合浏览器上下文快照：同步读取缓存态，供消息发送路径与工具结果增强使用。 */
  getTurnContextSnapshot?: (sessionId: string) => Nullable<BrowserTurnContextSnapshot>
  /** 应用退出或运行时重建时释放全部 browser 资源。 */
  dispose: () => void
}
