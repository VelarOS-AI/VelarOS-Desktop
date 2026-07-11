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
  BrowserPagePreviewFrame,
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
  BrowserUserActivitySummary,
  BrowserUserScriptLastRun,
  BrowserUserScriptManageRequest,
  BrowserUserScriptMutationResult,
  BrowserUserScriptRecord,
  BrowserViewportOptions,
  BrowserViewportResult,
  BrowserWaitForSelectorOptions,
  BrowserWaitForSelectorResult,
  WorkspaceFileEntry,
  WorkspaceListOptions,
  WorkspaceReadFileResult,
  WorkspaceWriteFileOptions,
  WorkspaceWriteFileResult,
} from '@velaros/core/types'

/**
 * 工具侧看到的浏览器能力。
 *
 * @velaros/browser-tools 下的工具只依赖这个接口，不直接碰 Electron runtime。
 * 它已经绑定了当前 session 和 browser site context，因此方法参数里不再重复传 sessionId。
 */
export interface ToolBrowserApi {
  /** 当前 session 是否已经进入 browser site 模式。 */
  isActive: () => boolean
  /** 读取当前站点上下文。 */
  getContext: () => Nullable<BrowserSiteContext>
  /** 进入某个 URL 对应的 browser 工作区，并准备该站点的私有文件区。 */
  enterSite: (url: string) => Promise<BrowserSiteContext>
  /** 退出 browser site 模式，后续 browser 工具会不可用。 */
  leaveSite: () => Promise<void>
  /** 把受控浏览器页面显示出来。 */
  showPage: () => Promise<BrowserPageWindowState>
  /** 隐藏受控浏览器页面，但保留 session。 */
  hidePage: () => Promise<BrowserPageWindowState>
  /** 抽取页面结构、可点击元素和基础状态，供模型决定下一步。 */
  inspectPage: (options?: BrowserInspectPageOptions) => Promise<BrowserPageInspection>
  /** 截图并把图片作为工作区产物保存。 */
  captureScreenshot: (
    options?: BrowserCaptureScreenshotOptions
  ) => Promise<BrowserScreenshotArtifact>
  /** 按目标元素描述执行点击等动作，比坐标点击更稳定。 */
  performTargetAction: (options: BrowserTargetActionOptions) => Promise<BrowserTargetActionResult>
  /** 导航到新地址或触发前进/后退/刷新。 */
  navigatePage: (options: BrowserPageNavigationOptions) => Promise<BrowserPageNavigationResult>
  /** 滚动页面，用于长页面探查和定位目标元素。 */
  scrollPage: (options?: BrowserPageScrollOptions) => Promise<BrowserPageScrollResult>
  /** 用选择器/文本条件查询页面元素。 */
  queryElements: (options: BrowserElementQueryOptions) => Promise<BrowserElementQueryResult>
  /** 获取控制台、网络和加载状态等诊断信息。 */
  getPageDiagnostics: (options?: BrowserPageDiagnosticsOptions) => Promise<BrowserPageDiagnostics>
  /** 向当前焦点或目标元素输入文本。 */
  typeText: (options: BrowserTypeTextOptions) => Promise<BrowserTypeTextResult>
  /** 发送键盘按键，如 Enter、Escape、Tab。 */
  pressKey: (options: BrowserPressKeyOptions) => Promise<BrowserPressKeyResult>
  /** 移动鼠标，用于 hover 或人工可视化调试。 */
  moveMouse: (options: BrowserMoveMouseOptions) => Promise<BrowserMoveMouseResult>
  /** 坐标点击，作为目标元素点击失败时的兜底能力。 */
  clickCoordinates: (
    options: BrowserClickCoordinatesOptions
  ) => Promise<BrowserClickCoordinatesResult>
  /** 按两个目标元素拖拽。 */
  dragTargets: (options: BrowserDragOptions) => Promise<BrowserDragResult>
  /** 等待选择器出现/消失，保证后续动作在页面稳定后执行。 */
  waitForSelector: (options: BrowserWaitForSelectorOptions) => Promise<BrowserWaitForSelectorResult>
  /** 等待页面 readyState 或短暂停顿，适合轻量异步渲染稳定。 */
  waitForPage: (options: BrowserPageWaitOptions) => Promise<BrowserPageWaitResult>
  /** 修改受控浏览器 viewport，便于复现移动端或桌面布局。 */
  setViewport: (options: BrowserViewportOptions) => Promise<BrowserViewportResult>
  /** 调整页面缩放比例，便于视觉定位和点击。 */
  setPageZoom: (options: BrowserPageZoomOptions) => Promise<BrowserPageZoomResult>
  /** 配置外部 CDP 浏览器页面网络状态。 */
  configureNetwork: (
    options: BrowserNetworkControlOptions
  ) => Promise<BrowserNetworkControlResult>
  /** 按 browser_list_network_events 返回的 requestId 读取外部 CDP 响应体。 */
  readNetworkResponseBody: (
    options: BrowserNetworkResponseBodyOptions
  ) => Promise<BrowserNetworkResponseBodyResult>
  /** 按 requestId 读取请求、响应、timing 和可选响应体详情。 */
  readNetworkRequestDetails: (
    options: BrowserNetworkRequestDetailsOptions
  ) => Promise<BrowserNetworkRequestDetailsResult>
  /** 配置外部 CDP 浏览器页面环境模拟。 */
  configureEmulation: (
    options: BrowserEmulationOptions
  ) => Promise<BrowserEmulationResult>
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
  /** 列出待处理的 dialog/download/permission 事件。 */
  listPendingEvents: () => Promise<BrowserPendingEventsResult>
  /** 枚举当前受控页面 target。 */
  listPageTargets: () => Promise<BrowserPageTargetsResult>
  /** 切换当前受控的外部 CDP page target。 */
  switchPageTarget: (
    options: BrowserSwitchPageTargetOptions
  ) => Promise<BrowserSwitchPageTargetResult>
  /** 处理 JS 弹窗。 */
  handleDialog: (options: BrowserHandleDialogOptions) => Promise<BrowserHandleDialogResult>
  /** 接受或取消待处理下载。 */
  handleDownload: (options: BrowserHandleDownloadOptions) => Promise<BrowserHandleDownloadResult>
  /** 允许或拒绝权限请求。 */
  handlePermission: (
    options: BrowserHandlePermissionOptions
  ) => Promise<BrowserHandlePermissionResult>
  /** 向 file input 上传文件。 */
  uploadFile: (options: BrowserUploadFileOptions) => Promise<BrowserUploadFileResult>
  /** 用当前会话 cookie 下载远程资源到浏览器工作区。 */
  fetchResource: (options: BrowserFetchResourceOptions) => Promise<BrowserFetchResourceResult>
  /** 枚举当前页面媒体 URL。 */
  listMediaSources: (
    options?: BrowserListMediaSourcesOptions
  ) => Promise<BrowserListMediaSourcesResult>
  /** 枚举页面链接、iframe 与媒体概览。 */
  listPageResources: (
    options?: BrowserListPageResourcesOptions
  ) => Promise<BrowserListPageResourcesResult>
  /** 将当前页面导出为 PDF。 */
  exportPagePdf: (options?: BrowserExportPagePdfOptions) => Promise<BrowserExportPagePdfResult>
  /** 读取 localStorage/sessionStorage/cookie 等页面存储。 */
  readPageStorage: (options?: BrowserPageStorageOptions) => Promise<BrowserPageStorageResult>
  /** 在页面上下文执行受控脚本，适合读取复杂 DOM 状态。 */
  evaluateScript: (options: BrowserEvaluateScriptOptions) => Promise<BrowserEvaluateScriptResult>
  /** 获取当前页轻量状态，通常用于动作后的确认。 */
  getPageState: () => Promise<BrowserPageState>
  /** 每回合浏览器上下文快照：同步读取缓存态，不进动作队列、不做页面往返。 */
  getTurnContextSnapshot?: () => Nullable<BrowserTurnContextSnapshot>
  /** 列出 browser 工作区里的私有文件产物。 */
  listFiles: (options?: WorkspaceListOptions) => Promise<WorkspaceFileEntry[]>
  /** 读取 browser 工作区文件，和普通 workspace 隔离。 */
  readFile: (
    path: string,
    startLine?: number,
    endLine?: number,
    maxChars?: number
  ) => Promise<WorkspaceReadFileResult>
  /** 写入 browser 工作区文件，常用于保存 recipe、截图说明或抓取结果。 */
  writeFile: (
    path: string,
    content: string,
    options?: WorkspaceWriteFileOptions
  ) => Promise<WorkspaceWriteFileResult>
  /** 管理当前浏览器会话共享的持久用户脚本。 */
  manageUserScripts: (
    request: BrowserUserScriptManageRequest
  ) => Promise<BrowserUserScriptMutationResult>
}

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

/** 浏览器页面的轻量状态快照。 */
export interface BrowserPageState {
  /** 当前 URL。 */
  url: string
  /** 当前 document.title。 */
  title: string
  /** 最近一次加载是否成功。 */
  loadState: 'loaded' | 'error' | 'unknown'
  /** 最近一次导航失败详情；成功或未知时为 null。 */
  lastNavigationError: LooseOptional<{
    url: string
    errorCode: number
    errorDescription: string
    failedAt: number
  }>
}
