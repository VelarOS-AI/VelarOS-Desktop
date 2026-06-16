import { createHash } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, resolve } from 'node:path'

import electron from 'electron'

import { AppError } from '@velaros/core/error'
import { logRuntime } from '@velaros/core/logger'
import type {
  BrowserCaptureScreenshotOptions,
  BrowserClickCoordinatesOptions,
  BrowserClickCoordinatesResult,
  BrowserDomStabilityOptions,
  BrowserElementQueryOptions,
  BrowserElementQueryResult,
  BrowserElementTargetHint,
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
  BrowserInspectPageOptions,
  BrowserListMediaSourcesOptions,
  BrowserListMediaSourcesResult,
  BrowserListPageResourcesOptions,
  BrowserListPageResourcesResult,
  BrowserLoginDetection,
  BrowserMediaSourceItem,
  BrowserMouseButton,
  BrowserMoveMouseOptions,
  BrowserMoveMouseResult,
  BrowserNavigationHistoryRestore,
  BrowserPageDiagnostics,
  BrowserPageDiagnosticsOptions,
  BrowserPageInspection,
  BrowserPageNavigationOptions,
  BrowserPageNavigationResult,
  BrowserPageScrollOptions,
  BrowserPageScrollResult,
  BrowserPageStabilityResult,
  BrowserPageStorageOptions,
  BrowserPageStorageResult,
  BrowserPageWindowState,
  BrowserPageZoomOptions,
  BrowserPageZoomResult,
  BrowserPendingEventsResult,
  BrowserPressKeyOptions,
  BrowserPressKeyResult,
  BrowserScreenshotArtifact,
  BrowserScreenshotCaptureRegion,
  BrowserScreenshotDiff,
  BrowserScreenshotElementLabel,
  BrowserScreenshotElementLabelOptions,
  BrowserScreenshotMetadata,
  BrowserScreenshotModelImage,
  BrowserScreenshotModelImageOptions,
  BrowserScreenshotRegionOptions,
  BrowserSiteContext,
  BrowserTargetActionOptions,
  BrowserTargetActionResult,
  BrowserTypeTextOptions,
  BrowserTypeTextResult,
  BrowserUploadFileOptions,
  BrowserUploadFileResult,
  BrowserUserActivitySummary,
  BrowserViewportOptions,
  BrowserViewportResult,
  BrowserWaitForSelectorOptions,
  BrowserWaitForSelectorResult,
} from '@velaros/core/types'
import {
  getBrowserUrlCandidate,
  resolveBrowserSearchFallbackUrl,
} from '@velaros/core/utils/BrowserAddressHelper'
import {
  getRelativePathInsideRoot,
  toPortableRelativePath,
} from '@velaros/core/utils/PathContainmentHelper'
import { TimerScope } from '@velaros/core/utils/TimerScope'

import {
  BrowserActivityCoordinator,
  type BrowserUserActivityWaitState,
} from './BrowserActivityCoordinator'
import { BrowserDiagnosticsRecorder } from './BrowserDiagnosticsRecorder'
import { BrowserPageScriptBuilder } from './BrowserPageScriptBuilder'
import { BrowserPageWaiter } from './BrowserPageWaiter'
import {
  type BrowserSession,
  DEFAULT_BROWSER_VIEWPORT,
  type ElectronBrowserRuntimeOptions,
} from './BrowserRuntimeTypes'
import { BrowserSessionActionQueue } from './BrowserSessionActionQueue'
import { BrowserSessionManager } from './BrowserSessionManager'

interface BrowserPointerPoint {
  x: number
  y: number
}

interface BrowserScreenshotDiffFrame {
  fingerprint: string
  sample: Buffer
}

interface BrowserScreenshotImageCapture {
  image: Electron.NativeImage
  capture: BrowserScreenshotCaptureRegion
}

type ElectronNetFetchOptions = Parameters<typeof electron.net.fetch>[1] & {
  session?: Electron.Session
}

const DefaultScreenshotModelImageMaxWidth = 1280
const DefaultScreenshotModelImageMaxHeight = 900
const DefaultScreenshotModelImageQuality = 72
const DefaultScreenshotFullPageMaxWidth = 10_000
const DefaultScreenshotFullPageMaxHeight = 16_000
const DefaultScreenshotElementLabelLimit = 40
const DefaultFetchResourceMaxBytes = 50 * 1024 * 1024
const DefaultListMediaSourcesLimit = 80

/**
 * Electron 内嵌浏览器运行时。
 *
 * 实现 ToolBrowserRuntimeApi，统一管理 WebContents 会话、导航、页面检查、
 * 截图、输入事件、脚本执行和诊断读取。所有同 session 操作通过队列串行化。
 */
class ElectronBrowserRuntime {
  private readonly log = logRuntime.tag('ElectronBrowserRuntime')
  /** 串行化同一个 session 的 WebContents 操作。 */
  private readonly actionQueue = new BrowserSessionActionQueue()
  /** 收集 console/load/render 诊断。 */
  private readonly diagnostics = new BrowserDiagnosticsRecorder()
  /** 处理导航和动作后的等待逻辑。 */
  private readonly pageWaiter = new BrowserPageWaiter()
  /** 页面注入脚本构造器。 */
  private readonly scripts = new BrowserPageScriptBuilder()
  /** 会话和 WebContents 事件管理器。 */
  private readonly sessionManager: BrowserSessionManager
  /** 用户与模型浏览器操作协调器。 */
  private readonly activityCoordinator = new BrowserActivityCoordinator()
  /** 记录每个 WebContents 的最新页面内指针位置，用于绘制连续轨迹。 */
  private readonly pointerPositions = new Map<number, BrowserPointerPoint>()
  /** 记录上一次截图采样，用于返回轻量 diff 元数据。 */
  private readonly screenshotDiffFrames = new Map<string, BrowserScreenshotDiffFrame>()

  constructor(options: ElectronBrowserRuntimeOptions = {}) {
    this.sessionManager = new BrowserSessionManager({
      callbacks: this.withActivityCallbacks(options),
      diagnostics: this.diagnostics,
      pageWaiter: this.pageWaiter,
      normalizeUrl: (rawUrl) => this.normalizeUrl(rawUrl),
    })
  }

  /** 更新运行时回调。 */
  public setOptions(options: ElectronBrowserRuntimeOptions): void {
    this.sessionManager.setCallbacks(this.withActivityCallbacks(options))
  }

  /** 等待用户停止操作当前浏览器页面。 */
  public waitForUserActivityIdle(
    sessionId: string,
    abortSignal?: AbortSignal,
    onWaitStateChange?: (sessionId: string, state: BrowserUserActivityWaitState) => void
  ): Promise<{ waited: boolean; waitedMs: number }> {
    return this.activityCoordinator.waitForUserIdle(sessionId, abortSignal, onWaitStateChange)
  }

  /** 标记模型浏览器动作租约，避免把模型自身动作记录成用户活动。 */
  public withModelAction<T>(sessionId: string, action: () => Promise<T>): Promise<T> {
    return this.activityCoordinator.withModelAction(sessionId, action)
  }

  /** 消费用户浏览器活动摘要，用于下一轮模型上下文。 */
  public consumeUserActivitySummary(sessionId: string): Nullable<BrowserUserActivitySummary> {
    return this.activityCoordinator.consumeActivitySummary(sessionId)
  }

  // B1: 轻量页面状态查询（只读，走 runReadOnly）
  public async getPageState(
    sessionId: string,
    context: BrowserSiteContext,
    abortSignal?: AbortSignal
  ): Promise<{
    url: string
    title: string
    loadState: 'loaded' | 'error' | 'unknown'
    lastNavigationError: LooseOptional<{
      url: string
      errorCode: number
      errorDescription: string
      failedAt: number
    }>
  }> {
    return this.actionQueue.runReadOnly(sessionId, async () => {
      abortSignal?.throwIfAborted()
      const session = this.sessionManager.getSession(sessionId)
      if (!session) throw new AppError('NOT_FOUND', `浏览器会话不存在：${sessionId}`)
      const wc = session.webContents
      // getPageState 不注入脚本，只读取 WebContents 已知状态。
      const url = this.getLoadedPageUrl(session) ?? session.url ?? ''
      const title = wc.getTitle() || ''
      const loadState = session.lastNavigationError ? 'error' : url ? 'loaded' : 'unknown'
      return { url, title, loadState, lastNavigationError: toNullable(session.lastNavigationError) }
    })
  }

  /** 确保浏览器会话打开到 context.url。 */
  public async openPage(
    sessionId: string,
    context: BrowserSiteContext,
    abortSignal?: AbortSignal
  ): Promise<void> {
    await this.actionQueue.run(sessionId, async () => {
      await this.ensureContextPageUnlocked(sessionId, context, abortSignal)
    })
  }

  /** 展示浏览器页面并聚焦 WebContents。 */
  public async showPage(
    sessionId: string,
    context: BrowserSiteContext,
    abortSignal?: AbortSignal
  ): Promise<BrowserPageWindowState> {
    return this.actionQueue.run(sessionId, async () => {
      abortSignal?.throwIfAborted()
      const session = await this.ensureContextPageUnlocked(sessionId, context, abortSignal)
      session.visible = true
      this.focusWebContents(session)

      return this.buildWindowState(session)
    })
  }

  /** 接管 renderer webContents，并恢复历史记录后打开目标页面。 */
  public async presentPage(
    sessionId: string,
    context: BrowserSiteContext,
    webContentsId: number,
    navigationHistory?: BrowserNavigationHistoryRestore,
    abortSignal?: AbortSignal
  ): Promise<BrowserPageWindowState> {
    return this.actionQueue.run(sessionId, async () => {
      abortSignal?.throwIfAborted()
      const embeddedWebContents = electron.webContents.fromId(webContentsId)
      if (!embeddedWebContents || embeddedWebContents.isDestroyed()) {
        throw new AppError('VALIDATION', '内嵌浏览器页面不可用，无法接管页面会话。')
      }

      this.sessionManager.attachWebContents(sessionId, embeddedWebContents)
      // 恢复历史只是优化，失败时 ensureContextPageUnlocked 会正常加载 context.url。
      await this.restoreNavigationHistory(embeddedWebContents, navigationHistory, abortSignal)
      const session = await this.ensureContextPageUnlocked(sessionId, context, abortSignal)
      session.visible = true

      return this.buildWindowState(session)
    })
  }

  /** 隐藏会话但不销毁 WebContents。 */
  public async hideSession(sessionId: string): Promise<BrowserPageWindowState> {
    return this.actionQueue.run(sessionId, async () => {
      const session = this.sessionManager.getSession(sessionId)

      if (!session || session.webContents.isDestroyed())
        return {
          active: false,
          visible: false,
          url: null,
          title: null,
          canGoBack: false,
          canGoForward: false,
        }

      session.visible = false
      return this.buildWindowState(session)
    })
  }

  /** 关闭会话并清空队列。 */
  public async closeSession(sessionId: string): Promise<void> {
    await this.actionQueue.run(sessionId, async () => {
      const session = this.sessionManager.getSession(sessionId)
      if (session) {
        this.pointerPositions.delete(session.webContents.id)
      }
      this.sessionManager.closeSession(sessionId)
    })
    this.actionQueue.clear(sessionId)
    this.activityCoordinator.clearSession(sessionId)
  }

  /** 释放全部浏览器运行时状态。 */
  public dispose(): void {
    this.actionQueue.clearAll()
    this.pointerPositions.clear()
    this.sessionManager.dispose()
  }

  private withActivityCallbacks(
    options: ElectronBrowserRuntimeOptions
  ): ElectronBrowserRuntimeOptions {
    return {
      ...options,
      onUserActivity: (activity) => {
        this.activityCoordinator.recordUserActivity(activity)
        options.onUserActivity?.(activity)
      },
    }
  }

  /** 检查页面结构。 */
  public async inspectPage(
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserInspectPageOptions = {},
    abortSignal?: AbortSignal
  ): Promise<BrowserPageInspection> {
    // inspectPage 会触碰共享 WebContents，需要通过 runReadOnly 跟导航保持顺序。
    return this.actionQueue.runReadOnly(sessionId, async () => {
      abortSignal?.throwIfAborted()
      const session = await this.getLivePageSessionUnlocked(sessionId, abortSignal)
      // E1: network idle 等待 — SPA 渲染完成后再抓取，避免拿到旧内容
      if (options.waitForNetworkIdle) {
        await this.pageWaiter.waitForNetworkIdle(
          session.webContents,
          isNumber(options.waitForNetworkIdle) ? options.waitForNetworkIdle : 500
        )
      }
      const maxTextChars = options.maxTextChars ?? 20_000
      const maxHtmlChars = options.maxHtmlChars ?? 30_000
      const maxElements = options.maxElements ?? 80

      // 检查脚本在页面上下文中执行，返回纯 JSON 结构。
      return session.webContents.executeJavaScript(
        this.scripts.buildInspectionScript({
          includeHtml: !!options.includeHtml,
          maxTextChars,
          maxHtmlChars,
          maxElements,
        }),
        true
      ) as Promise<BrowserPageInspection>
    })
  }

  /** 截图并保存到浏览器工作区。 */
  public async captureScreenshot(
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserCaptureScreenshotOptions = {},
    abortSignal?: AbortSignal
  ): Promise<BrowserScreenshotArtifact> {
    return this.actionQueue.run(sessionId, async () => {
      abortSignal?.throwIfAborted()
      const session = await this.getLivePageSessionUnlocked(sessionId, abortSignal)
      if (this.isWebContentsLoading(session.webContents)) {
        await this.pageWaiter.waitForNavigationToSettle(session.webContents, abortSignal)
      }
      if (options.waitForNetworkIdle) {
        await this.pageWaiter.waitForNetworkIdle(
          session.webContents,
          isNumber(options.waitForNetworkIdle) ? options.waitForNetworkIdle : 700
        )
      }
      const stabilityOptions = this.resolveDomStabilityOptions(options.waitForDomStable)
      const stability = stabilityOptions
        ? await this.pageWaiter.waitForDomAndLayoutStable(
            session.webContents,
            stabilityOptions,
            abortSignal
          )
        : null

      const labelOptions = this.resolveScreenshotElementLabelOptions(options.annotateElements)
      let elementLabels: BrowserScreenshotElementLabel[] = []
      let shouldClearElementLabels = false

      try {
        if (labelOptions) {
          elementLabels = await this.installScreenshotElementLabels(session, labelOptions)
          shouldClearElementLabels = true
          await this.delay(40)
        }

        const metadata = await this.readScreenshotMetadata(session, elementLabels, stability)
        const { image, capture } = await this.captureBrowserScreenshotImage(
          session,
          metadata,
          options
        )
        const imageSize = image.getSize()
        const bytes = image.toPNG()
        const artifactPath = this.resolveScreenshotPath(context.workspaceRoot, options.path)
        const diff = optionalWhenLazy(options.compareWithPrevious, () =>
          this.buildScreenshotDiff(sessionId, image, bytes)
        )
        const modelImage = await this.buildScreenshotModelImage(
          image,
          options.includeModelImage,
          capture
        )
        const persistedModelImage = modelImage
          ? await this.writeScreenshotModelImage(
              context.workspaceRoot,
              artifactPath.relativePath,
              modelImage
            )
          : null

        // 截图落盘而不是只回传 dataUrl，避免大图撑爆 IPC payload。
        await mkdir(dirname(artifactPath.path), { recursive: true })
        await writeFile(artifactPath.path, bytes)

        return {
          url: session.webContents.getURL() || context.url,
          path: artifactPath.path,
          relativePath: artifactPath.relativePath,
          width: imageSize.width,
          height: imageSize.height,
          bytes: bytes.byteLength,
          capturedAt: Date.now(),
          capture,
          metadata,
          diff: toOptional(diff),
          modelImage: toOptional(persistedModelImage),
        }
      } finally {
        if (shouldClearElementLabels) {
          await this.clearScreenshotElementLabels(session)
        }
      }
    })
  }

  /** 执行目标元素动作：点击或填充。 */
  public async performTargetAction(
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserTargetActionOptions,
    abortSignal?: AbortSignal
  ): Promise<BrowserTargetActionResult> {
    return this.actionQueue.run(sessionId, async () => {
      abortSignal?.throwIfAborted()
      const session = await this.getLivePageSessionUnlocked(sessionId, abortSignal)
      const actionResult = (await session.webContents.executeJavaScript(
        this.scripts.buildTargetActionScript(options),
        true
      )) as BrowserTargetActionResult

      if (actionResult.matched) {
        void this.highlightTarget(
          session,
          options.target,
          actionResult.selector ?? options.target.css
        )
      }

      if (actionResult.matched && options.action === 'click') {
        // 点击可能触发导航或 SPA 路由，等它稳定后再回传最终 URL。
        await this.pageWaiter.waitForTargetActionToSettle(session.webContents, abortSignal)
      }

      const finalUrl = session.webContents.getURL() || actionResult.url || context.url
      session.url = finalUrl
      this.sessionManager.syncSessionSiteContext(sessionId, finalUrl)

      return {
        ...actionResult,
        url: finalUrl,
        capturedAt: Date.now(),
      }
    })
  }

  /** 执行浏览器导航动作。 */
  public async navigatePage(
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserPageNavigationOptions,
    abortSignal?: AbortSignal
  ): Promise<BrowserPageNavigationResult> {
    return this.actionQueue.run(sessionId, async () => {
      abortSignal?.throwIfAborted()
      const session = await this.getLivePageSessionUnlocked(sessionId, abortSignal)
      let navigated = false

      if (options.action === 'goto') {
        if (!options.url?.trim()) {
          throw new AppError('VALIDATION', 'goto 导航必须提供 URL。')
        }

        const previousCommittedUrl = this.getLoadedPageUrl(session) ?? session.url
        const previousUrl = previousCommittedUrl ?? this.normalizeUrl(context.url)
        let targetUrl = this.normalizeUrl(options.url)
        if (previousUrl === targetUrl) {
          // 目标 URL 已加载时避免重复 loadURL 打断页面状态。
          return this.buildNavigationResult(session, options.action, false)
        }

        try {
          // 先用隐藏窗口探测，避免失败导航污染当前受控 WebContents。
          targetUrl = await this.probeUrlLoadWithSearchFallback(targetUrl, abortSignal)
          await this.pageWaiter.loadUrl(session.webContents, targetUrl, abortSignal)
        } catch (error) {
          if (!session.webContents.isDestroyed()) {
            session.url = previousCommittedUrl ?? this.getLoadedPageUrl(session) ?? session.url
          }

          throw error
        }
        navigated = true
      } else if (options.action === 'reload') {
        const knownUrl = this.getKnownSessionUrl(session)
        if (!this.getLoadedPageUrl(session) && knownUrl) {
          await this.pageWaiter.loadUrl(session.webContents, knownUrl, abortSignal)
        } else {
          session.webContents.reload()
          await this.pageWaiter.waitForNavigationToSettle(session.webContents, abortSignal)
        }
        navigated = true
      } else if (options.action === 'back') {
        navigated = await this.navigateRenderableHistory(session, -1, abortSignal)
      } else if (options.action === 'forward') {
        navigated = await this.navigateRenderableHistory(session, 1, abortSignal)
      }

      const finalUrl = this.resolveCurrentPageUrl(session, context.url)
      session.url = finalUrl
      this.sessionManager.syncSessionSiteContext(sessionId, finalUrl)

      return this.buildNavigationResult(session, options.action, navigated)
    })
  }

  /** 用隐藏 BrowserWindow 预探测目标 URL 是否可加载。 */
  private async probeUrlLoad(url: string, abortSignal?: AbortSignal): Promise<void> {
    abortSignal?.throwIfAborted()
    const probeWindow = new electron.BrowserWindow({
      width: 960,
      height: 720,
      show: false,
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        javascript: true,
        backgroundThrottling: false,
      },
    })

    try {
      probeWindow.webContents.setAudioMuted(true)
      probeWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
      await this.pageWaiter.loadUrl(probeWindow.webContents, url, abortSignal)
    } finally {
      if (!probeWindow.isDestroyed()) {
        probeWindow.destroy()
      }
    }
  }

  public async scrollPage(
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserPageScrollOptions = {},
    abortSignal?: AbortSignal
  ): Promise<BrowserPageScrollResult> {
    return this.actionQueue.run(sessionId, async () => {
      abortSignal?.throwIfAborted()
      const session = await this.getLivePageSessionUnlocked(sessionId, abortSignal)

      // 滚动脚本返回滚动位置和最大滚动范围。
      return session.webContents.executeJavaScript(
        this.scripts.buildScrollScript(options),
        true
      ) as Promise<BrowserPageScrollResult>
    })
  }

  /** 查询页面元素。 */
  public async queryElements(
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserElementQueryOptions,
    abortSignal?: AbortSignal
  ): Promise<BrowserElementQueryResult> {
    return this.actionQueue.run(sessionId, async () => {
      abortSignal?.throwIfAborted()
      const session = await this.getLivePageSessionUnlocked(sessionId, abortSignal)

      const result = (await session.webContents.executeJavaScript(
        this.scripts.buildElementQueryScript(options),
        true
      )) as BrowserElementQueryResult

      const firstElement = result.elements[0]
      if (firstElement?.target?.css || options.selector) {
        void this.highlightTarget(
          session,
          firstElement?.target ?? {
            css: options.selector,
            role: null,
            text: null,
            name: null,
            attributes: {},
          },
          firstElement?.text ?? options.selector
        )
      }

      return result
    })
  }

  /** 列出当前 session 待处理的 dialog/download/permission 事件。 */
  public async listPendingEvents(
    sessionId: string,
    _context: BrowserSiteContext,
    abortSignal?: AbortSignal
  ): Promise<BrowserPendingEventsResult> {
    return this.actionQueue.runReadOnly(sessionId, async () => {
      abortSignal?.throwIfAborted()
      await this.getLivePageSessionUnlocked(sessionId, abortSignal)

      return {
        pending: this.sessionManager.getPendingEventsBroker().listPendingEvents(sessionId),
        capturedAt: Date.now(),
      }
    })
  }

  /** 处理待处理的 JS 弹窗。 */
  public async handleDialog(
    sessionId: string,
    _context: BrowserSiteContext,
    options: BrowserHandleDialogOptions,
    abortSignal?: AbortSignal
  ): Promise<BrowserHandleDialogResult> {
    return this.actionQueue.run(sessionId, async () => {
      abortSignal?.throwIfAborted()
      await this.getLivePageSessionUnlocked(sessionId, abortSignal)

      return this.sessionManager.getPendingEventsBroker().resolveDialog({
        sessionId,
        eventId: options.eventId,
        accept: options.accept,
        promptText: options.promptText,
      })
    })
  }

  /** 接受或取消待处理下载。 */
  public async handleDownload(
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserHandleDownloadOptions,
    abortSignal?: AbortSignal
  ): Promise<BrowserHandleDownloadResult> {
    return this.actionQueue.run(sessionId, async () => {
      abortSignal?.throwIfAborted()
      await this.getLivePageSessionUnlocked(sessionId, abortSignal)

      const savePath =
        options.action === 'accept' && options.savePath
          ? this.resolveWorkspaceFilePath(context.workspaceRoot, options.savePath).path
          : options.savePath

      return this.sessionManager.getPendingEventsBroker().resolveDownload({
        sessionId,
        eventId: options.eventId,
        action: options.action,
        savePath,
      })
    })
  }

  /** 使用当前浏览器会话抓取远程资源并写入工作区。 */
  public async fetchResource(
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserFetchResourceOptions,
    abortSignal?: AbortSignal
  ): Promise<BrowserFetchResourceResult> {
    return this.actionQueue.run(sessionId, async () => {
      abortSignal?.throwIfAborted()
      const session = await this.getLivePageSessionUnlocked(sessionId, abortSignal)
      const targetUrl = this.normalizeFetchResourceUrl(options.url)
      const artifactPath = this.resolveWorkspaceFilePath(context.workspaceRoot, options.savePath)
      const referer =
        options.referer?.trim() || this.resolveCurrentPageUrl(session, context.url) || context.url

      const fetchOptions: ElectronNetFetchOptions = {
        session: session.webContents.session,
        headers: {
          Referer: referer,
        },
      }
      const response = await electron.net.fetch(targetUrl, fetchOptions)

      const status = response.status
      if (!response.ok) {
        throw new AppError('VALIDATION', `资源下载失败：HTTP ${status}`, undefined, {
          url: targetUrl,
          status,
        })
      }

      const contentLengthHeader = response.headers.get('content-length')
      if (contentLengthHeader) {
        const contentLength = Number(contentLengthHeader)
        if (Number.isFinite(contentLength) && contentLength > DefaultFetchResourceMaxBytes) {
          throw new AppError(
            'VALIDATION',
            `资源过大（${contentLength} 字节），超过 ${DefaultFetchResourceMaxBytes} 字节上限。`,
            undefined,
            { url: targetUrl, bytes: contentLength }
          )
        }
      }

      const bytes = Buffer.from(await response.arrayBuffer())
      if (bytes.byteLength > DefaultFetchResourceMaxBytes) {
        throw new AppError(
          'VALIDATION',
          `资源过大（${bytes.byteLength} 字节），超过 ${DefaultFetchResourceMaxBytes} 字节上限。`,
          undefined,
          { url: targetUrl, bytes: bytes.byteLength }
        )
      }

      await mkdir(dirname(artifactPath.path), { recursive: true })
      await writeFile(artifactPath.path, bytes)

      return {
        url: targetUrl,
        path: artifactPath.path,
        relativePath: artifactPath.relativePath,
        mimeType: response.headers.get('content-type'),
        bytes: bytes.byteLength,
        status,
        capturedAt: Date.now(),
      }
    })
  }

  /** 枚举当前页面可下载的图片/视频/音频 URL。 */
  public async listMediaSources(
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserListMediaSourcesOptions = {},
    abortSignal?: AbortSignal
  ): Promise<BrowserListMediaSourcesResult> {
    return this.actionQueue.runReadOnly(sessionId, async () => {
      abortSignal?.throwIfAborted()
      const session = await this.getLivePageSessionUnlocked(sessionId, abortSignal)
      const limit = this.clampInteger(options.limit, 1, 200, DefaultListMediaSourcesLimit)
      const includeDataUrls = !!options.includeDataUrls
      const includeBlobUrls = !!options.includeBlobUrls

      const result = (await session.webContents.executeJavaScript(
        this.scripts.buildListMediaSourcesScript({
          limit,
          includeDataUrls,
          includeBlobUrls,
        }),
        true
      )) as { items?: unknown; truncated?: boolean }

      return {
        url: this.resolveCurrentPageUrl(session, context.url),
        items: this.normalizeMediaSourceItems(result.items),
        truncated: !!result.truncated,
        capturedAt: Date.now(),
      }
    })
  }

  /** 枚举页面链接、iframe 与媒体数量概览。 */
  public async listPageResources(
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserListPageResourcesOptions = {},
    abortSignal?: AbortSignal
  ): Promise<BrowserListPageResourcesResult> {
    return this.actionQueue.runReadOnly(sessionId, async () => {
      abortSignal?.throwIfAborted()
      const session = await this.getLivePageSessionUnlocked(sessionId, abortSignal)
      const limit = this.clampInteger(options.limit, 1, 500, 120)
      const includeIframes = !isFalse(options.includeIframes)

      const result = (await session.webContents.executeJavaScript(
        this.scripts.buildPageResourcesScript({ limit, includeIframes }),
        true
      )) as {
        links?: unknown
        iframes?: unknown
        mediaCount?: unknown
        truncated?: boolean
      }

      return {
        url: this.resolveCurrentPageUrl(session, context.url),
        links: this.normalizePageResourceLinks(result.links),
        iframes: this.normalizePageResourceIframes(result.iframes),
        mediaCount: this.clampInteger(this.readFiniteNumber(result.mediaCount), 0, 100_000, 0),
        truncated: !!result.truncated,
        capturedAt: Date.now(),
      }
    })
  }

  /** 将当前页面导出为 PDF 并写入工作区。 */
  public async exportPagePdf(
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserExportPagePdfOptions = {},
    abortSignal?: AbortSignal
  ): Promise<BrowserExportPagePdfResult> {
    return this.actionQueue.run(sessionId, async () => {
      abortSignal?.throwIfAborted()
      const session = await this.getLivePageSessionUnlocked(sessionId, abortSignal)
      const pdfBuffer = await session.webContents.printToPDF({
        printBackground: !isFalse(options.printBackground),
      })
      const defaultPath = `artifacts/exports/page-${new Date().toISOString().replace(/[:.]/g, '-')}.pdf`
      const artifactPath = this.resolveWorkspaceFilePath(
        context.workspaceRoot,
        options.savePath ?? defaultPath
      )

      await mkdir(dirname(artifactPath.path), { recursive: true })
      await writeFile(artifactPath.path, pdfBuffer)

      return {
        url: this.resolveCurrentPageUrl(session, context.url),
        path: artifactPath.path,
        relativePath: artifactPath.relativePath,
        bytes: pdfBuffer.byteLength,
        capturedAt: Date.now(),
      }
    })
  }

  /** 允许或拒绝待处理权限请求。 */
  public async handlePermission(
    sessionId: string,
    _context: BrowserSiteContext,
    options: BrowserHandlePermissionOptions,
    abortSignal?: AbortSignal
  ): Promise<BrowserHandlePermissionResult> {
    return this.actionQueue.run(sessionId, async () => {
      abortSignal?.throwIfAborted()
      await this.getLivePageSessionUnlocked(sessionId, abortSignal)

      return this.sessionManager.getPendingEventsBroker().resolvePermission({
        sessionId,
        eventId: options.eventId,
        grant: options.grant,
      })
    })
  }

  /** 向 file input 上传本地文件（CDP DOM.setFileInputFiles）。 */
  public async uploadFile(
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserUploadFileOptions,
    abortSignal?: AbortSignal
  ): Promise<BrowserUploadFileResult> {
    return this.actionQueue.run(sessionId, async () => {
      abortSignal?.throwIfAborted()
      const session = await this.getLivePageSessionUnlocked(sessionId, abortSignal)
      const absolutePath = this.resolveUploadFilePath(context.workspaceRoot, options.filePath)

      const locator = (await session.webContents.executeJavaScript(
        this.scripts.buildResolveFileInputScript(options.target),
        true
      )) as { matched: boolean; selector: Nullable<string> }

      if (!locator.matched || !locator.selector)
        return {
          matched: false,
          selector: toNullable(locator.selector),
          files: [],
          capturedAt: Date.now(),
        }

      const webContents = session.webContents
      const wasAttached = webContents.debugger.isAttached()
      try {
        if (!wasAttached) {
          webContents.debugger.attach('1.3')
        }

        await webContents.debugger.sendCommand('DOM.enable')
        const document = (await webContents.debugger.sendCommand('DOM.getDocument')) as {
          root?: { nodeId?: number }
        }
        const rootNodeId = document.root?.nodeId
        if (!isNumber(rootNodeId)) {
          throw new AppError('VALIDATION', '无法定位页面 DOM 根节点。')
        }

        const query = (await webContents.debugger.sendCommand('DOM.querySelector', {
          nodeId: rootNodeId,
          selector: locator.selector,
        })) as { nodeId?: number }

        if (!isNumber(query.nodeId))
          return {
            matched: false,
            selector: locator.selector,
            files: [],
            capturedAt: Date.now(),
          }

        await webContents.debugger.sendCommand('DOM.setFileInputFiles', {
          nodeId: query.nodeId,
          files: [absolutePath],
        })
      } finally {
        if (!wasAttached && webContents.debugger.isAttached()) {
          try {
            webContents.debugger.detach()
          } catch (error) {
            this.log.debug('分离 debugger 失败', { error: AppError.from(error).message })
          }
        }
      }

      void this.highlightTarget(session, options.target, locator.selector)

      return {
        matched: true,
        selector: locator.selector,
        files: [absolutePath],
        capturedAt: Date.now(),
      }
    })
  }

  private async highlightTarget(
    session: BrowserSession,
    target: BrowserElementTargetHint,
    label?: LooseOptional<string>
  ): Promise<void> {
    if (session.webContents.isDestroyed()) return

    try {
      await session.webContents.executeJavaScript(
        label && target.css
          ? this.scripts.buildTargetHighlightScript({ selector: target.css, label })
          : this.scripts.buildTargetHighlightFromTargetScript(target, toOptional(label)),
        true
      )
    } catch (error) {
      this.log.debug('目标元素高亮失败', { error: AppError.from(error).message })
    }
  }

  private resolveUploadFilePath(workspaceRoot: string, requestedPath: string): string {
    return this.resolveWorkspaceFilePath(workspaceRoot, requestedPath).path
  }

  private resolveWorkspaceFilePath(
    workspaceRoot: string,
    requestedPath: string
  ): {
    path: string
    relativePath: string
  } {
    const trimmed = requestedPath.trim()
    if (!trimmed) {
      throw new AppError('VALIDATION', 'savePath 不能为空。')
    }

    if (isAbsolute(trimmed)) {
      throw new AppError('VALIDATION', '路径必须是当前浏览器工作区内的相对路径。')
    }

    const resolvedRoot = resolve(workspaceRoot)
    const resolvedPath = resolve(resolvedRoot, trimmed)
    const pathFromRoot = getRelativePathInsideRoot(resolvedRoot, resolvedPath)
    if (!pathFromRoot) {
      throw new AppError('PERMISSION', '路径不能离开当前浏览器工作区。')
    }

    return {
      path: resolvedPath,
      relativePath: toPortableRelativePath(pathFromRoot),
    }
  }

  private normalizeFetchResourceUrl(rawUrl: string): string {
    const trimmed = rawUrl.trim()
    if (!trimmed) {
      throw new AppError('VALIDATION', 'url 不能为空。')
    }

    let parsed: URL
    try {
      parsed = new URL(trimmed)
    } catch (error) {
      throw new AppError('VALIDATION', `无效的资源 URL：${rawUrl}`, error)
    }

    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new AppError('VALIDATION', '仅支持 http(s) 资源 URL。', undefined, {
        protocol: parsed.protocol,
      })
    }

    return parsed.toString()
  }

  private normalizeMediaSourceItems(value: unknown): BrowserMediaSourceItem[] {
    if (!isArray(value)) return []

    return value
      .map((item): Nullable<BrowserMediaSourceItem> => {
        if (!isPlainObject(item) || !isString(item.url)) return null

        const kind = item.kind
        const normalizedKind =
          kind === 'image' || kind === 'video' || kind === 'audio' || kind === 'other'
            ? kind
            : 'other'

        return {
          kind: normalizedKind,
          url: item.url,
          fetchable: isTrue(item.fetchable),
          tagName: this.readBoundedString(item.tagName, 32),
          attribute: this.readBoundedString(item.attribute, 32),
          alt: this.readBoundedString(item.alt, 240),
          width: optionalWhen(isFiniteNumber, item.width) ? Math.round(item.width as number) : null,
          height: optionalWhen(isFiniteNumber, item.height)
            ? Math.round(item.height as number)
            : null,
        }
      })
      .filter((entry): entry is BrowserMediaSourceItem => !!entry)
  }

  private normalizePageResourceLinks(value: unknown): BrowserListPageResourcesResult['links'] {
    if (!isArray(value)) return []

    return value
      .map((item): Nullable<BrowserListPageResourcesResult['links'][number]> => {
        if (!isPlainObject(item) || !isString(item.href)) return null
        return {
          text: this.readBoundedString(item.text, 240),
          href: item.href,
        }
      })
      .filter((entry): entry is BrowserListPageResourcesResult['links'][number] => !!entry)
  }

  private normalizePageResourceIframes(value: unknown): BrowserListPageResourcesResult['iframes'] {
    if (!isArray(value)) return []

    return value
      .map((item): Nullable<BrowserListPageResourcesResult['iframes'][number]> => {
        if (!isPlainObject(item)) return null
        return {
          src: this.readBoundedString(item.src, 4096),
          title: this.readBoundedString(item.title, 240),
          sandbox: this.readBoundedString(item.sandbox, 240),
        }
      })
      .filter((entry): entry is BrowserListPageResourcesResult['iframes'][number] => !!entry)
  }

  /** 读取页面诊断记录。 */
  public async getPageDiagnostics(
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserPageDiagnosticsOptions = {},
    abortSignal?: AbortSignal
  ): Promise<BrowserPageDiagnostics> {
    return this.actionQueue.run(sessionId, async () => {
      abortSignal?.throwIfAborted()
      const session = await this.getLivePageSessionUnlocked(sessionId, abortSignal)
      const limit = this.clampInteger(options.limit, 1, this.diagnostics.maxEntries, 100)
      const entries = session.diagnostics.slice(-limit)

      if (options.clear) {
        // clear=true 用于 UI 读取后清空本次诊断窗口。
        session.diagnostics = []
      }

      return {
        url: this.resolveCurrentPageUrl(session, context.url),
        title: session.webContents.getTitle() || null,
        entries,
        capturedAt: Date.now(),
      }
    })
  }

  /** 向当前焦点输入文本。 */
  public async typeText(
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserTypeTextOptions,
    abortSignal?: AbortSignal
  ): Promise<BrowserTypeTextResult> {
    return this.actionQueue.run(sessionId, async () => {
      abortSignal?.throwIfAborted()
      const session = await this.getLivePageSessionUnlocked(sessionId, abortSignal)

      await session.webContents.insertText(options.text)

      return {
        url: this.resolveCurrentPageUrl(session, context.url),
        textLength: options.text.length,
        capturedAt: Date.now(),
      }
    })
  }

  /** 发送键盘事件。 */
  public async pressKey(
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserPressKeyOptions,
    abortSignal?: AbortSignal
  ): Promise<BrowserPressKeyResult> {
    return this.actionQueue.run(sessionId, async () => {
      abortSignal?.throwIfAborted()
      const session = await this.getLivePageSessionUnlocked(sessionId, abortSignal)
      const repeat = this.clampInteger(options.repeat, 1, 50, 1)
      const modifiers = options.modifiers ?? []

      for (let index = 0; index < repeat; index += 1) {
        abortSignal?.throwIfAborted()
        session.webContents.sendInputEvent({
          type: 'keyDown',
          keyCode: options.key,
          modifiers,
        })
        session.webContents.sendInputEvent({
          type: 'keyUp',
          keyCode: options.key,
          modifiers,
        })
      }

      if (options.waitForNavigation) {
        // Enter 等按键可能提交表单，按需等待页面稳定。
        await this.pageWaiter.waitForTargetActionToSettle(session.webContents, abortSignal)
      }

      const finalUrl = this.resolveCurrentPageUrl(session, context.url)
      session.url = finalUrl
      this.sessionManager.syncSessionSiteContext(sessionId, finalUrl)

      return {
        url: finalUrl,
        key: options.key,
        repeat,
        capturedAt: Date.now(),
      }
    })
  }

  /** 发送鼠标点击坐标事件。 */
  public async clickCoordinates(
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserClickCoordinatesOptions,
    abortSignal?: AbortSignal
  ): Promise<BrowserClickCoordinatesResult> {
    return this.actionQueue.run(sessionId, async () => {
      abortSignal?.throwIfAborted()
      const session = await this.getLivePageSessionUnlocked(sessionId, abortSignal)
      const point = await this.clampViewportPoint(session, options.x, options.y)
      const { x, y } = point
      const button = options.button ?? 'left'
      const clickCount = this.clampInteger(options.clickCount, 1, 5, 1)
      const pointerPath = this.buildPointerPath(session, x, y)

      // 页面内虚拟指针完全受控；实际输入直接投递给 WebContents，不受外部遮挡影响。
      await this.animateVirtualPointer(session, pointerPath, false)
      this.focusWebContents(session)
      this.sendElectronMouseClick(session, x, y, button, clickCount)

      await this.updateVirtualPointer(session, x, y, true)
      await this.delay(90)
      await this.updateVirtualPointer(session, x, y, false)

      if (options.waitForNavigation ?? true) {
        await this.pageWaiter.waitForTargetActionToSettle(session.webContents, abortSignal)
      }

      const finalUrl = this.resolveCurrentPageUrl(session, context.url)
      session.url = finalUrl
      this.sessionManager.syncSessionSiteContext(sessionId, finalUrl)

      return {
        url: finalUrl,
        x,
        y,
        button,
        clickCount,
        capturedAt: Date.now(),
      }
    })
  }

  /** 移动鼠标并更新虚拟指针。 */
  public async moveMouse(
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserMoveMouseOptions,
    abortSignal?: AbortSignal
  ): Promise<BrowserMoveMouseResult> {
    return this.actionQueue.run(sessionId, async () => {
      abortSignal?.throwIfAborted()
      const session = await this.getLivePageSessionUnlocked(sessionId, abortSignal)
      const point = await this.clampViewportPoint(session, options.x, options.y)
      const { x, y } = point
      const pointerPath = this.buildPointerPath(session, x, y)

      await this.animateVirtualPointer(session, pointerPath, false)
      this.focusWebContents(session)
      this.sendElectronMouseMove(session, x, y)

      return {
        url: this.resolveCurrentPageUrl(session, context.url),
        x,
        y,
        capturedAt: Date.now(),
      }
    })
  }

  /** 等待 CSS selector 出现或可见。 */
  public async waitForSelector(
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserWaitForSelectorOptions,
    abortSignal?: AbortSignal
  ): Promise<BrowserWaitForSelectorResult> {
    return this.actionQueue.run(sessionId, async () => {
      abortSignal?.throwIfAborted()
      const session = await this.getLivePageSessionUnlocked(sessionId, abortSignal)

      return session.webContents.executeJavaScript(
        this.scripts.buildWaitForSelectorScript(options),
        true
      ) as Promise<BrowserWaitForSelectorResult>
    })
  }

  /** 设置目标视口大小。 */
  public async setViewport(
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserViewportOptions,
    abortSignal?: AbortSignal
  ): Promise<BrowserViewportResult> {
    return this.actionQueue.run(sessionId, async () => {
      abortSignal?.throwIfAborted()
      const session = await this.getLivePageSessionUnlocked(sessionId, abortSignal)
      const width = this.clampInteger(options.width, 320, 3840, DEFAULT_BROWSER_VIEWPORT.width)
      const height = this.clampInteger(options.height, 240, 2160, DEFAULT_BROWSER_VIEWPORT.height)

      // 真实大小由 renderer 容器决定；这里返回规范化后的目标值供调用方记录。
      return {
        url: this.resolveCurrentPageUrl(session, context.url),
        width,
        height,
        capturedAt: Date.now(),
      }
    })
  }

  /** 设置页面缩放比例。 */
  public async setPageZoom(
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserPageZoomOptions,
    abortSignal?: AbortSignal
  ): Promise<BrowserPageZoomResult> {
    return this.actionQueue.run(sessionId, async () => {
      abortSignal?.throwIfAborted()
      const session = await this.getLivePageSessionUnlocked(sessionId, abortSignal)
      const previousZoomFactor = this.clampZoomFactor(session.webContents.getZoomFactor(), 1)
      const zoomFactor = this.resolvePageZoomFactor(options, previousZoomFactor)

      session.webContents.setZoomFactor(zoomFactor)
      await this.showPageZoomHud(session, zoomFactor)

      return {
        url: this.resolveCurrentPageUrl(session, context.url),
        zoomFactor,
        previousZoomFactor,
        capturedAt: Date.now(),
      }
    })
  }

  /** 读取页面 localStorage/sessionStorage/cookie。 */
  public async readPageStorage(
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserPageStorageOptions = {},
    abortSignal?: AbortSignal
  ): Promise<BrowserPageStorageResult> {
    return this.actionQueue.run(sessionId, async () => {
      abortSignal?.throwIfAborted()
      const session = await this.getLivePageSessionUnlocked(sessionId, abortSignal)

      return session.webContents.executeJavaScript(
        this.scripts.buildPageStorageScript(options),
        true
      ) as Promise<BrowserPageStorageResult>
    })
  }

  /** 在页面上下文执行自定义脚本。 */
  public async evaluateScript(
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserEvaluateScriptOptions,
    abortSignal?: AbortSignal
  ): Promise<BrowserEvaluateScriptResult> {
    return this.actionQueue.run(sessionId, async () => {
      abortSignal?.throwIfAborted()
      const session = await this.getLivePageSessionUnlocked(sessionId, abortSignal)

      return session.webContents.executeJavaScript(
        this.scripts.buildEvaluateScript(options),
        true
      ) as Promise<BrowserEvaluateScriptResult>
    })
  }

  private resolveScreenshotElementLabelOptions(
    options: BrowserCaptureScreenshotOptions['annotateElements']
  ): Nullable<BrowserScreenshotElementLabelOptions> {
    if (!options) return null
    if (isObject(options) && isFalse(options.enabled)) return null

    const rawMaxElements = optionalWhenLazy(
      isObject(options),
      () => (options as BrowserScreenshotElementLabelOptions).maxElements
    )
    return {
      enabled: true,
      maxElements: this.clampInteger(rawMaxElements, 1, 120, DefaultScreenshotElementLabelLimit),
    }
  }

  private resolveDomStabilityOptions(
    options: BrowserCaptureScreenshotOptions['waitForDomStable']
  ): Nullable<BrowserDomStabilityOptions> {
    if (!options) return null

    const rawOptions = isObject(options) ? options : {}
    return {
      stableFrames: this.clampInteger(rawOptions.stableFrames, 3, 16, 5),
      sampleIntervalMs: this.clampInteger(rawOptions.sampleIntervalMs, 16, 250, 80),
      maxWaitMs: this.clampInteger(rawOptions.maxWaitMs, 250, 8000, 2500),
    }
  }

  private resolveScreenshotFullPageOptions(
    options: BrowserCaptureScreenshotOptions['fullPage']
  ): Nullable<{ maxWidth: number; maxHeight: number }> {
    if (!options) return null
    if (isObject(options) && isFalse(options.enabled)) return null

    const rawOptions = isObject(options) ? options : {}
    return {
      maxWidth: this.clampInteger(
        rawOptions.maxWidth,
        320,
        32_000,
        DefaultScreenshotFullPageMaxWidth
      ),
      maxHeight: this.clampInteger(
        rawOptions.maxHeight,
        240,
        32_000,
        DefaultScreenshotFullPageMaxHeight
      ),
    }
  }

  private resolveScreenshotModelImageOptions(
    options: BrowserCaptureScreenshotOptions['includeModelImage']
  ): Nullable<Required<BrowserScreenshotModelImageOptions>> {
    if (!options) return null

    const rawOptions = isObject(options) ? options : {}
    return {
      maxWidth: this.clampInteger(
        rawOptions.maxWidth,
        320,
        3840,
        DefaultScreenshotModelImageMaxWidth
      ),
      maxHeight: this.clampInteger(
        rawOptions.maxHeight,
        240,
        2160,
        DefaultScreenshotModelImageMaxHeight
      ),
      quality: this.clampInteger(rawOptions.quality, 1, 100, DefaultScreenshotModelImageQuality),
      highlightViewport: !isFalse(rawOptions.highlightViewport),
    }
  }

  private async captureBrowserScreenshotImage(
    session: BrowserSession,
    metadata: BrowserScreenshotMetadata,
    options: BrowserCaptureScreenshotOptions
  ): Promise<BrowserScreenshotImageCapture> {
    if (options.region) {
      const regionCapture = await this.tryCaptureRegionScreenshot(session, metadata, options.region)
      if (regionCapture) return regionCapture
    }

    const fullPageOptions = this.resolveScreenshotFullPageOptions(options.fullPage)
    if (fullPageOptions) {
      const fullPageCapture = await this.tryCaptureFullPageScreenshot(
        session,
        metadata,
        fullPageOptions
      )
      if (fullPageCapture) return fullPageCapture
    }

    const image = await session.webContents.capturePage()
    const size = image.getSize()
    return {
      image,
      capture: this.buildViewportCaptureRegion(metadata, size.width, size.height),
    }
  }

  private buildViewportCaptureRegion(
    metadata: BrowserScreenshotMetadata,
    imageWidth: number,
    imageHeight: number
  ): BrowserScreenshotCaptureRegion {
    return {
      mode: 'viewport',
      coordinateSpace: 'page-css-px',
      x: metadata.scrollX,
      y: metadata.scrollY,
      width: Math.max(1, metadata.viewportWidth),
      height: Math.max(1, metadata.viewportHeight),
      documentWidth: metadata.documentWidth,
      documentHeight: metadata.documentHeight,
      viewport: {
        x: metadata.scrollX,
        y: metadata.scrollY,
        width: Math.max(1, metadata.viewportWidth),
        height: Math.max(1, metadata.viewportHeight),
      },
      clipped: imageWidth <= 0 || imageHeight <= 0,
    }
  }

  private async tryCaptureFullPageScreenshot(
    session: BrowserSession,
    metadata: BrowserScreenshotMetadata,
    options: { maxWidth: number; maxHeight: number }
  ): Promise<Nullable<BrowserScreenshotImageCapture>> {
    const webContents = session.webContents
    if (webContents.isDestroyed()) return null

    const wasAttached = webContents.debugger.isAttached()
    try {
      if (!wasAttached) {
        webContents.debugger.attach('1.3')
      }

      const metrics = (await webContents.debugger.sendCommand('Page.getLayoutMetrics')) as {
        cssContentSize?: { x?: number; y?: number; width?: number; height?: number }
        contentSize?: { x?: number; y?: number; width?: number; height?: number }
      }
      const content = metrics.cssContentSize ?? metrics.contentSize
      const documentWidth = this.clampInteger(
        this.readFiniteNumber(content?.width),
        1,
        32_000,
        metadata.documentWidth
      )
      const documentHeight = this.clampInteger(
        this.readFiniteNumber(content?.height),
        1,
        32_000,
        metadata.documentHeight
      )
      const captureWidth = Math.min(documentWidth, options.maxWidth)
      const captureHeight = Math.min(documentHeight, options.maxHeight)
      const captured = (await webContents.debugger.sendCommand('Page.captureScreenshot', {
        format: 'png',
        fromSurface: true,
        captureBeyondViewport: true,
        clip: {
          x: 0,
          y: 0,
          width: captureWidth,
          height: captureHeight,
          scale: 1,
        },
      })) as { data?: string }
      if (!isString(captured.data) || !captured.data.trim()) return null

      const image = electron.nativeImage.createFromBuffer(Buffer.from(captured.data, 'base64'))
      if (image.isEmpty()) return null

      return {
        image,
        capture: {
          mode: 'full-page',
          coordinateSpace: 'page-css-px',
          x: 0,
          y: 0,
          width: captureWidth,
          height: captureHeight,
          documentWidth,
          documentHeight,
          viewport: {
            x: metadata.scrollX,
            y: metadata.scrollY,
            width: metadata.viewportWidth,
            height: metadata.viewportHeight,
          },
          clipped: captureWidth < documentWidth || captureHeight < documentHeight,
        },
      }
    } catch (error) {
      this.log.debug('截取完整浏览器页面失败，回退当前可视区域截图', {
        error: AppError.from(error).message,
      })
      return null
    } finally {
      if (!wasAttached && webContents.debugger.isAttached()) {
        try {
          webContents.debugger.detach()
        } catch (error) {
          this.log.debug('断开浏览器截图调试器失败', { error: AppError.from(error).message })
        }
      }
    }
  }

  private async tryCaptureRegionScreenshot(
    session: BrowserSession,
    metadata: BrowserScreenshotMetadata,
    region: BrowserScreenshotRegionOptions
  ): Promise<Nullable<BrowserScreenshotImageCapture>> {
    const rect = await this.resolveScreenshotRegionRect(session, region)
    if (!rect || rect.width <= 0 || rect.height <= 0) return null

    const webContents = session.webContents
    if (webContents.isDestroyed()) return null

    const wasAttached = webContents.debugger.isAttached()
    try {
      if (!wasAttached) {
        webContents.debugger.attach('1.3')
      }

      const captureWidth = Math.min(Math.max(1, Math.round(rect.width)), 32_000)
      const captureHeight = Math.min(Math.max(1, Math.round(rect.height)), 32_000)
      const captured = (await webContents.debugger.sendCommand('Page.captureScreenshot', {
        format: 'png',
        fromSurface: true,
        captureBeyondViewport: true,
        clip: {
          x: Math.max(0, Math.round(rect.x)),
          y: Math.max(0, Math.round(rect.y)),
          width: captureWidth,
          height: captureHeight,
          scale: 1,
        },
      })) as { data?: string }
      if (!isString(captured.data) || !captured.data.trim()) return null

      const image = electron.nativeImage.createFromBuffer(Buffer.from(captured.data, 'base64'))
      if (image.isEmpty()) return null

      return {
        image,
        capture: {
          mode: 'region',
          coordinateSpace: 'page-css-px',
          x: Math.round(rect.x),
          y: Math.round(rect.y),
          width: captureWidth,
          height: captureHeight,
          documentWidth: metadata.documentWidth,
          documentHeight: metadata.documentHeight,
          viewport: {
            x: metadata.scrollX,
            y: metadata.scrollY,
            width: metadata.viewportWidth,
            height: metadata.viewportHeight,
          },
          clipped: captureWidth < rect.width || captureHeight < rect.height,
        },
      }
    } catch (error) {
      this.log.debug('截取浏览器区域截图失败，回退当前可视区域截图', {
        error: AppError.from(error).message,
      })
      return null
    } finally {
      if (!wasAttached && webContents.debugger.isAttached()) {
        try {
          webContents.debugger.detach()
        } catch (error) {
          this.log.debug('断开浏览器截图调试器失败', { error: AppError.from(error).message })
        }
      }
    }
  }

  private async resolveScreenshotRegionRect(
    session: BrowserSession,
    region: BrowserScreenshotRegionOptions
  ): Promise<Nullable<{ x: number; y: number; width: number; height: number }>> {
    if (region.selector?.trim()) {
      const selectorLiteral = JSON.stringify(region.selector.trim())
      const resolved = (await session.webContents.executeJavaScript(
        `(() => {
          const el = document.querySelector(${selectorLiteral});
          if (!el) return null;
          const r = el.getBoundingClientRect();
          return {
            x: Math.round(window.scrollX + r.x),
            y: Math.round(window.scrollY + r.y),
            width: Math.round(r.width),
            height: Math.round(r.height),
          };
        })()`,
        true
      )) as Nullable<{ x?: number; y?: number; width?: number; height?: number }>
      if (
        resolved &&
        Number.isFinite(resolved.x) &&
        Number.isFinite(resolved.y) &&
        Number.isFinite(resolved.width) &&
        Number.isFinite(resolved.height)
      )
        return {
          x: resolved.x!,
          y: resolved.y!,
          width: resolved.width!,
          height: resolved.height!,
        }
      return null
    }

    if (
      Number.isFinite(region.x) &&
      Number.isFinite(region.y) &&
      Number.isFinite(region.width) &&
      Number.isFinite(region.height)
    )
      return {
        x: region.x!,
        y: region.y!,
        width: region.width!,
        height: region.height!,
      }

    return null
  }

  private async buildScreenshotModelImage(
    image: Electron.NativeImage,
    options: BrowserCaptureScreenshotOptions['includeModelImage'],
    capture: BrowserScreenshotCaptureRegion
  ): Promise<Nullable<BrowserScreenshotModelImage>> {
    const modelOptions = this.resolveScreenshotModelImageOptions(options)
    if (!modelOptions) return null

    const sourceSize = image.getSize()
    const sourceWidth = Math.max(1, sourceSize.width)
    const sourceHeight = Math.max(1, sourceSize.height)
    const scale = Math.min(
      1,
      modelOptions.maxWidth / sourceWidth,
      modelOptions.maxHeight / sourceHeight
    )
    const targetWidth = Math.max(1, Math.round(sourceWidth * scale))
    const targetHeight = Math.max(1, Math.round(sourceHeight * scale))
    const resizedImage =
      targetWidth === sourceWidth && targetHeight === sourceHeight
        ? image
        : image.resize({
            width: targetWidth,
            height: targetHeight,
            quality: 'good',
          })
    const coordinateMap = this.buildScreenshotModelCoordinateMap(capture, targetWidth, targetHeight)
    const modelImage =
      modelOptions.highlightViewport && capture.mode === 'full-page'
        ? await this.applyModelScreenshotViewportOverlay(resizedImage, coordinateMap)
        : resizedImage

    try {
      const bytes = modelImage.toJPEG(modelOptions.quality)
      return {
        data: bytes.toString('base64'),
        mediaType: 'image/jpeg',
        width: targetWidth,
        height: targetHeight,
        bytes: bytes.byteLength,
        sourceWidth,
        sourceHeight,
        scale: targetWidth / sourceWidth,
        quality: modelOptions.quality,
        coordinateMap,
      }
    } catch (error) {
      this.log.debug('压缩浏览器截图失败，回退 PNG 模型图', {
        error: AppError.from(error).message,
      })
      const bytes = modelImage.toPNG()
      return {
        data: bytes.toString('base64'),
        mediaType: 'image/png',
        width: targetWidth,
        height: targetHeight,
        bytes: bytes.byteLength,
        sourceWidth,
        sourceHeight,
        scale: targetWidth / sourceWidth,
        quality: 100,
        coordinateMap,
      }
    }
  }

  private async writeScreenshotModelImage(
    workspaceRoot: string,
    originalRelativePath: string,
    modelImage: BrowserScreenshotModelImage
  ): Promise<BrowserScreenshotModelImage> {
    const extension = modelImage.mediaType === 'image/jpeg' ? 'jpg' : 'png'
    const originalName = basename(originalRelativePath.replace(/\\/g, '/'))
    const stem = originalName.replace(/\.[^.]*$/, '') || `screenshot-${Date.now()}`
    const relativePath = `artifacts/screenshots/model/${stem}-model.${extension}`
    const path = resolve(workspaceRoot, relativePath)

    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, Buffer.from(modelImage.data, 'base64'))

    return {
      ...modelImage,
      path,
      relativePath,
    }
  }

  private buildScreenshotModelCoordinateMap(
    capture: BrowserScreenshotCaptureRegion,
    imageWidth: number,
    imageHeight: number
  ): NonNullable<BrowserScreenshotModelImage['coordinateMap']> {
    const pageToImageScaleX = imageWidth / Math.max(1, capture.width)
    const pageToImageScaleY = imageHeight / Math.max(1, capture.height)
    const viewportX = this.clampNumber(
      capture.viewport.x,
      capture.x,
      capture.x + capture.width,
      capture.x
    )
    const viewportY = this.clampNumber(
      capture.viewport.y,
      capture.y,
      capture.y + capture.height,
      capture.y
    )
    const viewport = {
      x: viewportX,
      y: viewportY,
      width: Math.max(1, Math.min(capture.viewport.width, capture.x + capture.width - viewportX)),
      height: Math.max(
        1,
        Math.min(capture.viewport.height, capture.y + capture.height - viewportY)
      ),
    }
    const viewportRectInImage = {
      x: Math.round((viewport.x - capture.x) * pageToImageScaleX),
      y: Math.round((viewport.y - capture.y) * pageToImageScaleY),
      width: Math.max(1, Math.round(viewport.width * pageToImageScaleX)),
      height: Math.max(1, Math.round(viewport.height * pageToImageScaleY)),
    }

    return {
      coordinateSpace: 'page-css-px',
      pageToImageScaleX,
      pageToImageScaleY,
      imageToPageScaleX: Math.max(1, capture.width) / imageWidth,
      imageToPageScaleY: Math.max(1, capture.height) / imageHeight,
      viewportRectInImage,
      visibleViewport: {
        x: capture.viewport.x,
        y: capture.viewport.y,
        width: capture.viewport.width,
        height: capture.viewport.height,
      },
    }
  }

  private async applyModelScreenshotViewportOverlay(
    image: Electron.NativeImage,
    coordinateMap: NonNullable<BrowserScreenshotModelImage['coordinateMap']>
  ): Promise<Electron.NativeImage> {
    const size = image.getSize()
    const width = Math.max(1, size.width)
    const height = Math.max(1, size.height)
    const viewport = coordinateMap.viewportRectInImage
    if (
      viewport.width >= width - 2 &&
      viewport.height >= height - 2 &&
      viewport.x <= 1 &&
      viewport.y <= 1
    )
      return image

    const imageDataUrl = image.toDataURL()
    const viewportStyle = [
      `left:${viewport.x}px`,
      `top:${viewport.y}px`,
      `width:${viewport.width}px`,
      `height:${viewport.height}px`,
    ].join(';')
    const shadeRects = [
      { left: 0, top: 0, width, height: viewport.y },
      { left: 0, top: viewport.y + viewport.height, width, height },
      { left: 0, top: viewport.y, width: viewport.x, height: viewport.height },
      {
        left: viewport.x + viewport.width,
        top: viewport.y,
        width,
        height: viewport.height,
      },
    ].filter((rect) => rect.width > 0 && rect.height > 0)
    const shadeMarkup = shadeRects
      .map(
        (rect, index) =>
          `<div class="shade" data-label="${index === 0 ? '当前屏幕外区域' : ''}" style="left:${rect.left}px;top:${rect.top}px;width:${rect.width}px;height:${rect.height}px"></div>`
      )
      .join('')
    const html = `<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <style>
    html, body { width: ${width}px; height: ${height}px; margin: 0; overflow: hidden; background: #fff; }
    .stage { position: relative; width: ${width}px; height: ${height}px; overflow: hidden; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
    img { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
    .shade { position: absolute; background: rgba(15, 23, 42, 0.16); box-shadow: inset 0 0 0 1px rgba(15, 23, 42, 0.06); }
    .shade::before {
      content: attr(data-label);
      display: block;
      padding: 6px 8px;
      color: rgba(15, 23, 42, 0.76);
      font-size: 13px;
      font-weight: 700;
      line-height: 16px;
    }
    .viewport {
      position: absolute;
      ${viewportStyle};
      box-sizing: border-box;
      border: 3px solid #22c55e;
      box-shadow: 0 0 0 2px rgba(255,255,255,0.9), 0 0 0 9999px rgba(15,23,42,0.04);
    }
    .viewport::before {
      content: "用户当前可视区域";
      position: absolute;
      left: 8px;
      top: 8px;
      max-width: calc(100% - 16px);
      padding: 4px 7px;
      border-radius: 6px;
      background: rgba(34, 197, 94, 0.94);
      color: white;
      font-size: 13px;
      font-weight: 800;
      line-height: 16px;
      white-space: nowrap;
    }
  </style>
</head>
<body><div class="stage"><img src="${imageDataUrl}" />${shadeMarkup}<div class="viewport"></div></div></body>
</html>`

    let windowRef: Nullable<Electron.BrowserWindow> = null
    try {
      windowRef = new electron.BrowserWindow({
        show: false,
        frame: false,
        transparent: true,
        width,
        height,
        webPreferences: {
          backgroundThrottling: false,
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
        },
      })
      await windowRef.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
      await windowRef.webContents.executeJavaScript(
        'new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))',
        true
      )
      const overlaid = await windowRef.webContents.capturePage({
        x: 0,
        y: 0,
        width,
        height,
      })
      return overlaid.isEmpty() ? image : overlaid
    } catch (error) {
      this.log.debug('生成模型截图可视区域标注失败，使用未标注模型图', {
        error: AppError.from(error).message,
      })
      return image
    } finally {
      if (windowRef && !windowRef.isDestroyed()) {
        windowRef.destroy()
      }
    }
  }

  private buildScreenshotDiff(
    sessionId: string,
    image: Electron.NativeImage,
    bytes: Buffer
  ): BrowserScreenshotDiff {
    const fingerprint = createHash('sha256').update(bytes).digest('hex')
    const sample = this.buildScreenshotDiffSample(image)
    const previousFrame = toNullable(this.screenshotDiffFrames.get(sessionId))
    this.screenshotDiffFrames.set(sessionId, { fingerprint, sample })

    const changed = previousFrame?.fingerprint !== fingerprint
    const pixelDiff = previousFrame
      ? this.compareScreenshotDiffSamples(previousFrame.sample, sample)
      : null
    return {
      changed,
      reason: previousFrame ? (changed ? 'changed' : 'unchanged') : 'first-capture',
      fingerprint: fingerprint.slice(0, 16),
      previousFingerprint: toNullable(previousFrame?.fingerprint.slice(0, 16)),
      ...(pixelDiff
        ? {
            changedPixels: pixelDiff.changedPixels,
            totalPixels: pixelDiff.totalPixels,
            changedRatio: pixelDiff.changedRatio,
          }
        : {}),
    }
  }

  private buildScreenshotDiffSample(image: Electron.NativeImage): Buffer {
    return image
      .resize({
        width: 64,
        height: 64,
        quality: 'good',
      })
      .toBitmap()
  }

  private compareScreenshotDiffSamples(
    previousSample: Buffer,
    sample: Buffer
  ): {
    changedPixels: number
    totalPixels: number
    changedRatio: number
  } {
    const totalPixels = Math.floor(Math.min(previousSample.byteLength, sample.byteLength) / 4)
    let changedPixels = 0

    for (let pixelIndex = 0; pixelIndex < totalPixels; pixelIndex += 1) {
      const offset = pixelIndex * 4
      const delta =
        Math.abs((previousSample[offset] ?? 0) - (sample[offset] ?? 0)) +
        Math.abs((previousSample[offset + 1] ?? 0) - (sample[offset + 1] ?? 0)) +
        Math.abs((previousSample[offset + 2] ?? 0) - (sample[offset + 2] ?? 0)) +
        Math.abs((previousSample[offset + 3] ?? 0) - (sample[offset + 3] ?? 0))

      if (delta > 28) {
        changedPixels += 1
      }
    }

    return {
      changedPixels,
      totalPixels,
      changedRatio:
        totalPixels > 0 ? Math.round((changedPixels / totalPixels) * 10_000) / 10_000 : 0,
    }
  }

  private async installScreenshotElementLabels(
    session: BrowserSession,
    options: BrowserScreenshotElementLabelOptions
  ): Promise<BrowserScreenshotElementLabel[]> {
    if (session.webContents.isDestroyed()) return []

    try {
      const labels = await session.webContents.executeJavaScript(
        this.buildScreenshotElementLabelsScript(
          options.maxElements ?? DefaultScreenshotElementLabelLimit
        ),
        true
      )
      return this.normalizeScreenshotElementLabels(labels)
    } catch (error) {
      this.log.debug('绘制浏览器截图元素标号失败', {
        error: AppError.from(error).message,
      })
      return []
    }
  }

  private async clearScreenshotElementLabels(session: BrowserSession): Promise<void> {
    if (session.webContents.isDestroyed()) return

    try {
      await session.webContents.executeJavaScript(
        `(() => {
  const overlay = document.getElementById('__velaros_screenshot_labels__');
  if (overlay) overlay.remove();
  return true;
})()`,
        true
      )
    } catch (error) {
      this.log.debug('清理浏览器截图元素标号失败', {
        error: AppError.from(error).message,
      })
    }
  }

  private async readScreenshotMetadata(
    session: BrowserSession,
    elementLabels: BrowserScreenshotElementLabel[],
    stability: Nullable<BrowserPageStabilityResult>
  ): Promise<BrowserScreenshotMetadata> {
    let pageMetadata: Record<string, unknown> = {}

    if (!session.webContents.isDestroyed()) {
      try {
        const rawPageMetadata = await session.webContents.executeJavaScript(
          this.buildScreenshotMetadataScript(),
          true
        )
        pageMetadata = isPlainObject(rawPageMetadata) ? rawPageMetadata : {}
      } catch (error) {
        this.log.debug('读取浏览器截图元数据失败，使用默认元数据', {
          error: AppError.from(error).message,
        })
      }
    }

    return {
      viewportWidth: this.clampInteger(
        this.readFiniteNumber(pageMetadata.viewportWidth),
        1,
        3840,
        DEFAULT_BROWSER_VIEWPORT.width
      ),
      viewportHeight: this.clampInteger(
        this.readFiniteNumber(pageMetadata.viewportHeight),
        1,
        2160,
        DEFAULT_BROWSER_VIEWPORT.height
      ),
      scrollX: Math.max(0, Math.round(this.readFiniteNumber(pageMetadata.scrollX) ?? 0)),
      scrollY: Math.max(0, Math.round(this.readFiniteNumber(pageMetadata.scrollY) ?? 0)),
      documentWidth: this.clampInteger(
        this.readFiniteNumber(pageMetadata.documentWidth),
        1,
        32_000,
        DEFAULT_BROWSER_VIEWPORT.width
      ),
      documentHeight: this.clampInteger(
        this.readFiniteNumber(pageMetadata.documentHeight),
        1,
        32_000,
        DEFAULT_BROWSER_VIEWPORT.height
      ),
      deviceScaleFactor: this.clampNumber(
        this.readFiniteNumber(pageMetadata.deviceScaleFactor),
        0.1,
        8,
        1
      ),
      zoomFactor: this.clampZoomFactor(session.webContents.getZoomFactor(), 1),
      cursor: this.normalizeScreenshotCursor(pageMetadata.cursor),
      elementLabels,
      stability,
      recentEvents: this.readRecentBrowserEvents(session),
      login: this.normalizeLoginDetection(pageMetadata.login),
    }
  }

  private readRecentBrowserEvents(
    session: BrowserSession
  ): BrowserScreenshotMetadata['recentEvents'] {
    return session.diagnostics
      .filter((entry) => entry.kind !== 'console')
      .slice(-8)
      .map((entry) => ({ ...entry }))
  }

  private normalizeScreenshotElementLabels(value: unknown): BrowserScreenshotElementLabel[] {
    if (!isArray(value)) return []

    return value
      .map((item): Nullable<BrowserScreenshotElementLabel> => {
        if (!isPlainObject(item)) return null

        const index = this.clampInteger(this.readFiniteNumber(item.index), 1, 10_000, 1)
        const x = Math.round(this.readFiniteNumber(item.x) ?? 0)
        const y = Math.round(this.readFiniteNumber(item.y) ?? 0)
        const width = Math.max(1, Math.round(this.readFiniteNumber(item.width) ?? 1))
        const height = Math.max(1, Math.round(this.readFiniteNumber(item.height) ?? 1))

        return {
          index,
          tagName: this.readBoundedString(item.tagName, 32) ?? 'element',
          role: this.readBoundedString(item.role, 80),
          text: this.readBoundedString(item.text, 120),
          selector: this.readBoundedString(item.selector, 240),
          x,
          y,
          width,
          height,
        }
      })
      .filter((label): label is BrowserScreenshotElementLabel => !!label)
  }

  private normalizeScreenshotCursor(value: unknown): BrowserScreenshotMetadata['cursor'] {
    if (!isPlainObject(value)) return null

    const x = this.readFiniteNumber(value.x)
    const y = this.readFiniteNumber(value.y)

    if (!Number.isFinite(x) || !Number.isFinite(y)) return null

    return {
      x: Math.round(x as number),
      y: Math.round(y as number),
      pressed: !!value.pressed,
    }
  }

  private normalizeLoginDetection(value: unknown): BrowserLoginDetection {
    if (!isPlainObject(value)) return this.createEmptyLoginDetection()

    const confidence = this.clampNumber(this.readFiniteNumber(value.confidence), 0, 1, 0)
    const signals = isArray(value.signals) ? value.signals.filter(isString).slice(0, 12) : []

    return {
      requiresLogin: isTrue(value.requiresLogin) && confidence >= 0.62,
      confidence: Math.round(confidence * 100) / 100,
      reason: this.readBoundedString(value.reason, 180) ?? '未检测到明确登录墙。',
      signals,
      passwordInputs: this.clampInteger(this.readFiniteNumber(value.passwordInputs), 0, 50, 0),
      usernameInputs: this.clampInteger(this.readFiniteNumber(value.usernameInputs), 0, 50, 0),
      loginButtons: this.clampInteger(this.readFiniteNumber(value.loginButtons), 0, 50, 0),
      loginLinks: this.clampInteger(this.readFiniteNumber(value.loginLinks), 0, 50, 0),
      forms: this.clampInteger(this.readFiniteNumber(value.forms), 0, 50, 0),
    }
  }

  private createEmptyLoginDetection(): BrowserLoginDetection {
    return {
      requiresLogin: false,
      confidence: 0,
      reason: '未检测到明确登录墙。',
      signals: [],
      passwordInputs: 0,
      usernameInputs: 0,
      loginButtons: 0,
      loginLinks: 0,
      forms: 0,
    }
  }

  private readFiniteNumber(value: unknown): number | undefined {
    return optionalWhen(isFiniteNumber, value)
  }

  private readBoundedString(value: unknown, maxLength: number): Nullable<string> {
    if (!isString(value)) return null

    const normalized = value.replace(/\s+/g, ' ').trim()
    return normalized ? normalized.slice(0, maxLength) : null
  }

  private clampNumber(
    value: number | undefined,
    min: number,
    max: number,
    fallback: number
  ): number {
    if (!Number.isFinite(value)) return fallback

    return Math.min(Math.max(value as number, min), max)
  }

  private buildScreenshotMetadataScript(): string {
    return `(() => {
  const pointer = document.getElementById('__velaros_virtual_pointer__');
  const normalizeText = (value) => String(value || '').replace(/\\s+/g, ' ').trim().slice(0, 500);
  const visible = (element) => {
    if (!(element instanceof Element)) return false;
    const rect = element.getBoundingClientRect();
    if (rect.width < 4 || rect.height < 4) return false;
    const style = window.getComputedStyle(element);
    return style.display !== 'none' && style.visibility !== 'hidden' && Number(style.opacity || 1) > 0.03;
  };
  const loginTextPattern = /\\b(log\\s*in|sign\\s*in|signin|sign-in|continue\\s+with|authenticate|authentication|two[-\\s]?factor|2fa|sso)\\b|登录|登入|登陆|请登录|账号登录|密码|验证码|扫码登录|人机验证/i;
  const usernamePattern = /\\b(email|e-mail|username|user|account|login|phone|mobile)\\b|邮箱|账号|账户|手机号|用户名/i;
  const detectLogin = () => {
    const path = String(location.pathname || '');
    const title = normalizeText(document.title);
    const bodyText = normalizeText((document.body && document.body.innerText) || '');
    const passwordInputs = Array.from(document.querySelectorAll('input[type="password"], input[autocomplete="current-password"], input[autocomplete="new-password"]')).filter(visible);
    const usernameInputs = Array.from(document.querySelectorAll('input:not([type="hidden"])')).filter((element) => {
      const type = String(element.getAttribute('type') || 'text').toLowerCase();
      if (['password', 'submit', 'button', 'checkbox', 'radio'].includes(type)) return false;
      const haystack = [
        element.getAttribute('name'),
        element.getAttribute('id'),
        element.getAttribute('autocomplete'),
        element.getAttribute('placeholder'),
        element.getAttribute('aria-label')
      ].map(normalizeText).join(' ');
      return visible(element) && usernamePattern.test(haystack);
    });
    const actions = Array.from(document.querySelectorAll('button, input[type="submit"], a[href], [role="button"], [role="link"]')).filter(visible);
    const loginButtons = actions.filter((element) => loginTextPattern.test(normalizeText(element.innerText || element.value || element.getAttribute('aria-label') || element.getAttribute('title'))));
    const loginLinks = Array.from(document.querySelectorAll('a[href]')).filter((element) => {
      const text = normalizeText(element.innerText || element.getAttribute('aria-label') || element.getAttribute('title'));
      const href = String(element.getAttribute('href') || '');
      return visible(element) && (loginTextPattern.test(text) || /login|signin|sign-in|auth/i.test(href));
    });
    const forms = Array.from(document.querySelectorAll('form')).filter((form) => {
      const text = normalizeText(form.innerText);
      return visible(form) && (form.querySelector('input[type="password"]') || loginTextPattern.test(text));
    });
    const signals = [];
    if (/\\/((log|sign)[_-]?in|login|signin|auth|oauth|session|account)\\b/i.test(path)) signals.push('url-login-path');
    if (loginTextPattern.test(title)) signals.push('title-login-text');
    if (passwordInputs.length > 0) signals.push('password-input');
    if (usernameInputs.length > 0) signals.push('username-input');
    if (loginButtons.length > 0) signals.push('login-action');
    if (forms.length > 0) signals.push('login-form');
    if (/验证码|扫码|two[-\\s]?factor|2fa|captcha|人机验证/i.test(bodyText)) signals.push('verification-text');
    if (/unauthorized|forbidden|401|403|session expired|会话已过期|未授权|无权限/i.test(bodyText)) signals.push('auth-error-text');

    let confidence = 0;
    if (signals.includes('password-input')) confidence += 0.46;
    if (signals.includes('username-input')) confidence += 0.16;
    if (signals.includes('login-action')) confidence += 0.16;
    if (signals.includes('login-form')) confidence += 0.18;
    if (signals.includes('url-login-path')) confidence += 0.22;
    if (signals.includes('title-login-text')) confidence += 0.16;
    if (signals.includes('verification-text')) confidence += 0.12;
    if (signals.includes('auth-error-text')) confidence += 0.18;
    confidence = Math.min(1, confidence);
    const requiresLogin =
      confidence >= 0.62 &&
      (
        passwordInputs.length > 0 ||
        forms.length > 0 ||
        signals.includes('auth-error-text') ||
        (signals.includes('url-login-path') && (loginButtons.length > 0 || usernameInputs.length > 0))
      );

    return {
      requiresLogin,
      confidence,
      reason: requiresLogin
        ? '页面看起来停在登录、身份验证或会话过期状态，需要用户手动完成。'
        : '未检测到明确登录墙。',
      signals,
      passwordInputs: passwordInputs.length,
      usernameInputs: usernameInputs.length,
      loginButtons: loginButtons.length,
      loginLinks: loginLinks.length,
      forms: forms.length,
    };
  };
  const readPointerNumber = (name) => {
    if (!pointer) return null;
    const value = Number(pointer.dataset[name]);
    return Number.isFinite(value) ? value : null;
  };
  const pointerX = readPointerNumber('x');
  const pointerY = readPointerNumber('y');
  const root = document.documentElement;
  const body = document.body;
  const viewportWidth = Math.max(1, Math.round(window.innerWidth || root.clientWidth || 1));
  const viewportHeight = Math.max(1, Math.round(window.innerHeight || root.clientHeight || 1));
  const documentWidth = Math.max(
    viewportWidth,
    Math.round(root.scrollWidth || 0),
    Math.round(root.offsetWidth || 0),
    Math.round(root.clientWidth || 0),
    body ? Math.round(body.scrollWidth || 0) : 0,
    body ? Math.round(body.offsetWidth || 0) : 0
  );
  const documentHeight = Math.max(
    viewportHeight,
    Math.round(root.scrollHeight || 0),
    Math.round(root.offsetHeight || 0),
    Math.round(root.clientHeight || 0),
    body ? Math.round(body.scrollHeight || 0) : 0,
    body ? Math.round(body.offsetHeight || 0) : 0
  );
  return {
    viewportWidth,
    viewportHeight,
    scrollX: Math.max(0, Math.round(window.scrollX || root.scrollLeft || 0)),
    scrollY: Math.max(0, Math.round(window.scrollY || root.scrollTop || 0)),
    documentWidth,
    documentHeight,
    deviceScaleFactor: Number(window.devicePixelRatio) || 1,
    cursor: pointerX === null || pointerY === null ? null : {
      x: Math.round(pointerX),
      y: Math.round(pointerY),
      pressed: pointer.dataset.pressed === 'true',
    },
    login: detectLogin(),
  };
})()`
  }

  private buildScreenshotElementLabelsScript(maxElements: number): string {
    const payload = JSON.stringify({
      maxElements: this.clampInteger(maxElements, 1, 120, DefaultScreenshotElementLabelLimit),
    })

    return `(() => {
  const payload = ${payload};
  const overlayId = '__velaros_screenshot_labels__';
  const existing = document.getElementById(overlayId);
  if (existing) existing.remove();

  const selector = [
    'a[href]',
    'button',
    'input:not([type="hidden"])',
    'select',
    'textarea',
    '[role="button"]',
    '[role="link"]',
    '[role="checkbox"]',
    '[role="radio"]',
    '[role="tab"]',
    '[role="menuitem"]',
    '[contenteditable="true"]',
    '[tabindex]:not([tabindex="-1"])',
    '[onclick]'
  ].join(',');
  const viewportWidth = Math.max(1, window.innerWidth || document.documentElement.clientWidth || 1);
  const viewportHeight = Math.max(1, window.innerHeight || document.documentElement.clientHeight || 1);
  const candidates = Array.from(document.querySelectorAll(selector));
  const seen = new Set();
  const normalizeText = (value) => String(value || '').replace(/\\s+/g, ' ').trim().slice(0, 120);
  const quoteAttr = (value) => String(value || '').replace(/"/g, '\\\\"');
  const labelFor = (element) =>
    normalizeText(
      element.getAttribute('aria-label') ||
      element.getAttribute('placeholder') ||
      element.getAttribute('title') ||
      element.innerText ||
      element.value ||
      element.textContent
    );
  const selectorFor = (element) => {
    const tagName = element.tagName ? element.tagName.toLowerCase() : 'element';
    const testId = element.getAttribute('data-testid') || element.getAttribute('data-test');
    const name = element.getAttribute('name');
    const id = element.getAttribute('id');
    if (id) return '#' + id;
    if (testId) return tagName + '[data-testid="' + quoteAttr(testId) + '"]';
    if (name) return tagName + '[name="' + quoteAttr(name) + '"]';
    return tagName;
  };
  const isVisible = (element) => {
    const rect = element.getBoundingClientRect();
    if (rect.width < 6 || rect.height < 6) return false;
    if (rect.right <= 0 || rect.bottom <= 0 || rect.left >= viewportWidth || rect.top >= viewportHeight) return false;
    const style = window.getComputedStyle(element);
    return style.display !== 'none' && style.visibility !== 'hidden' && Number(style.opacity || 1) > 0.03;
  };
  const items = [];
  for (const element of candidates) {
    if (!(element instanceof Element) || seen.has(element) || !isVisible(element)) continue;
    seen.add(element);
    const rect = element.getBoundingClientRect();
    const left = Math.max(0, rect.left);
    const top = Math.max(0, rect.top);
    const right = Math.min(viewportWidth, rect.right);
    const bottom = Math.min(viewportHeight, rect.bottom);
    items.push({
      element,
      tagName: element.tagName ? element.tagName.toLowerCase() : 'element',
      role: element.getAttribute('role') || null,
      text: labelFor(element) || null,
      selector: selectorFor(element),
      x: Math.round(left),
      y: Math.round(top),
      width: Math.max(1, Math.round(right - left)),
      height: Math.max(1, Math.round(bottom - top)),
    });
  }

  items.sort((a, b) => a.y - b.y || a.x - b.x);
  const labels = items.slice(0, payload.maxElements).map((item, index) => ({
    index: index + 1,
    tagName: item.tagName,
    role: item.role,
    text: item.text,
    selector: item.selector,
    x: item.x,
    y: item.y,
    width: item.width,
    height: item.height,
  }));

  const overlay = document.createElement('div');
  overlay.id = overlayId;
  overlay.setAttribute('aria-hidden', 'true');
  Object.assign(overlay.style, {
    position: 'fixed',
    inset: '0',
    zIndex: '2147483645',
    pointerEvents: 'none',
    overflow: 'hidden',
    font: '700 11px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
  });

  for (const label of labels) {
    const box = document.createElement('div');
    Object.assign(box.style, {
      position: 'fixed',
      left: label.x + 'px',
      top: label.y + 'px',
      width: label.width + 'px',
      height: label.height + 'px',
      border: '2px solid rgba(10, 132, 255, 0.88)',
      borderRadius: '5px',
      background: 'rgba(10, 132, 255, 0.08)',
      boxShadow: '0 0 0 1px rgba(255, 255, 255, 0.72)',
      boxSizing: 'border-box',
    });
    const badge = document.createElement('div');
    badge.textContent = String(label.index);
    Object.assign(badge.style, {
      position: 'fixed',
      left: Math.min(viewportWidth - 26, Math.max(2, label.x - 1)) + 'px',
      top: Math.max(2, label.y - 12) + 'px',
      minWidth: '18px',
      height: '18px',
      padding: '0 5px',
      borderRadius: '999px',
      display: 'inline-flex',
      alignItems: 'center',
      justifyContent: 'center',
      background: '#0a84ff',
      color: '#ffffff',
      border: '1px solid rgba(255, 255, 255, 0.94)',
      boxShadow: '0 4px 12px rgba(15, 23, 42, 0.22)',
      boxSizing: 'border-box',
    });
    overlay.appendChild(box);
    overlay.appendChild(badge);
  }

  (document.body || document.documentElement).appendChild(overlay);
  return labels;
})()`
  }

  /** 获取可用会话，并刷新 session.url。 */
  private async getLivePageSessionUnlocked(
    sessionId: string,
    abortSignal?: AbortSignal
  ): Promise<BrowserSession> {
    abortSignal?.throwIfAborted()
    const session = await this.sessionManager.waitForSession(sessionId)
    session.url = this.getLoadedPageUrl(session) ?? session.url
    return session
  }

  /** 确保会话已打开到指定 context.url。 */
  private async ensureContextPageUnlocked(
    sessionId: string,
    context: BrowserSiteContext,
    abortSignal?: AbortSignal
  ): Promise<BrowserSession> {
    abortSignal?.throwIfAborted()
    const session = await this.sessionManager.waitForSession(sessionId)
    const url = this.normalizeUrl(context.url)
    const currentUrl = this.getLoadedPageUrl(session)

    if (currentUrl === url) {
      if (this.isWebContentsLoading(session.webContents)) {
        await this.pageWaiter.waitForNavigationToSettle(session.webContents, abortSignal)
      }

      session.url = currentUrl
      return session
    }

    // Page-driven navigations update session.url before React re-presents the same webview.
    // In that case, avoid a second loadURL that can interrupt the site's own redirect chain.
    if (
      currentUrl &&
      this.getKnownSessionUrl(session) === url &&
      this.isWebContentsLoading(session.webContents)
    ) {
      await this.pageWaiter.waitForNavigationToSettle(session.webContents, abortSignal)
      session.url = this.getLoadedPageUrl(session) ?? session.url
      return session
    }

    const loadedUrl = await this.loadUrlWithSearchFallback(session.webContents, url, abortSignal)
    session.url = this.getLoadedPageUrl(session) ?? loadedUrl
    return session
  }

  private async loadUrlWithSearchFallback(
    webContents: electron.WebContents,
    url: string,
    abortSignal?: AbortSignal
  ): Promise<string> {
    try {
      await this.pageWaiter.loadUrl(webContents, url, abortSignal)
      return url
    } catch (error) {
      const fallbackUrl = resolveBrowserSearchFallbackUrl(url)
      if (!fallbackUrl) throw error

      this.log.debug('浏览器搜索加载失败，回退到备用搜索引擎', {
        url,
        fallbackUrl,
        error: AppError.from(error).message,
      })
      await this.pageWaiter.loadUrl(webContents, fallbackUrl, abortSignal)
      return fallbackUrl
    }
  }

  private async probeUrlLoadWithSearchFallback(
    url: string,
    abortSignal?: AbortSignal
  ): Promise<string> {
    try {
      await this.probeUrlLoad(url, abortSignal)
      return url
    } catch (error) {
      const fallbackUrl = resolveBrowserSearchFallbackUrl(url)
      if (!fallbackUrl) throw error

      this.log.debug('浏览器搜索预探测失败，回退到备用搜索引擎', {
        url,
        fallbackUrl,
        error: AppError.from(error).message,
      })
      await this.probeUrlLoad(fallbackUrl, abortSignal)
      return fallbackUrl
    }
  }

  /** 根据会话构建窗口状态。 */
  private buildWindowState(session: BrowserSession): BrowserPageWindowState {
    if (session.webContents.isDestroyed())
      return {
        active: false,
        visible: false,
        url: null,
        title: null,
        canGoBack: false,
        canGoForward: false,
      }

    return {
      active: true,
      visible: session.visible,
      url: this.getLoadedPageUrl(session) ?? session.url,
      title: session.webContents.getTitle() || null,
      canGoBack: this.canNavigateRenderableHistory(session, -1),
      canGoForward: this.canNavigateRenderableHistory(session, 1),
    }
  }

  /** 恢复 Electron navigation history。 */
  private async restoreNavigationHistory(
    webContents: Electron.WebContents,
    navigationHistory?: BrowserNavigationHistoryRestore,
    abortSignal?: AbortSignal
  ): Promise<void> {
    abortSignal?.throwIfAborted()
    if (
      !navigationHistory ||
      navigationHistory.entries.length === 0 ||
      webContents.isDestroyed() ||
      !this.isPlaceholderUrl(webContents.getURL())
    )
      return

    const entries = navigationHistory.entries
      .map((entry): Nullable<Electron.NavigationEntry> => {
        try {
          return {
            url: this.normalizeUrl(entry.url),
            title: entry.title ?? '',
            pageState: entry.pageState || undefined,
          }
        } catch (error) {
          this.log.debug('规范化恢复的浏览器历史条目失败', {
            url: entry.url,
            error: AppError.from(error).message,
          })
          return null
        }
      })
      .filter((entry): entry is Electron.NavigationEntry => !!entry)

    if (entries.length < 2) return

    const index = this.clampInteger(
      navigationHistory.index,
      0,
      entries.length - 1,
      entries.length - 1
    )

    try {
      await webContents.navigationHistory.restore({ entries, index })
    } catch (error) {
      this.log.debug('恢复浏览器导航历史失败，回退到加载页面', {
        error: AppError.from(error).message,
      })
      // History restore is a convenience; normal loading below remains the fallback.
    }
  }

  /** 把输入坐标锁定在当前浏览器 viewport 内。 */
  private async clampViewportPoint(
    session: BrowserSession,
    x: number,
    y: number
  ): Promise<BrowserPointerPoint> {
    const fallback = {
      width: DEFAULT_BROWSER_VIEWPORT.width,
      height: DEFAULT_BROWSER_VIEWPORT.height,
    }
    const viewport = await this.readViewportSize(session, fallback)
    const maxX = Math.max(0, viewport.width - 1)
    const maxY = Math.max(0, viewport.height - 1)

    return {
      x: this.clampInteger(x, 0, maxX, 0),
      y: this.clampInteger(y, 0, maxY, 0),
    }
  }

  /** 读取页面可视 viewport 尺寸，失败时使用默认桌面尺寸。 */
  private async readViewportSize(
    session: BrowserSession,
    fallback: { width: number; height: number }
  ): Promise<{ width: number; height: number }> {
    if (session.webContents.isDestroyed()) return fallback

    try {
      const size = (await session.webContents.executeJavaScript(
        `(() => ({
  width: Math.max(1, Math.round(window.innerWidth || document.documentElement.clientWidth || ${fallback.width})),
  height: Math.max(1, Math.round(window.innerHeight || document.documentElement.clientHeight || ${fallback.height})),
}))()`,
        true
      )) as { width?: number; height?: number }

      return {
        width: this.clampInteger(size.width, 1, 3840, fallback.width),
        height: this.clampInteger(size.height, 1, 2160, fallback.height),
      }
    } catch (error) {
      this.log.debug('读取浏览器 viewport 尺寸失败，使用默认边界锁定鼠标', {
        error: AppError.from(error).message,
      })
      return fallback
    }
  }

  /** 计算新的页面缩放比例。 */
  private resolvePageZoomFactor(
    options: BrowserPageZoomOptions,
    currentZoomFactor: number
  ): number {
    const step = this.clampZoomStep(options.step, 0.1)

    switch (options.action) {
      case 'in':
        return this.clampZoomFactor(currentZoomFactor + step, 1)
      case 'out':
        return this.clampZoomFactor(currentZoomFactor - step, 1)
      case 'reset':
        return 1
      case 'set':
        return this.clampZoomFactor(options.zoomFactor, 1)
      default:
        return currentZoomFactor
    }
  }

  /** 限制页面缩放比例。 */
  private clampZoomFactor(value: number | undefined, fallback: number): number {
    if (!Number.isFinite(value)) return fallback

    const normalized = Math.round((value as number) * 100) / 100
    return Math.min(Math.max(normalized, 0.25), 3)
  }

  /** 限制单次缩放步进。 */
  private clampZoomStep(value: number | undefined, fallback: number): number {
    if (!Number.isFinite(value)) return fallback

    const normalized = Math.round((value as number) * 100) / 100
    return Math.min(Math.max(normalized, 0.05), 0.5)
  }

  /** 页面内短暂显示缩放百分比，模拟浏览器触发缩放后的右上角提示。 */
  private async showPageZoomHud(session: BrowserSession, zoomFactor: number): Promise<void> {
    if (session.webContents.isDestroyed()) return

    try {
      await session.webContents.executeJavaScript(this.buildPageZoomHudScript(zoomFactor), true)
    } catch (error) {
      this.log.debug('显示浏览器缩放提示失败', {
        error: AppError.from(error).message,
      })
    }
  }

  /** 构造页面缩放提示脚本。 */
  private buildPageZoomHudScript(zoomFactor: number): string {
    const percent = Math.round(zoomFactor * 100)

    return `(() => {
  const id = '__velaros_page_zoom_hud__';
  const existing = document.getElementById(id);
  if (existing) existing.remove();
  const hud = document.createElement('div');
  hud.id = id;
  hud.setAttribute('aria-hidden', 'true');
  hud.textContent = '${percent}%';
  Object.assign(hud.style, {
    position: 'fixed',
    top: '14px',
    right: '14px',
    zIndex: '2147483647',
    minWidth: '56px',
    height: '34px',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: '0 12px',
    borderRadius: '8px',
    background: '#ffffff',
    color: '#111111',
    font: '600 13px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
    boxShadow: '0 10px 28px rgba(15, 15, 15, 0.16), inset 0 0 0 1px rgba(15, 15, 15, 0.08)',
    pointerEvents: 'none',
    opacity: '1',
    transition: 'opacity 180ms ease, transform 180ms ease',
  });
  (document.body || document.documentElement).appendChild(hud);
  window.setTimeout(() => {
    hud.style.opacity = '0';
    hud.style.transform = 'translateY(-4px)';
    window.setTimeout(() => hud.remove(), 220);
  }, 2200);
  return true;
})()`
  }

  /** 生成从上一次位置到目标点的缓动路径，用于页面内光标轨迹。 */
  private buildPointerPath(session: BrowserSession, x: number, y: number): BrowserPointerPoint[] {
    const webContentsId = session.webContents.id
    const previous = this.pointerPositions.get(webContentsId)
    this.pointerPositions.set(webContentsId, { x, y })

    if (!previous) return [{ x, y }]

    const distance = Math.hypot(x - previous.x, y - previous.y)
    const steps = this.clampInteger(Math.ceil(distance / 34), 6, 36, 12)
    const path: BrowserPointerPoint[] = []

    for (let index = 0; index <= steps; index += 1) {
      const progress = index / steps
      const eased = 1 - Math.pow(1 - progress, 3)
      path.push({
        x: Math.round(previous.x + (x - previous.x) * eased),
        y: Math.round(previous.y + (y - previous.y) * eased),
      })
    }

    return path
  }

  /** Electron 输入事件：移动鼠标。 */
  private sendElectronMouseMove(session: BrowserSession, x: number, y: number): void {
    session.webContents.sendInputEvent({
      type: 'mouseMove',
      x,
      y,
      button: 'left',
      clickCount: 1,
    })
  }

  /** Electron 输入事件：点击坐标。 */
  private sendElectronMouseClick(
    session: BrowserSession,
    x: number,
    y: number,
    button: BrowserMouseButton,
    clickCount: number
  ): void {
    session.webContents.sendInputEvent({
      type: 'mouseMove',
      x,
      y,
      button,
      clickCount,
    })
    session.webContents.sendInputEvent({
      type: 'mouseDown',
      x,
      y,
      button,
      clickCount,
    })
    session.webContents.sendInputEvent({
      type: 'mouseUp',
      x,
      y,
      button,
      clickCount,
    })
  }

  /** 等待一小段时间，便于用户看到按压反馈。 */
  private delay(ms: number): Promise<void> {
    return TimerScope.sleep(ms, { label: 'ElectronBrowserRuntime.delay' })
  }

  /** 沿路径动画展示页面内 macOS 风格光标和鼠标轨迹。 */
  private async animateVirtualPointer(
    session: BrowserSession,
    path: BrowserPointerPoint[],
    pressed: boolean
  ): Promise<void> {
    if (session.webContents.isDestroyed() || path.length === 0) return

    try {
      await session.webContents.executeJavaScript(
        this.buildVirtualPointerScript(path, pressed),
        true
      )
    } catch (error) {
      this.log.debug('更新浏览器虚拟指针浮层失败', {
        error: AppError.from(error).message,
      })
      // 即使浮层渲染失败，鼠标输入也应继续执行。
    }
  }

  /** 在页面内渲染一个虚拟指针，用于截图可视化鼠标位置。 */
  private async updateVirtualPointer(
    session: BrowserSession,
    x: number,
    y: number,
    pressed: boolean
  ): Promise<void> {
    if (session.webContents.isDestroyed()) return

    try {
      await session.webContents.executeJavaScript(
        this.buildVirtualPointerScript([{ x, y }], pressed),
        true
      )
    } catch (error) {
      this.log.debug('更新浏览器虚拟指针浮层失败', {
        error: AppError.from(error).message,
      })
      // 即使浮层渲染失败，鼠标输入也应继续执行。
    }
  }

  /** 构建虚拟指针脚本。 */
  private buildVirtualPointerScript(path: BrowserPointerPoint[], pressed: boolean): string {
    const payload = JSON.stringify({
      path,
      pressed,
      durationMs: path.length > 1 ? Math.min(420, Math.max(150, path.length * 14)) : 0,
    })

    return `(() => {
  const payload = ${payload};
  const pointerId = '__velaros_virtual_pointer__';
  const pulseId = '__velaros_virtual_pointer_pulse__';
  const trailId = '__velaros_virtual_pointer_trail__';
  const hotspotX = 5;
  const hotspotY = 3;
  const svgNamespace = 'http://www.w3.org/2000/svg';
  const ensureTrail = () => {
    let trail = document.getElementById(trailId);
    if (!trail) {
      trail = document.createElementNS(svgNamespace, 'svg');
      trail.id = trailId;
      trail.setAttribute('aria-hidden', 'true');
      Object.assign(trail.style, {
        position: 'fixed',
        inset: '0',
        width: '100vw',
        height: '100vh',
        overflow: 'visible',
        zIndex: '2147483646',
        pointerEvents: 'none',
      });
      (document.body || document.documentElement).appendChild(trail);
    }
    return trail;
  };
  let pointer = document.getElementById(pointerId);
  if (!pointer) {
    pointer = document.createElement('div');
    pointer.id = pointerId;
    pointer.setAttribute('aria-hidden', 'true');
    pointer.innerHTML = '<svg width="28" height="28" viewBox="0 0 28 28" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M5 3L5.85 22.4L11.3 16.95L15.15 25.35L18.75 23.68L14.9 15.5L23.25 15.38L5 3Z" fill="white" stroke="rgba(0,0,0,0.42)" stroke-width="3.8" stroke-linejoin="round"/><path d="M5 3L5.85 22.4L11.3 16.95L15.15 25.35L18.75 23.68L14.9 15.5L23.25 15.38L5 3Z" fill="#111111" stroke="white" stroke-width="1.35" stroke-linejoin="round"/></svg><span id="' + pulseId + '"></span>';
    Object.assign(pointer.style, {
      position: 'fixed',
      left: '0',
      top: '0',
      width: '28px',
      height: '28px',
      zIndex: '2147483647',
      pointerEvents: 'none',
      opacity: '0.98',
      transformOrigin: hotspotX + 'px ' + hotspotY + 'px',
      transition: 'opacity 110ms ease',
      filter: 'drop-shadow(0 2px 4px rgba(0, 0, 0, 0.3))'
    });
    const pulse = pointer.querySelector('#' + pulseId);
    Object.assign(pulse.style, {
      position: 'absolute',
      left: (hotspotX - 11) + 'px',
      top: (hotspotY - 11) + 'px',
      width: '22px',
      height: '22px',
      borderRadius: '999px',
      border: '1.5px solid rgba(255, 255, 255, 0.86)',
      background: 'rgba(10, 132, 255, 0.28)',
      boxShadow: '0 0 0 1px rgba(10, 132, 255, 0.35)',
      opacity: '0',
      transform: 'scale(0.85)',
      transition: 'opacity 100ms ease, transform 120ms ease'
    });
    (document.body || document.documentElement).appendChild(pointer);
  }
  const points = Array.isArray(payload.path) ? payload.path : [];
  const lastPoint = points[points.length - 1];
  if (!lastPoint) return false;
  if (points.length > 1) {
    const trail = ensureTrail();
    const line = document.createElementNS(svgNamespace, 'polyline');
    line.setAttribute('points', points.map((point) => point.x + ',' + point.y).join(' '));
    line.setAttribute('fill', 'none');
    line.setAttribute('stroke', 'rgba(10, 132, 255, 0.72)');
    line.setAttribute('stroke-width', '2.4');
    line.setAttribute('stroke-linecap', 'round');
    line.setAttribute('stroke-linejoin', 'round');
    Object.assign(line.style, {
      filter: 'drop-shadow(0 1px 2px rgba(15, 23, 42, 0.18))',
      transition: 'opacity 420ms ease 760ms, stroke-dashoffset ' + payload.durationMs + 'ms cubic-bezier(0.16, 1, 0.3, 1)',
    });
    trail.appendChild(line);
    const length = typeof line.getTotalLength === 'function' ? line.getTotalLength() : 0;
    if (length > 0) {
      line.style.strokeDasharray = String(length);
      line.style.strokeDashoffset = String(length);
      requestAnimationFrame(() => {
        line.style.strokeDashoffset = '0';
      });
    }
    window.setTimeout(() => {
      line.style.opacity = '0';
      window.setTimeout(() => line.remove(), 520);
    }, Math.max(240, payload.durationMs));
  }
  const pulse = pointer.querySelector('#' + pulseId);
  const setPointer = (point, isPressed) => {
    pointer.style.transform =
      'translate(' + (point.x - hotspotX) + 'px, ' + (point.y - hotspotY) + 'px) scale(' + (isPressed ? '0.92' : '1') + ')';
    pointer.dataset.x = String(point.x);
    pointer.dataset.y = String(point.y);
    pointer.dataset.pressed = isPressed ? 'true' : 'false';
    if (pulse) {
      pulse.style.opacity = isPressed ? '1' : '0';
      pulse.style.transform = isPressed ? 'scale(1.55)' : 'scale(0.85)';
    }
  };
  if (points.length === 1 || payload.durationMs <= 0) {
    setPointer(lastPoint, payload.pressed);
    return true;
  }

  const ease = (value) => 1 - Math.pow(1 - value, 3);
  const duration = payload.durationMs;
  const startedAt = performance.now();
  return new Promise((resolve) => {
    const frame = () => {
      const rawProgress = Math.min(1, (performance.now() - startedAt) / duration);
      const segmentPosition = rawProgress * (points.length - 1);
      const segmentIndex = Math.min(points.length - 2, Math.floor(segmentPosition));
      const localProgress = ease(segmentPosition - segmentIndex);
      const current = points[segmentIndex];
      const next = points[segmentIndex + 1];
      setPointer({
        x: Math.round(current.x + (next.x - current.x) * localProgress),
        y: Math.round(current.y + (next.y - current.y) * localProgress),
      }, false);
      if (rawProgress < 1) {
        requestAnimationFrame(frame);
        return;
      }
      setPointer(lastPoint, payload.pressed);
      resolve(true);
    };
    frame();
  });
})()`
  }

  /** 构造导航结果。 */
  private buildNavigationResult(
    session: BrowserSession,
    action: BrowserPageNavigationOptions['action'],
    navigated: boolean
  ): BrowserPageNavigationResult {
    return {
      action,
      navigated,
      url: this.getLoadedPageUrl(session) ?? session.url ?? '',
      title: session.webContents.getTitle() || null,
      canGoBack: this.canNavigateRenderableHistory(session, -1),
      canGoForward: this.canNavigateRenderableHistory(session, 1),
      capturedAt: Date.now(),
    }
  }

  /** 获取当前已加载页面 URL，排除 about:blank 等占位页。 */
  private getLoadedPageUrl(session: BrowserSession): Nullable<string> {
    const currentUrl = session.webContents.getURL()
    if (!currentUrl || this.isPlaceholderUrl(currentUrl)) return null

    try {
      return this.normalizeUrl(currentUrl)
    } catch (error) {
      this.log.debug('已加载浏览器 URL 规范化失败，保留原始地址', {
        url: currentUrl,
        error: AppError.from(error).message,
      })
      return currentUrl
    }
  }

  /** 获取会话记录的已知 URL。 */
  private getKnownSessionUrl(session: BrowserSession): Nullable<string> {
    if (!session.url || this.isPlaceholderUrl(session.url)) return null

    try {
      return this.normalizeUrl(session.url)
    } catch (error) {
      this.log.debug('已知浏览器 URL 规范化失败，保留原始地址', {
        url: session.url,
        error: AppError.from(error).message,
      })
      return session.url
    }
  }

  /** 寻找后退/前进时可展示的历史条目，跳过 about:blank 等占位页。 */
  private resolveRenderableHistoryIndex(
    session: BrowserSession,
    direction: -1 | 1
  ): Nullable<number> {
    try {
      if (session.webContents.isDestroyed()) return null

      const history = session.webContents.navigationHistory
      const entries = history.getAllEntries()
      const activeIndex = history.getActiveIndex()

      for (
        let index = activeIndex + direction;
        index >= 0 && index < entries.length;
        index += direction
      ) {
        const entry = entries[index]
        if (entry?.url && !this.isPlaceholderUrl(entry.url)) return index
      }
    } catch (error) {
      this.log.debug('读取浏览器可导航历史失败', {
        error: AppError.from(error).message,
      })
    }

    return null
  }

  private canNavigateRenderableHistory(session: BrowserSession, direction: -1 | 1): boolean {
    return isPresent(this.resolveRenderableHistoryIndex(session, direction))
  }

  private async navigateRenderableHistory(
    session: BrowserSession,
    direction: -1 | 1,
    abortSignal?: AbortSignal
  ): Promise<boolean> {
    const targetIndex = this.resolveRenderableHistoryIndex(session, direction)
    if (!isPresent(targetIndex)) return false

    session.webContents.navigationHistory.goToIndex(targetIndex)
    await this.pageWaiter.waitForNavigationToSettle(session.webContents, abortSignal)

    if (!this.getLoadedPageUrl(session)) {
      const targetEntry = session.webContents.navigationHistory.getEntryAtIndex(targetIndex)
      if (targetEntry?.url && !this.isPlaceholderUrl(targetEntry.url)) {
        await this.pageWaiter.loadUrl(
          session.webContents,
          this.normalizeUrl(targetEntry.url),
          abortSignal
        )
      }
    }

    return true
  }

  /** 安全判断 WebContents 是否正在加载。 */
  private isWebContentsLoading(webContents: Electron.WebContents): boolean {
    try {
      return !webContents.isDestroyed() && webContents.isLoading()
    } catch (error) {
      this.log.debug('检查 WebContents 加载状态失败', {
        error: AppError.from(error).message,
      })
      return false
    }
  }

  /** 解析当前页面 URL，必要时回退到 context.url。 */
  private resolveCurrentPageUrl(session: BrowserSession, fallbackUrl: string): string {
    return this.getLoadedPageUrl(session) ?? session.url ?? fallbackUrl
  }

  /** 判断占位或错误页 URL。 */
  private isPlaceholderUrl(url: LooseOptional<string>): boolean {
    return (
      url === 'about:blank' ||
      url === 'about:srcdoc' ||
      (!!url && url.startsWith('chrome-error://'))
    )
  }

  /** 尽力聚焦 WebContents。 */
  private focusWebContents(session: BrowserSession): void {
    try {
      if (!session.webContents.isDestroyed()) {
        const ownerWindow = session.webContents.hostWebContents
          ? electron.BrowserWindow.fromWebContents(session.webContents.hostWebContents)
          : null
        if (ownerWindow && !ownerWindow.isDestroyed()) {
          ownerWindow.focus()
        }
        session.webContents.focus()
      }
    } catch (error) {
      this.log.debug('聚焦浏览器 WebContents 失败', {
        error: AppError.from(error).message,
      })
      // Embedded webview focus is best-effort.
    }
  }

  /** 规范化整数范围。 */
  private clampInteger(
    value: number | undefined,
    min: number,
    max: number,
    fallback: number
  ): number {
    if (!Number.isFinite(value)) return fallback

    return Math.min(Math.max(Math.round(value as number), min), max)
  }

  /** 解析截图保存路径，并限制在 browser workspace 内。 */
  private resolveScreenshotPath(
    workspaceRoot: string,
    requestedPath?: string
  ): {
    path: string
    relativePath: string
  } {
    const relativePath =
      requestedPath?.trim() ||
      `artifacts/screenshots/browser-${new Date().toISOString().replace(/[:.]/g, '-')}.png`

    if (isAbsolute(relativePath)) {
      throw new AppError('VALIDATION', '截图路径必须是当前浏览器工作区内的相对路径。')
    }

    const resolvedRoot = resolve(workspaceRoot)
    const resolvedPath = resolve(resolvedRoot, relativePath)
    const pathFromRoot = getRelativePathInsideRoot(resolvedRoot, resolvedPath)

    if (!pathFromRoot) {
      // 防止 ../../ 逃出工作区。
      throw new AppError('PERMISSION', '截图路径不能离开当前浏览器工作区。')
    }

    return {
      path: resolvedPath,
      relativePath: toPortableRelativePath(pathFromRoot),
    }
  }

  /** 规范化用户输入 URL；本地地址默认 http，其它无协议地址默认 https。 */
  private normalizeUrl(rawUrl: string): string {
    const value = rawUrl.trim()
    const candidate = getBrowserUrlCandidate(value)

    try {
      return new URL(candidate).toString()
    } catch (error) {
      throw new AppError('VALIDATION', `无效的浏览器 URL：${rawUrl}`, error)
    }
  }
}

export { ElectronBrowserRuntime }
