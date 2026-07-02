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
  BrowserDragOptions,
  BrowserDragResult,
  BrowserElementQueryOptions,
  BrowserElementQueryResult,
  BrowserElementTargetHint,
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
  BrowserNetworkControlOptions,
  BrowserNetworkControlResult,
  BrowserNetworkRequestDetailsOptions,
  BrowserNetworkRequestDetailsResult,
  BrowserNetworkResponseBodyOptions,
  BrowserNetworkResponseBodyResult,
  BrowserOriginStorage,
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
  BrowserPageTargetInfo,
  BrowserPageTargetsResult,
  BrowserPageWaitOptions,
  BrowserPageWaitResult,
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
  BrowserScreenshotElementLegendItem,
  BrowserScreenshotMetadata,
  BrowserScreenshotModelImage,
  BrowserScreenshotModelImageOptions,
  BrowserScreenshotRegionOptions,
  BrowserSiteContext,
  BrowserStorageEntry,
  BrowserSwitchPageTargetOptions,
  BrowserSwitchPageTargetResult,
  BrowserTargetActionEffect,
  BrowserTargetActionEffectSnapshot,
  BrowserTargetActionOptions,
  BrowserTargetActionResult,
  BrowserTargetActionTextDiff,
  BrowserTurnContextSnapshot,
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
import { normalizeBrowserPressKeyOptions } from './BrowserKeyChord'
import {
  type BrowserPageDriver,
  type BrowserPageDriverCookie,
  type BrowserPageDriverFactory,
  type BrowserPageDriverScreenshotOptions,
  type BrowserPageDriverState,
  createElectronWebContentsBrowserPageDriver,
} from './BrowserPageDriver'
import { BrowserPageScriptBuilder } from './BrowserPageScriptBuilder'
import { BrowserPageWaiter } from './BrowserPageWaiter'
import {
  type BrowserExternalPageLauncher,
  type BrowserSession,
  DEFAULT_BROWSER_VIEWPORT,
  type ElectronBrowserRuntimeOptions,
} from './BrowserRuntimeTypes'
import { BrowserSessionActionQueue } from './BrowserSessionActionQueue'
import { BrowserSessionManager } from './BrowserSessionManager'
import {
  CdpExternalBrowserLauncher,
  type CdpExternalBrowserLaunchOptions,
} from './CdpExternalBrowserLauncher'
import { CloakBrowserLauncher } from './CloakBrowserLauncher'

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

interface BrowserTargetActionInternalEffectSnapshot extends BrowserTargetActionEffectSnapshot {
  textSampleLines: string[]
  textSampleTruncated: boolean
}

interface ExternalBrowserPageSession {
  driver: BrowserPageDriver
  visible: boolean
  url: Nullable<string>
  title: Nullable<string>
  disposeHost?: LooseOptional<() => void>
  unsubscribeDownloads?: LooseOptional<() => void>
}

interface BrowserRuntimePageDriverSession {
  driver: BrowserPageDriver
  browserSession?: BrowserSession
  externalSession?: ExternalBrowserPageSession
}

type BrowserTargetActionClickMode = 'dom' | 'coordinate'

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
const BrowserTargetActionEffectSampleLineLimit = 200
const TurnContextRecentErrorWindowMs = 5 * 60 * 1000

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
  /** 当前页面自动化驱动。默认包裹 Electron WebContents，未来可接外部浏览器驱动。 */
  private createPageDriver: BrowserPageDriverFactory
  /** 外部浏览器启动器，负责启动 Chrome/Chromium 并返回 page-level CDP driver。 */
  private externalBrowserLauncher: BrowserExternalPageLauncher
  /** 后台浏览器启动器，默认使用 CloakBrowser/Playwright，不占用前台 WebView。 */
  private backgroundBrowserLauncher: BrowserExternalPageLauncher
  /** 会话和 WebContents 事件管理器。 */
  private readonly sessionManager: BrowserSessionManager
  /** 外部浏览器页面会话；当前通过 CDP driver 接入，不依赖 Electron WebContents。 */
  private readonly externalPageSessions = new Map<string, ExternalBrowserPageSession>()
  /** 用户与模型浏览器操作协调器。 */
  private readonly activityCoordinator = new BrowserActivityCoordinator()
  /** 记录每个 WebContents 的最新页面内指针位置，用于绘制连续轨迹。 */
  private readonly pointerPositions = new Map<number, BrowserPointerPoint>()
  /** 最近一次页面检查或 annotated screenshot 产出的 ref 定位表。 */
  private readonly inspectionTargetRefs = new Map<string, Map<string, BrowserElementTargetHint>>()
  /** 记录上一次截图采样，用于返回轻量 diff 元数据。 */
  private readonly screenshotDiffFrames = new Map<string, BrowserScreenshotDiffFrame>()

  constructor(options: ElectronBrowserRuntimeOptions = {}) {
    this.createPageDriver = options.createPageDriver ?? createElectronWebContentsBrowserPageDriver
    this.externalBrowserLauncher =
      options.externalBrowserLauncher ?? new CdpExternalBrowserLauncher()
    this.backgroundBrowserLauncher =
      options.backgroundBrowserLauncher ?? new CloakBrowserLauncher()
    this.sessionManager = new BrowserSessionManager({
      callbacks: this.withActivityCallbacks(options),
      diagnostics: this.diagnostics,
      pageWaiter: this.pageWaiter,
      normalizeUrl: (rawUrl) => this.normalizeUrl(rawUrl),
    })
  }

  /** 更新运行时回调。 */
  public setOptions(options: ElectronBrowserRuntimeOptions): void {
    if (options.createPageDriver) {
      this.createPageDriver = options.createPageDriver
    }
    if (options.externalBrowserLauncher) {
      this.externalBrowserLauncher = options.externalBrowserLauncher
    }
    if (options.backgroundBrowserLauncher) {
      this.backgroundBrowserLauncher = options.backgroundBrowserLauncher
    }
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
      const externalSession = this.getExternalPageSession(sessionId)
      if (externalSession) {
        const state = await this.refreshExternalPageState(sessionId, externalSession)
        return {
          url: state.url || context.url,
          title: state.title,
          loadState: state.url ? 'loaded' : 'unknown',
          lastNavigationError: null,
        }
      }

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

  /**
   * 每回合浏览器上下文快照：只读取事件驱动的缓存态，同步返回。
   *
   * 与 getPageState 不同，这里不进 actionQueue、不等待在跑动作、不触发 CDP 往返，
   * 专供消息发送路径附加上下文使用；会话不存在或已销毁时返回 null。
   */
  public getTurnContextSnapshot(sessionId: string): Nullable<BrowserTurnContextSnapshot> {
    const pending = this.sessionManager.getPendingEventsBroker().listPendingEvents(sessionId)
    const pendingEvents = {
      dialog: pending.filter((event) => event.kind === 'dialog').length,
      download: pending.filter((event) => event.kind === 'download').length,
      permission: pending.filter((event) => event.kind === 'permission').length,
    }

    const externalSession = this.externalPageSessions.get(sessionId)
    if (externalSession) return {
        url: externalSession.url,
        title: externalSession.title,
        loadState: externalSession.url ? 'loaded' : 'unknown',
        lastNavigationError: null,
        visible: externalSession.visible,
        pendingEvents,
        recentErrorCount: 0,
        capturedAt: Date.now(),
      }

    const session = this.sessionManager.getSession(sessionId)
    if (!session || session.webContents.isDestroyed()) return null

    const url = this.getLoadedPageUrl(session) ?? session.url
    const lastNavigationError = session.lastNavigationError
    return {
      url,
      title: session.webContents.getTitle() || null,
      loadState: lastNavigationError ? 'error' : url ? 'loaded' : 'unknown',
      lastNavigationError: lastNavigationError
        ? {
            url: lastNavigationError.url,
            errorCode: lastNavigationError.errorCode,
            errorDescription: lastNavigationError.errorDescription,
          }
        : null,
      visible: session.visible,
      pendingEvents,
      recentErrorCount: session.diagnostics.filter(
        (entry) =>
          entry.level === 'error' &&
          entry.capturedAt >= Date.now() - TurnContextRecentErrorWindowMs
      ).length,
      capturedAt: Date.now(),
    }
  }

  /** 枚举当前受控页面 target。WebView 暴露单页 synthetic target，外部 CDP 读取真实 target list。 */
  public async listPageTargets(
    sessionId: string,
    context: BrowserSiteContext,
    abortSignal?: AbortSignal
  ): Promise<BrowserPageTargetsResult> {
    return this.actionQueue.runReadOnly(sessionId, async () => {
      abortSignal?.throwIfAborted()
      const externalSession = this.getExternalPageSession(sessionId)
      if (externalSession) {
        const state = await this.refreshExternalPageState(sessionId, externalSession, context.url)
        const driverTargets = externalSession.driver.listPageTargets
          ? await externalSession.driver.listPageTargets()
          : []
        const targets = driverTargets.at(0)
          ? driverTargets
          : [this.buildExternalCurrentPageTarget(externalSession, state)]
        const activeTargetId = toNullable(targets.find((target) => target.active)?.id)

        return {
          driverKind: 'external',
          activeTargetId,
          targets,
          capturedAt: Date.now(),
        }
      }

      const session = await this.getLivePageSessionUnlocked(sessionId, abortSignal)
      const target = this.buildWebviewCurrentPageTarget(session, context.url)

      return {
        driverKind: 'webview',
        activeTargetId: target.id,
        targets: [target],
        capturedAt: Date.now(),
      }
    })
  }

  /** 切换当前受控的外部 CDP page target。 */
  public async switchPageTarget(
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserSwitchPageTargetOptions,
    abortSignal?: AbortSignal
  ): Promise<BrowserSwitchPageTargetResult> {
    return this.actionQueue.run(sessionId, async () => {
      abortSignal?.throwIfAborted()
      const targetId = options.targetId.trim()
      if (!targetId) throw new AppError('VALIDATION', '浏览器 page target id 不能为空。')

      const externalSession = this.getExternalPageSession(sessionId)
      if (!externalSession) {
        throw new AppError('VALIDATION', '当前受控浏览器不是外部 CDP 页面，无法切换 page target。')
      }
      if (!externalSession.driver.switchPageTarget) {
        throw new AppError('VALIDATION', '当前外部浏览器 driver 不支持 page target 切换。')
      }

      const nextDriver = await externalSession.driver.switchPageTarget({ targetId })
      this.attachExternalPageDriver(sessionId, nextDriver, {
        disposeHost: externalSession.disposeHost,
        disposePreviousHost: false,
      })
      const nextSession = this.getExternalPageSession(sessionId)
      if (!nextSession) {
        throw new AppError('EXECUTION_FAILED', '外部浏览器 page target 切换后无法挂接。')
      }

      await nextSession.driver.bringToFront()
      nextSession.visible = true
      const state = await this.refreshExternalPageState(sessionId, nextSession, context.url)
      const targets = nextSession.driver.listPageTargets
        ? await nextSession.driver.listPageTargets()
        : [this.buildExternalCurrentPageTarget(nextSession, state)]
      const activeTarget =
        targets.find((target) => target.active) ??
        targets.find((target) => target.id === targetId) ??
        this.buildExternalCurrentPageTarget(nextSession, state)
      const capturedAt = Date.now()

      return {
        driverKind: 'external',
        activeTargetId: toNullable(activeTarget.id),
        target: activeTarget,
        targets,
        url: state.url || activeTarget.url || context.url,
        title: toNullable(state.title || activeTarget.title),
        capturedAt,
      }
    })
  }

  /** 确保浏览器会话打开到 context.url。 */
  public async openPage(
    sessionId: string,
    context: BrowserSiteContext,
    abortSignal?: AbortSignal
  ): Promise<void> {
    await this.actionQueue.run(sessionId, async () => {
      const externalSession = this.getExternalPageSession(sessionId)
      if (externalSession) {
        await this.ensureExternalContextPageUnlocked(sessionId, externalSession, context)
        return
      }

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
      const externalSession = this.getExternalPageSession(sessionId)
      if (externalSession) {
        await this.ensureExternalContextPageUnlocked(sessionId, externalSession, context)
        await externalSession.driver.bringToFront()
        externalSession.visible = true
        return this.buildExternalWindowState(externalSession)
      }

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

  /** 启动外部 CDP 浏览器窗口并挂接为当前 session 的页面 driver。 */
  public async launchExternalBrowserPage(
    sessionId: string,
    context: BrowserSiteContext,
    options: CdpExternalBrowserLaunchOptions = {},
    abortSignal?: AbortSignal
  ): Promise<BrowserPageWindowState> {
    return this.launchBrowserPageWithLauncher(
      sessionId,
      context,
      options,
      this.externalBrowserLauncher,
      { activate: true, visible: true },
      abortSignal
    )
  }

  public async launchBackgroundBrowserPage(
    sessionId: string,
    context: BrowserSiteContext,
    options: CdpExternalBrowserLaunchOptions = {},
    abortSignal?: AbortSignal
  ): Promise<BrowserPageWindowState> {
    return this.launchBrowserPageWithLauncher(
      sessionId,
      context,
      options,
      this.backgroundBrowserLauncher,
      { activate: false, visible: false },
      abortSignal
    )
  }

  private async launchBrowserPageWithLauncher(
    sessionId: string,
    context: BrowserSiteContext,
    options: CdpExternalBrowserLaunchOptions,
    launcher: BrowserExternalPageLauncher,
    behavior: { activate: boolean; visible: boolean },
    abortSignal?: AbortSignal
  ): Promise<BrowserPageWindowState> {
    return this.actionQueue.run(sessionId, async () => {
      abortSignal?.throwIfAborted()
      const launchUrl = options.url?.trim() || context.url
      const launchSession = await launcher.launch({
        ...options,
        url: launchUrl,
      })
      abortSignal?.throwIfAborted()
      const externalSession = this.attachExternalPageDriver(sessionId, launchSession.driver, {
        disposeHost: launchSession.dispose,
      })
      if (externalSession.driver.isDestroyed()) {
        this.disposeExternalPageSession(externalSession)
        this.externalPageSessions.delete(sessionId)
        throw new AppError('EXECUTION_FAILED', '外部浏览器页面启动后无法挂接。')
      }

      await this.ensureExternalContextPageUnlocked(sessionId, externalSession, {
        ...context,
        url: launchUrl,
      })
      if (behavior.activate) {
        await externalSession.driver.bringToFront()
      }
      externalSession.visible = behavior.visible
      return this.buildExternalWindowState(externalSession)
    })
  }

  /** 接入外部浏览器页面 driver，用于 CDP/远程浏览器路径复用同一页面协议。 */
  public attachExternalPageDriver(
    sessionId: string,
    driver: BrowserPageDriver,
    options: {
      disposeHost?: LooseOptional<() => void>
      disposePreviousHost?: LooseOptional<boolean>
    } = {}
  ): ExternalBrowserPageSession {
    const previous = this.externalPageSessions.get(sessionId)
    if (previous?.driver !== driver) {
      this.disposeExternalPageSession(previous, { disposeHost: options.disposePreviousHost ?? true })
    }
    const disposeHost =
      options.disposeHost ?? (previous?.driver === driver ? previous.disposeHost : null)
    const session: ExternalBrowserPageSession = {
      driver,
      visible: true,
      url: toNullable(driver.getURL()),
      title: toNullable(driver.getTitle()),
      disposeHost,
    }
    session.unsubscribeDownloads = this.registerExternalDownloadEvents(sessionId, session)
    this.externalPageSessions.set(sessionId, session)
    return session
  }

  /** 隐藏会话但不销毁 WebContents。 */
  public async hideSession(sessionId: string): Promise<BrowserPageWindowState> {
    return this.actionQueue.run(sessionId, async () => {
      const externalSession = this.getExternalPageSession(sessionId)
      if (externalSession) {
        externalSession.visible = false
        return this.buildExternalWindowState(externalSession)
      }

      const session = this.sessionManager.getSession(sessionId)

      if (!session || session.webContents.isDestroyed())
        return {
          active: false,
          visible: false,
          driverKind: 'webview',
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
      const externalSession = this.externalPageSessions.get(sessionId)
      if (externalSession) {
        this.disposeExternalPageSession(externalSession)
        this.externalPageSessions.delete(sessionId)
      }

      const session = this.sessionManager.getSession(sessionId)
      if (session) {
        this.pointerPositions.delete(session.webContents.id)
      }
      this.sessionManager.closeSession(sessionId)
    })
    this.actionQueue.clear(sessionId)
    this.activityCoordinator.clearSession(sessionId)
    this.clearInspectionTargetRefs(sessionId)
  }

  /** 释放全部浏览器运行时状态。 */
  public dispose(): void {
    this.actionQueue.clearAll()
    this.pointerPositions.clear()
    this.inspectionTargetRefs.clear()
    this.externalPageSessions.forEach((session) => this.disposeExternalPageSession(session))
    this.externalPageSessions.clear()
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

  private storeInspectionTargetRefs(sessionId: string, inspection: BrowserPageInspection): void {
    const targets: Array<Nullable<BrowserElementTargetHint>> = []
    inspection.links.forEach((entry) => targets.push(entry.target))
    inspection.actions.forEach((entry) => targets.push(entry.target))
    inspection.formFields.forEach((entry) => targets.push(entry.target))
    this.storeBrowserTargetRefs(sessionId, targets)
  }

  private storeScreenshotElementRefs(
    sessionId: string,
    legend: BrowserScreenshotElementLegendItem[]
  ): void {
    this.storeBrowserTargetRefs(
      sessionId,
      legend.map((entry) => entry.target)
    )
  }

  private storeBrowserTargetRefs(
    sessionId: string,
    targets: Array<Nullable<BrowserElementTargetHint>>
  ): void {
    const refs = new Map<string, BrowserElementTargetHint>()
    targets.forEach((target) => {
      const normalizedRef = this.normalizeBrowserTargetRef(target?.ref)
      if (!target || !normalizedRef) return

      refs.set(normalizedRef, {
        ...target,
        ref: normalizedRef,
      })
    })

    if (refs.size > 0) {
      this.inspectionTargetRefs.set(sessionId, refs)
    } else {
      this.clearInspectionTargetRefs(sessionId)
    }
  }

  private hydrateTargetActionRefs(
    sessionId: string,
    options: BrowserTargetActionOptions
  ): BrowserTargetActionOptions {
    const normalizedRef = this.normalizeBrowserTargetRef(options.target.ref)
    if (!normalizedRef) return options

    const storedTarget = this.inspectionTargetRefs.get(sessionId)?.get(normalizedRef)
    if (!storedTarget) return options

    return {
      ...options,
      target: {
        ...storedTarget,
        ...options.target,
        ref: normalizedRef,
        css: options.target.css ?? storedTarget.css,
        role: options.target.role ?? storedTarget.role,
        text: options.target.text ?? storedTarget.text,
        name: options.target.name ?? storedTarget.name,
        attributes: {
          ...storedTarget.attributes,
          ...options.target.attributes,
        },
      },
    }
  }

  private async inspectPageForTargetActionSelfHeal(input: {
    sessionId: string
    driver: BrowserPageDriver
    externalSession?: LooseOptional<ExternalBrowserPageSession>
  }): Promise<BrowserPageInspection> {
    const inspection = await input.driver.executeJavaScript<BrowserPageInspection>(
      this.scripts.buildInspectionScript({
        includeHtml: false,
        maxTextChars: 2_000,
        maxHtmlChars: 1_000,
        maxElements: 120,
      }),
      true
    )
    this.storeInspectionTargetRefs(input.sessionId, inspection)
    if (input.externalSession) {
      this.updateExternalPageStateFromInspection(input.sessionId, input.externalSession, inspection)
    }

    return inspection
  }

  private async selfHealTargetActionAfterNotFound(input: {
    sessionId: string
    driver: BrowserPageDriver
    options: BrowserTargetActionOptions
    result: BrowserTargetActionResult
    clickMode: BrowserTargetActionClickMode
    externalSession?: LooseOptional<ExternalBrowserPageSession>
  }): Promise<BrowserTargetActionResult> {
    if (input.result.matched || input.result.failureReason !== 'not-found') return input.result

    const inspection = await this.inspectPageForTargetActionSelfHeal({
      sessionId: input.sessionId,
      driver: input.driver,
      externalSession: input.externalSession,
    })
    const healedTarget = this.findSelfHealingTarget(input.options, inspection)
    if (!healedTarget) return input.result

    return input.driver.executeJavaScript<BrowserTargetActionResult>(
      this.scripts.buildTargetActionScript({
        ...input.options,
        target: healedTarget,
      }, {
        clickMode: input.clickMode,
      }),
      true
    )
  }

  private findSelfHealingTarget(
    options: BrowserTargetActionOptions,
    inspection: BrowserPageInspection
  ): Nullable<BrowserElementTargetHint> {
    const candidates: Array<{
      target: BrowserElementTargetHint
      priority: number
      index: number
    }> = []
    let index = 0
    const addTarget = (
      target: Nullable<BrowserElementTargetHint>,
      priority: number
    ): void => {
      if (!target) return
      candidates.push({ target, priority, index })
      index += 1
    }

    inspection.formFields.forEach((entry) => addTarget(entry.target, options.action === 'fill' ? 5 : 1))
    inspection.actions.forEach((entry) => addTarget(entry.target, options.action === 'click' ? 5 : 2))
    inspection.links.forEach((entry) => addTarget(entry.target, options.action === 'click' ? 3 : 1))

    const ranked = candidates
      .map((candidate) => ({
        ...candidate,
        score: this.scoreSelfHealingTarget(options.target, candidate.target) + candidate.priority,
      }))
      .filter((candidate) => candidate.score >= 8)
      .sort((left, right) => right.score - left.score || left.index - right.index)

    const best = ranked[0]?.target
    if (!best || this.isSameBrowserTargetSelector(options.target, best)) return null

    return best
  }

  private scoreSelfHealingTarget(
    staleTarget: BrowserElementTargetHint,
    freshTarget: BrowserElementTargetHint
  ): number {
    let score = 0
    const staleRole = this.normalizeTargetMatchText(staleTarget.role)
    const freshRole = this.normalizeTargetMatchText(freshTarget.role)
    const staleText = this.normalizeTargetMatchText(staleTarget.text)
    const freshText = this.normalizeTargetMatchText(freshTarget.text)
    const staleName = this.normalizeTargetMatchText(staleTarget.name)
    const freshName = this.normalizeTargetMatchText(freshTarget.name)

    if (staleRole && freshRole && staleRole === freshRole) score += 3
    if (staleText && freshText) {
      score += staleText === freshText || freshText.includes(staleText) ? 8 : 0
    }
    if (staleName && freshName) {
      score += staleName === freshName || freshName.includes(staleName) ? 6 : 0
    }

    for (const [key, value] of Object.entries(staleTarget.attributes)) {
      const staleValue = this.normalizeTargetMatchText(value)
      const freshValue = this.normalizeTargetMatchText(freshTarget.attributes[key])
      if (staleValue && freshValue && staleValue === freshValue) score += 2
    }

    return score
  }

  private normalizeTargetMatchText(value: LooseOptional<string>): string {
    return String(value ?? '').replace(/\s+/g, ' ').trim().toLowerCase()
  }

  private isSameBrowserTargetSelector(
    staleTarget: BrowserElementTargetHint,
    freshTarget: BrowserElementTargetHint
  ): boolean {
    const staleCss = this.normalizeTargetMatchText(staleTarget.css)
    const freshCss = this.normalizeTargetMatchText(freshTarget.css)
    if (staleCss && freshCss && staleCss !== freshCss) return false

    const staleRef = this.normalizeBrowserTargetRef(staleTarget.ref)
    const freshRef = this.normalizeBrowserTargetRef(freshTarget.ref)
    if (staleRef && freshRef && staleRef !== freshRef) return false

    return !!staleCss && staleCss === freshCss
  }

  private normalizeBrowserTargetRef(ref: LooseOptional<string>): Nullable<string> {
    const trimmed = String(ref ?? '').trim()
    const withoutPrefix = trimmed.startsWith('ref=') ? trimmed.slice(4).trim() : trimmed
    const withoutAt = withoutPrefix.startsWith('@') ? withoutPrefix.slice(1) : withoutPrefix
    if (!/^e\d+$/.test(withoutAt)) return null

    return `@${withoutAt}`
  }

  private clearInspectionTargetRefs(sessionId: string): void {
    this.inspectionTargetRefs.delete(sessionId)
  }

  private getExternalPageSession(sessionId: string): Nullable<ExternalBrowserPageSession> {
    const session = this.externalPageSessions.get(sessionId)
    if (!session) return null
    if (session.driver.isDestroyed()) {
      this.disposeExternalPageSession(session)
      this.externalPageSessions.delete(sessionId)
      return null
    }

    return session
  }

  private disposeExternalPageSession(
    session?: LooseOptional<ExternalBrowserPageSession>,
    options: { disposeHost?: boolean } = {}
  ): void {
    if (!session) return

    session.unsubscribeDownloads?.()
    this.disposeExternalPageDriver(session.driver)
    if (options.disposeHost ?? true) {
      session.disposeHost?.()
    }
  }

  private disposeExternalPageDriver(driver?: LooseOptional<BrowserPageDriver>): void {
    const disposable = driver as LooseOptional<{ dispose?: () => void }>
    disposable?.dispose?.()
  }

  private registerExternalDownloadEvents(
    sessionId: string,
    session: ExternalBrowserPageSession
  ): LooseOptional<() => void> {
    return session.driver.onDownload?.((event) => {
      const current = this.externalPageSessions.get(sessionId)
      if (current?.driver !== session.driver) return

      this.sessionManager.getPendingEventsBroker().handleIncomingDownload({
        sessionId,
        item: event.item,
        url: event.url,
      })
    })
  }

  private getPageDriver(sessionId: string, session: BrowserSession): BrowserPageDriver {
    return this.createPageDriver({
      sessionId,
      webContents: session.webContents,
    })
  }

  private async getLivePageDriverSessionUnlocked(
    sessionId: string,
    abortSignal?: AbortSignal
  ): Promise<BrowserRuntimePageDriverSession> {
    const externalSession = this.getExternalPageSession(sessionId)
    if (externalSession) return { driver: externalSession.driver, externalSession }

    const browserSession = await this.getLivePageSessionUnlocked(sessionId, abortSignal)
    return {
      driver: this.getPageDriver(sessionId, browserSession),
      browserSession,
    }
  }

  private async refreshPageDriverSessionState(
    sessionId: string,
    pageSession: BrowserRuntimePageDriverSession,
    fallbackUrl: string
  ): Promise<BrowserPageDriverState> {
    if (pageSession.externalSession)
      return this.refreshExternalPageState(sessionId, pageSession.externalSession, fallbackUrl)

    if (pageSession.browserSession)
      return {
        url: this.resolveCurrentPageUrl(pageSession.browserSession, fallbackUrl),
        title: pageSession.driver.getTitle(),
      }

    return pageSession.driver.refreshPageState()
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
      const externalSession = this.getExternalPageSession(sessionId)
      if (externalSession) {
        const inspection = await externalSession.driver.executeJavaScript<BrowserPageInspection>(
          this.scripts.buildInspectionScript({
            includeHtml: !!options.includeHtml,
            maxTextChars: options.maxTextChars ?? 20_000,
            maxHtmlChars: options.maxHtmlChars ?? 30_000,
            maxElements: options.maxElements ?? 80,
            ignoreSelectors: options.ignoreSelectors,
          }),
          true
        )
        this.storeInspectionTargetRefs(sessionId, inspection)
        this.updateExternalPageStateFromInspection(sessionId, externalSession, inspection)
        return inspection
      }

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
      const driver = this.getPageDriver(sessionId, session)
      const inspection = await driver.executeJavaScript<BrowserPageInspection>(
        this.scripts.buildInspectionScript({
          includeHtml: !!options.includeHtml,
          maxTextChars,
          maxHtmlChars,
          maxElements,
          ignoreSelectors: options.ignoreSelectors,
        }),
        true
      )
      this.storeInspectionTargetRefs(sessionId, inspection)
      return inspection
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
      const externalSession = this.getExternalPageSession(sessionId)
      if (externalSession) return this.captureExternalScreenshot(sessionId, context, externalSession, options)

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
        if (labelOptions) {
          this.storeScreenshotElementRefs(sessionId, metadata.elementLegend)
        }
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
      const externalSession = this.getExternalPageSession(sessionId)
      if (externalSession) {
        const hydratedOptions = this.hydrateTargetActionRefs(sessionId, options)
        const clickMode = this.resolveTargetActionClickMode(externalSession.driver, hydratedOptions)
        const beforeEffectSnapshot = await this.captureTargetActionEffectSnapshot(
          externalSession.driver
        )
        const initialActionResult =
          await externalSession.driver.executeJavaScript<BrowserTargetActionResult>(
            this.scripts.buildTargetActionScript(hydratedOptions, { clickMode }),
            true
          )
        const healedActionResult = await this.selfHealTargetActionAfterNotFound({
          sessionId,
          driver: externalSession.driver,
          options: hydratedOptions,
          result: initialActionResult,
          clickMode,
          externalSession,
        })
        const actionResult = await this.dispatchCoordinateTargetActionIfNeeded({
          driver: externalSession.driver,
          options: hydratedOptions,
          result: healedActionResult,
        })
        const state = await this.refreshExternalPageState(
          sessionId,
          externalSession,
          actionResult.url || context.url
        )
        const afterEffectSnapshot = actionResult.matched
          ? await this.captureTargetActionEffectSnapshot(externalSession.driver)
          : null
        const effect = this.buildTargetActionEffect(
          beforeEffectSnapshot,
          afterEffectSnapshot
        )
        if (actionResult.matched && options.action === 'click') {
          this.clearInspectionTargetRefs(sessionId)
        }

        return {
          ...actionResult,
          url: state.url || actionResult.url || context.url,
          effect: toOptional(effect),
          capturedAt: Date.now(),
        }
      }

      const session = await this.getLivePageSessionUnlocked(sessionId, abortSignal)
      const hydratedOptions = this.hydrateTargetActionRefs(sessionId, options)
      const driver = this.getPageDriver(sessionId, session)
      const clickMode = this.resolveTargetActionClickMode(driver, hydratedOptions)
      const beforeEffectSnapshot = await this.captureTargetActionEffectSnapshot(driver)
      const initialActionResult = await driver.executeJavaScript<BrowserTargetActionResult>(
        this.scripts.buildTargetActionScript(hydratedOptions, { clickMode }),
        true
      )
      const healedActionResult = await this.selfHealTargetActionAfterNotFound({
        sessionId,
        driver,
        options: hydratedOptions,
        result: initialActionResult,
        clickMode,
      })
      const actionResult = await this.dispatchCoordinateTargetActionIfNeeded({
        driver,
        options: hydratedOptions,
        result: healedActionResult,
      })

      if (actionResult.matched) {
        void this.highlightTarget(
          session,
          hydratedOptions.target,
          actionResult.selector ?? hydratedOptions.target.css
        )
      }

      if (actionResult.matched && options.action === 'click') {
        // 点击可能触发导航或 SPA 路由，等它稳定后再回传最终 URL。
        await this.pageWaiter.waitForTargetActionToSettle(session.webContents, abortSignal)
        this.clearInspectionTargetRefs(sessionId)
      }

      const afterEffectSnapshot = actionResult.matched
        ? await this.captureTargetActionEffectSnapshot(driver)
        : null
      const effect = this.buildTargetActionEffect(beforeEffectSnapshot, afterEffectSnapshot)
      const finalUrl = driver.getURL() || actionResult.url || context.url
      session.url = finalUrl
      this.sessionManager.syncSessionSiteContext(sessionId, finalUrl)

      return {
        ...actionResult,
        url: finalUrl,
        effect: toOptional(effect),
        capturedAt: Date.now(),
      }
    })
  }

  private async captureTargetActionEffectSnapshot(
    driver: BrowserPageDriver
  ): Promise<Nullable<BrowserTargetActionInternalEffectSnapshot>> {
    try {
      const value = await driver.executeJavaScript<unknown>(
        this.scripts.buildActionEffectSnapshotScript()
      )

      return this.normalizeTargetActionEffectSnapshot(value)
    } catch (error) {
      this.log.debug('读取浏览器动作效果指纹失败', {
        error: AppError.from(error).message,
      })
      return null
    }
  }

  private normalizeTargetActionEffectSnapshot(
    value: unknown
  ): Nullable<BrowserTargetActionInternalEffectSnapshot> {
    if (!isPlainObject(value)) return null
    if (!isString(value.url)) return null
    if (!isString(value.title)) return null
    if (!isString(value.textHash)) return null
    if (!isNumber(value.textLength)) return null
    const textSampleLines = isArray(value.textSampleLines)
      ? value.textSampleLines.filter(isString).slice(0, BrowserTargetActionEffectSampleLineLimit)
      : []

    return {
      url: value.url,
      title: value.title,
      textHash: value.textHash,
      textLength: Math.max(0, Math.round(value.textLength)),
      textSampleLines,
      textSampleTruncated: isBoolean(value.textSampleTruncated) ? value.textSampleTruncated : false,
    }
  }

  private buildTargetActionEffect(
    before: Nullable<BrowserTargetActionInternalEffectSnapshot>,
    after: Nullable<BrowserTargetActionInternalEffectSnapshot>
  ): Nullable<BrowserTargetActionEffect> {
    if (!before || !after) return null

    const textDiff = this.diffTargetActionTextSamples(before, after)

    return {
      observed: true,
      urlChanged: before.url !== after.url,
      titleChanged: before.title !== after.title,
      textChanged: before.textHash !== after.textHash || before.textLength !== after.textLength,
      textDiff,
      before: this.toPublicTargetActionEffectSnapshot(before),
      after: this.toPublicTargetActionEffectSnapshot(after),
    }
  }

  private toPublicTargetActionEffectSnapshot(
    snapshot: BrowserTargetActionInternalEffectSnapshot
  ): BrowserTargetActionEffectSnapshot {
    return {
      url: snapshot.url,
      title: snapshot.title,
      textHash: snapshot.textHash,
      textLength: snapshot.textLength,
    }
  }

  private diffTargetActionTextSamples(
    before: BrowserTargetActionInternalEffectSnapshot,
    after: BrowserTargetActionInternalEffectSnapshot
  ): BrowserTargetActionTextDiff {
    const unchanged = this.countLongestCommonSubsequence(
      before.textSampleLines,
      after.textSampleLines
    )
    const additions = Math.max(0, after.textSampleLines.length - unchanged)
    const removals = Math.max(0, before.textSampleLines.length - unchanged)

    return {
      changed: additions > 0 || removals > 0,
      additions,
      removals,
      unchanged,
      truncated: before.textSampleTruncated || after.textSampleTruncated,
    }
  }

  private countLongestCommonSubsequence(before: string[], after: string[]): number {
    if (before.isEmpty || after.isEmpty) return 0

    let previous = Array.from({ length: after.length + 1 }, () => 0)
    for (const beforeLine of before) {
      const current = Array.from({ length: after.length + 1 }, () => 0)
      after.forEach((afterLine, afterIndex) => {
        current[afterIndex + 1] = beforeLine === afterLine
          ? previous[afterIndex] + 1
          : Math.max(previous[afterIndex + 1], current[afterIndex])
      })
      previous = current
    }

    return previous[after.length] ?? 0
  }

  private resolveTargetActionClickMode(
    driver: BrowserPageDriver,
    options: BrowserTargetActionOptions
  ): BrowserTargetActionClickMode {
    if (options.action !== 'click') return 'dom'
    if (!driver.clickCoordinates) return 'dom'

    return 'coordinate'
  }

  private async dispatchCoordinateTargetActionIfNeeded(input: {
    driver: BrowserPageDriver
    options: BrowserTargetActionOptions
    result: BrowserTargetActionResult
  }): Promise<BrowserTargetActionResult> {
    if (input.options.action === 'hover') return this.dispatchCoordinateTargetHoverIfNeeded(input)
    if (input.options.action !== 'click') return input.result
    if (!input.result.matched || input.result.clickMethod !== 'coordinate') return input.result

    const clickPoint = this.readTargetActionClickPoint(input.result.clickPoint)
    if (!clickPoint || !input.driver.clickCoordinates) return {
        ...input.result,
        matched: false,
        failureReason: 'not-interactable',
      }

    try {
      await input.driver.clickCoordinates({
        x: clickPoint.x,
        y: clickPoint.y,
        button: 'left',
        clickCount: 1,
        waitForNavigation: false,
      })

      return input.result
    } catch (error) {
      this.log.debug('坐标目标点击失败，回退 DOM click', {
        error: AppError.from(error).message,
      })

      return input.driver.executeJavaScript<BrowserTargetActionResult>(
        this.scripts.buildTargetActionScript(input.options, { clickMode: 'dom' }),
        true
      )
    }
  }

  private async dispatchCoordinateTargetHoverIfNeeded(input: {
    driver: BrowserPageDriver
    result: BrowserTargetActionResult
  }): Promise<BrowserTargetActionResult> {
    if (!input.result.matched || input.result.clickMethod !== 'coordinate') return input.result

    const hoverPoint = this.readTargetActionClickPoint(input.result.clickPoint)
    if (!hoverPoint || !input.driver.moveMouse) return {
        ...input.result,
        matched: false,
        failureReason: 'not-interactable',
      }

    await input.driver.moveMouse({
      x: hoverPoint.x,
      y: hoverPoint.y,
    })

    return input.result
  }

  private readTargetActionClickPoint(
    value: BrowserTargetActionResult['clickPoint']
  ): Nullable<{ x: number; y: number }> {
    return this.readBrowserPointerPoint(value)
  }

  private readBrowserPointerPoint(
    value: Nullable<{ x: number; y: number }> | undefined
  ): Nullable<{ x: number; y: number }> {
    if (!value) return null
    if (!Number.isFinite(value.x) || !Number.isFinite(value.y)) return null

    return {
      x: Math.round(value.x),
      y: Math.round(value.y),
    }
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
      const externalSession = this.getExternalPageSession(sessionId)
      if (externalSession) return this.navigateExternalPage(sessionId, externalSession, context, options)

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
      if (navigated) {
        this.clearInspectionTargetRefs(sessionId)
      }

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
      const externalSession = this.getExternalPageSession(sessionId)
      if (externalSession) {
        const result = await externalSession.driver.executeJavaScript<BrowserPageScrollResult>(
          this.scripts.buildScrollScript(options),
          true
        )
        this.syncExternalPageStateFromScriptResult(sessionId, externalSession, result, context.url)
        return result
      }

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
      const externalSession = this.getExternalPageSession(sessionId)
      if (externalSession) {
        const result = await externalSession.driver.executeJavaScript<BrowserElementQueryResult>(
          this.scripts.buildElementQueryScript(options),
          true
        )
        this.syncExternalPageStateFromScriptResult(sessionId, externalSession, result, context.url)
        return result
      }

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
      const externalSession = this.getExternalPageSession(sessionId)
      if (!externalSession) {
        await this.getLivePageSessionUnlocked(sessionId, abortSignal)
      }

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
      const externalSession = this.getExternalPageSession(sessionId)
      if (!externalSession) {
        await this.getLivePageSessionUnlocked(sessionId, abortSignal)
      }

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
      const externalSession = this.getExternalPageSession(sessionId)
      if (!externalSession) {
        await this.getLivePageSessionUnlocked(sessionId, abortSignal)
      }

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
      const externalSession = this.getExternalPageSession(sessionId)
      const targetUrl = this.normalizeFetchResourceUrl(options.url)
      const artifactPath = this.resolveWorkspaceFilePath(context.workspaceRoot, options.savePath)
      if (externalSession) {
        if (!externalSession.driver.fetchResource) {
          throw new AppError('VALIDATION', '当前外部浏览器 driver 不支持资源抓取。')
        }
        const referer =
          options.referer?.trim() || this.resolveExternalPageUrl(externalSession, context.url)
        const response = await externalSession.driver.fetchResource({
          url: targetUrl,
          referer,
        })
        const status = response.status
        if (!response.ok) {
          throw new AppError('VALIDATION', `资源下载失败：HTTP ${status}`, undefined, {
            url: targetUrl,
            status,
          })
        }
        if (
          isFiniteNumber(response.contentLength) &&
          response.contentLength > DefaultFetchResourceMaxBytes
        ) {
          throw new AppError(
            'VALIDATION',
            `资源过大（${response.contentLength} 字节），超过 ${DefaultFetchResourceMaxBytes} 字节上限。`,
            undefined,
            { url: targetUrl, bytes: response.contentLength }
          )
        }
        if (response.bytes.byteLength > DefaultFetchResourceMaxBytes) {
          throw new AppError(
            'VALIDATION',
            `资源过大（${response.bytes.byteLength} 字节），超过 ${DefaultFetchResourceMaxBytes} 字节上限。`,
            undefined,
            { url: targetUrl, bytes: response.bytes.byteLength }
          )
        }

        await mkdir(dirname(artifactPath.path), { recursive: true })
        await writeFile(artifactPath.path, response.bytes)

        return {
          url: targetUrl,
          path: artifactPath.path,
          relativePath: artifactPath.relativePath,
          mimeType: response.mimeType,
          bytes: response.bytes.byteLength,
          status,
          capturedAt: Date.now(),
        }
      }

      const session = await this.getLivePageSessionUnlocked(sessionId, abortSignal)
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
      const externalSession = this.getExternalPageSession(sessionId)
      const limit = this.clampInteger(options.limit, 1, 200, DefaultListMediaSourcesLimit)
      const includeDataUrls = !!options.includeDataUrls
      const includeBlobUrls = !!options.includeBlobUrls
      if (externalSession) {
        const result = await externalSession.driver.executeJavaScript<{
          items?: unknown
          truncated?: boolean
        }>(
          this.scripts.buildListMediaSourcesScript({
            limit,
            includeDataUrls,
            includeBlobUrls,
          }),
          true
        )
        this.syncExternalPageStateFromScriptResult(sessionId, externalSession, result, context.url)

        return {
          url: this.resolveExternalPageUrl(externalSession, context.url),
          items: this.normalizeMediaSourceItems(result.items),
          truncated: !!result.truncated,
          capturedAt: Date.now(),
        }
      }

      const session = await this.getLivePageSessionUnlocked(sessionId, abortSignal)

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
      const externalSession = this.getExternalPageSession(sessionId)
      const limit = this.clampInteger(options.limit, 1, 500, 120)
      const includeIframes = !isFalse(options.includeIframes)
      if (externalSession) {
        const result = await externalSession.driver.executeJavaScript<{
          links?: unknown
          iframes?: unknown
          resourceOrigins?: unknown
          mediaCount?: unknown
          truncated?: boolean
        }>(this.scripts.buildPageResourcesScript({ limit, includeIframes }), true)
        this.syncExternalPageStateFromScriptResult(sessionId, externalSession, result, context.url)

        return {
          url: this.resolveExternalPageUrl(externalSession, context.url),
          links: this.normalizePageResourceLinks(result.links),
          iframes: this.normalizePageResourceIframes(result.iframes),
          resourceOrigins: this.normalizePageResourceOrigins(result.resourceOrigins, context.url),
          mediaCount: this.clampInteger(this.readFiniteNumber(result.mediaCount), 0, 100_000, 0),
          truncated: !!result.truncated,
          capturedAt: Date.now(),
        }
      }

      const session = await this.getLivePageSessionUnlocked(sessionId, abortSignal)

      const result = (await session.webContents.executeJavaScript(
        this.scripts.buildPageResourcesScript({ limit, includeIframes }),
        true
      )) as {
        links?: unknown
        iframes?: unknown
        resourceOrigins?: unknown
        mediaCount?: unknown
        truncated?: boolean
      }

      return {
        url: this.resolveCurrentPageUrl(session, context.url),
        links: this.normalizePageResourceLinks(result.links),
        iframes: this.normalizePageResourceIframes(result.iframes),
        resourceOrigins: this.normalizePageResourceOrigins(result.resourceOrigins, context.url),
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
      const externalSession = this.getExternalPageSession(sessionId)
      if (externalSession) {
        if (!externalSession.driver.printToPdf) {
          throw new AppError('VALIDATION', '当前外部浏览器 driver 不支持 PDF 导出。')
        }
        const pdfBuffer = await externalSession.driver.printToPdf({
          printBackground: !isFalse(options.printBackground),
        })
        const defaultPath = `artifacts/exports/page-${new Date().toISOString().replace(/[:.]/g, '-')}.pdf`
        const artifactPath = this.resolveWorkspaceFilePath(
          context.workspaceRoot,
          options.savePath ?? defaultPath
        )
        const state = await this.refreshExternalPageState(sessionId, externalSession, context.url)

        await mkdir(dirname(artifactPath.path), { recursive: true })
        await writeFile(artifactPath.path, pdfBuffer)

        return {
          url: state.url || context.url,
          path: artifactPath.path,
          relativePath: artifactPath.relativePath,
          bytes: pdfBuffer.byteLength,
          capturedAt: Date.now(),
        }
      }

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
      const externalSession = this.getExternalPageSession(sessionId)
      if (!externalSession) {
        await this.getLivePageSessionUnlocked(sessionId, abortSignal)
      }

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
      const externalSession = this.getExternalPageSession(sessionId)
      const absolutePath = this.resolveUploadFilePath(context.workspaceRoot, options.filePath)
      if (externalSession) {
        if (!externalSession.driver.setFileInputFiles) {
          throw new AppError('VALIDATION', '当前外部浏览器 driver 不支持文件上传。')
        }
        const locator = await externalSession.driver.executeJavaScript<{
          matched: boolean
          selector: Nullable<string>
        }>(this.scripts.buildResolveFileInputScript(options.target), true)
        this.syncExternalPageStateFromScriptResult(sessionId, externalSession, locator, context.url)

        if (!locator.matched || !locator.selector)
          return {
            matched: false,
            selector: toNullable(locator.selector),
            files: [],
            capturedAt: Date.now(),
          }

        const matched = await externalSession.driver.setFileInputFiles({
          selector: locator.selector,
          files: [absolutePath],
        })
        if (!matched)
          return {
            matched: false,
            selector: locator.selector,
            files: [],
            capturedAt: Date.now(),
          }

        return {
          matched: true,
          selector: locator.selector,
          files: [absolutePath],
          capturedAt: Date.now(),
        }
      }

      const session = await this.getLivePageSessionUnlocked(sessionId, abortSignal)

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

  private normalizePageResourceOrigins(
    value: unknown,
    fallbackUrl: string
  ): BrowserListPageResourcesResult['resourceOrigins'] {
    const pageOrigin = this.resolveOrigin(fallbackUrl)
    if (!isPlainObject(value)) return {
        pageOrigin,
        sameOrigin: [],
        crossOrigin: [],
        totalUniqueOrigins: 0,
      }

    const sameOrigin = this.normalizeOriginList(value.sameOrigin)
    const crossOrigin = this.normalizeOriginList(value.crossOrigin)
    const uniqueOrigins = new Set([...sameOrigin, ...crossOrigin])

    return {
      pageOrigin: this.normalizeOriginValue(value.pageOrigin) ?? pageOrigin,
      sameOrigin,
      crossOrigin,
      totalUniqueOrigins: Math.max(
        uniqueOrigins.size,
        Math.round(this.readFiniteNumber(value.totalUniqueOrigins) ?? uniqueOrigins.size)
      ),
    }
  }

  private normalizeOriginList(value: unknown): string[] {
    if (!isArray(value)) return []

    return [...new Set(value.map((origin) => this.normalizeOriginValue(origin)).filter(isString))]
      .sort()
  }

  private normalizeOriginValue(value: unknown): Nullable<string> {
    if (!isString(value) || !URL.canParse(value)) return null

    return new URL(value).origin
  }

  private resolveOrigin(url: string): string {
    return URL.canParse(url) ? new URL(url).origin : ''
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
      const externalSession = this.getExternalPageSession(sessionId)
      if (externalSession) {
        const limit = this.clampInteger(options.limit, 1, this.diagnostics.maxEntries, 100)
        const entries = externalSession.driver.readDiagnostics?.({
          limit,
          clear: options.clear,
        }) ?? []
        const state = await this.refreshExternalPageState(sessionId, externalSession, context.url)
        return {
          url: state.url || context.url,
          title: state.title || null,
          entries,
          summary: this.summarizePageDiagnostics(entries),
          capturedAt: Date.now(),
        }
      }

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
        summary: this.summarizePageDiagnostics(entries),
        capturedAt: Date.now(),
      }
    })
  }

  private summarizePageDiagnostics(
    entries: BrowserPageDiagnostics['entries']
  ): BrowserPageDiagnostics['summary'] {
    const byLevel: Record<string, number> = {}
    const byKind: Record<string, number> = {}
    const byOrigin: Record<string, number> = {}
    const byStatus: Record<string, number> = {}
    const byResourceType: Record<string, number> = {}

    for (const entry of entries) {
      this.incrementCount(byLevel, entry.level)
      this.incrementCount(byKind, entry.kind)

      const origin = entry.url ? this.resolveOrigin(entry.url) : ''
      if (origin) this.incrementCount(byOrigin, origin)

      const status = this.readDiagnosticNetworkStatus(entry)
      if (isNotNull(status)) this.incrementCount(byStatus, String(status))

      const resourceType = this.readDiagnosticResourceType(entry)
      if (resourceType) this.incrementCount(byResourceType, resourceType)
    }

    return {
      total: entries.length,
      byLevel: this.sortCountRecord(byLevel),
      byKind: this.sortCountRecord(byKind),
      byOrigin: this.sortCountRecord(byOrigin),
      byStatus: this.sortCountRecord(byStatus),
      byResourceType: this.sortCountRecord(byResourceType),
    }
  }

  private incrementCount(record: Record<string, number>, key: string): void {
    record[key] = (record[key] ?? 0) + 1
  }

  private sortCountRecord(record: Record<string, number>): Record<string, number> {
    return Object.fromEntries(
      Object.entries(record).sort(([left], [right]) => left.localeCompare(right))
    )
  }

  private readDiagnosticNetworkStatus(
    entry: BrowserPageDiagnostics['entries'][number]
  ): Nullable<number> {
    if (entry.kind !== 'network') return null

    const detailStatus = isPlainObject(entry.details) ? entry.details.status : null
    const status = isFiniteNumber(detailStatus) ? detailStatus : entry.code
    if (!isFiniteNumber(status) || status <= 0) return null

    return Math.round(status)
  }

  private readDiagnosticResourceType(
    entry: BrowserPageDiagnostics['entries'][number]
  ): Nullable<string> {
    if (entry.kind !== 'network') return null
    if (!isPlainObject(entry.details)) return null

    const resourceType = entry.details.resourceType
    if (!isString(resourceType)) return null

    return resourceType.trim() || null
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
      const externalSession = this.getExternalPageSession(sessionId)
      if (externalSession) {
        if (!externalSession.driver.typeText) {
          throw new AppError('VALIDATION', '当前外部浏览器 driver 不支持文本输入。')
        }
        await externalSession.driver.typeText(options)
        const state = await this.refreshExternalPageState(sessionId, externalSession, context.url)
        return {
          url: state.url || context.url,
          textLength: options.text.length,
          capturedAt: Date.now(),
        }
      }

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
      const normalized = normalizeBrowserPressKeyOptions(options)
      const externalSession = this.getExternalPageSession(sessionId)
      if (externalSession) {
        if (!externalSession.driver.pressKey) {
          throw new AppError('VALIDATION', '当前外部浏览器 driver 不支持键盘输入。')
        }
        const repeat = this.clampInteger(normalized.repeat, 1, 50, 1)
        await externalSession.driver.pressKey({
          ...normalized,
          repeat,
        })
        const state = await this.refreshExternalPageState(sessionId, externalSession, context.url)
        return {
          url: state.url || context.url,
          key: options.key,
          repeat,
          capturedAt: Date.now(),
        }
      }

      const session = await this.getLivePageSessionUnlocked(sessionId, abortSignal)
      const repeat = this.clampInteger(normalized.repeat, 1, 50, 1)
      const modifiers = normalized.modifiers ?? []

      for (let index = 0; index < repeat; index += 1) {
        abortSignal?.throwIfAborted()
        session.webContents.sendInputEvent({
          type: 'keyDown',
          keyCode: normalized.key,
          modifiers,
        })
        session.webContents.sendInputEvent({
          type: 'keyUp',
          keyCode: normalized.key,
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
      const externalSession = this.getExternalPageSession(sessionId)
      if (externalSession) {
        if (!externalSession.driver.clickCoordinates) {
          throw new AppError('VALIDATION', '当前外部浏览器 driver 不支持坐标点击。')
        }
        const point = this.clampExternalViewportPoint(options.x, options.y)
        const button = options.button ?? 'left'
        const clickCount = this.clampInteger(options.clickCount, 1, 5, 1)
        await externalSession.driver.clickCoordinates({
          ...options,
          x: point.x,
          y: point.y,
          button,
          clickCount,
        })
        const state = await this.refreshExternalPageState(sessionId, externalSession, context.url)
        return {
          url: state.url || context.url,
          x: point.x,
          y: point.y,
          button,
          clickCount,
          capturedAt: Date.now(),
        }
      }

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

  /** 按两个目标元素中心点执行拖拽。 */
  public async dragTargets(
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserDragOptions,
    abortSignal?: AbortSignal
  ): Promise<BrowserDragResult> {
    return this.actionQueue.run(sessionId, async () => {
      abortSignal?.throwIfAborted()
      const steps = this.clampInteger(options.steps, 1, 60, 10)
      const externalSession = this.getExternalPageSession(sessionId)
      if (externalSession) return this.dragTargetsWithDriver({
          sessionId,
          context,
          driver: externalSession.driver,
          options,
          steps,
          externalSession,
        })

      const session = await this.getLivePageSessionUnlocked(sessionId, abortSignal)
      const driver = this.getPageDriver(sessionId, session)

      return this.dragTargetsWithDriver({
        sessionId,
        context,
        driver,
        options,
        steps,
        session,
        abortSignal,
      })
    })
  }

  private async dragTargetsWithDriver(input: {
    sessionId: string
    context: BrowserSiteContext
    driver: BrowserPageDriver
    options: BrowserDragOptions
    steps: number
    session?: BrowserSession
    externalSession?: ExternalBrowserPageSession
    abortSignal?: AbortSignal
  }): Promise<BrowserDragResult> {
    if (!input.driver.dragCoordinates) {
      throw new AppError('VALIDATION', '当前浏览器 driver 不支持拖拽。')
    }

    const resolved = await input.driver.executeJavaScript<BrowserDragResult>(
      this.scripts.buildDragTargetScript(input.options),
      true
    )
    if (!resolved.matched) return {
        ...resolved,
        steps: input.steps,
        capturedAt: Date.now(),
      }

    const sourcePoint = this.readBrowserPointerPoint(resolved.source.point)
    const targetPoint = this.readBrowserPointerPoint(resolved.target.point)
    if (!sourcePoint || !targetPoint) return {
        ...resolved,
        matched: false,
        startX: toNullable(sourcePoint?.x),
        startY: toNullable(sourcePoint?.y),
        endX: toNullable(targetPoint?.x),
        endY: toNullable(targetPoint?.y),
        steps: input.steps,
        failureReason: 'not-interactable',
        capturedAt: Date.now(),
      }

    const source = input.session
      ? await this.clampViewportPoint(input.session, sourcePoint.x, sourcePoint.y)
      : this.clampExternalViewportPoint(sourcePoint.x, sourcePoint.y)
    const target = input.session
      ? await this.clampViewportPoint(input.session, targetPoint.x, targetPoint.y)
      : this.clampExternalViewportPoint(targetPoint.x, targetPoint.y)

    await input.driver.dragCoordinates({
      startX: source.x,
      startY: source.y,
      endX: target.x,
      endY: target.y,
      steps: input.steps,
    })

    if (input.session && input.options.waitForNavigation) {
      await this.pageWaiter.waitForTargetActionToSettle(input.session.webContents, input.abortSignal)
    }

    const state = input.externalSession
      ? await this.refreshExternalPageState(
        input.sessionId,
        input.externalSession,
        resolved.url || input.context.url
      )
      : null
    const finalUrl = state?.url || input.driver.getURL() || resolved.url || input.context.url
    if (input.session) {
      input.session.url = finalUrl
      this.sessionManager.syncSessionSiteContext(input.sessionId, finalUrl)
    }

    return {
      ...resolved,
      url: finalUrl,
      startX: source.x,
      startY: source.y,
      endX: target.x,
      endY: target.y,
      steps: input.steps,
      failureReason: null,
      capturedAt: Date.now(),
    }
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
      const externalSession = this.getExternalPageSession(sessionId)
      if (externalSession) {
        if (!externalSession.driver.moveMouse) {
          throw new AppError('VALIDATION', '当前外部浏览器 driver 不支持鼠标移动。')
        }
        const point = this.clampExternalViewportPoint(options.x, options.y)
        await externalSession.driver.moveMouse(point)
        const state = await this.refreshExternalPageState(sessionId, externalSession, context.url)
        return {
          url: state.url || context.url,
          x: point.x,
          y: point.y,
          capturedAt: Date.now(),
        }
      }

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
      const externalSession = this.getExternalPageSession(sessionId)
      if (externalSession) {
        const result = await externalSession.driver.executeJavaScript<BrowserWaitForSelectorResult>(
          this.scripts.buildWaitForSelectorScript(options),
          true
        )
        this.syncExternalPageStateFromScriptResult(sessionId, externalSession, result, context.url)
        return result
      }

      const session = await this.getLivePageSessionUnlocked(sessionId, abortSignal)

      return session.webContents.executeJavaScript(
        this.scripts.buildWaitForSelectorScript(options),
        true
      ) as Promise<BrowserWaitForSelectorResult>
    })
  }

  /** 等待页面 readyState 或短暂停顿，供异步渲染和轻量加载稳定。 */
  public async waitForPage(
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserPageWaitOptions,
    abortSignal?: AbortSignal
  ): Promise<BrowserPageWaitResult> {
    return this.actionQueue.run(sessionId, async () => {
      abortSignal?.throwIfAborted()
      const externalSession = this.getExternalPageSession(sessionId)
      if (externalSession) {
        if (options.loadState === 'networkidle') {
          if (!externalSession.driver.waitForNetworkIdle) {
            throw new AppError('VALIDATION', '当前外部浏览器 driver 不支持 networkidle 等待。')
          }
          await externalSession.driver.waitForNetworkIdle({
            idleMs: 500,
            timeoutMs: options.timeoutMs ?? 5000,
          })
        }
        const result = await externalSession.driver.executeJavaScript<BrowserPageWaitResult>(
          this.scripts.buildPageWaitScript(options),
          true
        )
        this.syncExternalPageStateFromScriptResult(sessionId, externalSession, result, context.url)
        return result
      }

      const session = await this.getLivePageSessionUnlocked(sessionId, abortSignal)
      if (options.loadState === 'networkidle') {
        await this.pageWaiter.waitForNetworkIdle(
          session.webContents,
          500,
          options.timeoutMs ?? 5000
        )
      }

      return session.webContents.executeJavaScript(
        this.scripts.buildPageWaitScript(options),
        true
      ) as Promise<BrowserPageWaitResult>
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
      const width = this.clampInteger(options.width, 320, 3840, DEFAULT_BROWSER_VIEWPORT.width)
      const height = this.clampInteger(options.height, 240, 2160, DEFAULT_BROWSER_VIEWPORT.height)
      const pageSession = await this.getLivePageDriverSessionUnlocked(sessionId, abortSignal)
      if (!pageSession.driver.setViewport) {
        throw new AppError('VALIDATION', '当前浏览器 driver 不支持 viewport 调整。')
      }

      await pageSession.driver.setViewport({ width, height })
      const state = await this.refreshPageDriverSessionState(sessionId, pageSession, context.url)

      return {
        url: state.url || context.url,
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
      const pageSession = await this.getLivePageDriverSessionUnlocked(sessionId, abortSignal)
      if (!pageSession.driver.setPageZoomFactor) {
        throw new AppError('VALIDATION', '当前浏览器 driver 不支持页面缩放。')
      }

      const previousZoomFactor = this.clampZoomFactor(pageSession.driver.getPageZoomFactor?.(), 1)
      const zoomFactor = this.resolvePageZoomFactor(options, previousZoomFactor)
      await pageSession.driver.setPageZoomFactor(zoomFactor)
      if (pageSession.browserSession) {
        await this.showPageZoomHud(pageSession.browserSession, zoomFactor)
      }
      const state = await this.refreshPageDriverSessionState(sessionId, pageSession, context.url)

      return {
        url: state.url || context.url,
        zoomFactor,
        previousZoomFactor,
        capturedAt: Date.now(),
      }
    })
  }

  /** 配置外部 CDP 浏览器页面网络状态。 */
  public async configureNetwork(
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserNetworkControlOptions,
    abortSignal?: AbortSignal
  ): Promise<BrowserNetworkControlResult> {
    return this.actionQueue.run(sessionId, async () => {
      abortSignal?.throwIfAborted()
      const externalSession = this.getExternalPageSession(sessionId)
      if (!externalSession) {
        throw new AppError('VALIDATION', '网络控制仅支持外部 CDP 浏览器。')
      }
      if (!externalSession.driver.configureNetwork) {
        throw new AppError('VALIDATION', '当前外部浏览器 driver 不支持网络控制。')
      }

      const networkState = await externalSession.driver.configureNetwork(options)
      const state = await this.refreshExternalPageState(sessionId, externalSession, context.url)
      return {
        url: state.url || context.url,
        offline: networkState.offline,
        extraHTTPHeaders: networkState.extraHTTPHeaders,
        blockedURLPatterns: networkState.blockedURLPatterns,
        blockedResourceTypes: networkState.blockedResourceTypes,
        mockResponses: networkState.mockResponses,
        capturedAt: Date.now(),
      }
    })
  }

  /** 读取当前外部 CDP 浏览器页面已捕获请求的响应体。 */
  public async readNetworkResponseBody(
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserNetworkResponseBodyOptions,
    abortSignal?: AbortSignal
  ): Promise<BrowserNetworkResponseBodyResult> {
    return this.actionQueue.run(sessionId, async () => {
      abortSignal?.throwIfAborted()
      const externalSession = this.getExternalPageSession(sessionId)
      if (!externalSession) {
        throw new AppError('VALIDATION', '网络响应体读取仅支持外部 CDP 浏览器。')
      }
      if (!externalSession.driver.readNetworkResponseBody) {
        throw new AppError('VALIDATION', '当前外部浏览器 driver 不支持网络响应体读取。')
      }

      const body = await externalSession.driver.readNetworkResponseBody(options)
      const state = await this.refreshExternalPageState(sessionId, externalSession, context.url)
      return {
        url: state.url || context.url,
        requestId: body.requestId,
        body: body.body,
        base64Encoded: body.base64Encoded,
        bodyLength: body.bodyLength,
        returnedChars: body.returnedChars,
        bodyTruncated: body.bodyTruncated,
        capturedAt: Date.now(),
      }
    })
  }

  /** 读取当前外部 CDP 浏览器页面已捕获请求的完整详情。 */
  public async readNetworkRequestDetails(
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserNetworkRequestDetailsOptions,
    abortSignal?: AbortSignal
  ): Promise<BrowserNetworkRequestDetailsResult> {
    return this.actionQueue.run(sessionId, async () => {
      abortSignal?.throwIfAborted()
      const externalSession = this.getExternalPageSession(sessionId)
      if (!externalSession) {
        throw new AppError('VALIDATION', '网络请求详情读取仅支持外部 CDP 浏览器。')
      }
      if (!externalSession.driver.readNetworkRequestDetails) {
        throw new AppError('VALIDATION', '当前外部浏览器 driver 不支持网络请求详情读取。')
      }

      const details = await externalSession.driver.readNetworkRequestDetails(options)
      const state = await this.refreshExternalPageState(sessionId, externalSession, context.url)
      return {
        url: state.url || context.url,
        requestId: details.requestId,
        request: details.request,
        response: details.response,
        failure: details.failure,
        durationMs: details.durationMs,
        responseBody: details.responseBody,
        capturedAt: Date.now(),
      }
    })
  }

  /** 配置外部 CDP 浏览器页面环境模拟。 */
  public async configureEmulation(
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserEmulationOptions,
    abortSignal?: AbortSignal
  ): Promise<BrowserEmulationResult> {
    return this.actionQueue.run(sessionId, async () => {
      abortSignal?.throwIfAborted()
      const externalSession = this.getExternalPageSession(sessionId)
      if (!externalSession) {
        throw new AppError('VALIDATION', '环境模拟仅支持外部 CDP 浏览器。')
      }
      if (!externalSession.driver.configureEmulation) {
        throw new AppError('VALIDATION', '当前外部浏览器 driver 不支持环境模拟。')
      }

      const emulationState = await externalSession.driver.configureEmulation(options)
      const state = await this.refreshExternalPageState(sessionId, externalSession, context.url)
      return {
        url: state.url || context.url,
        colorScheme: emulationState.colorScheme,
        reducedMotion: emulationState.reducedMotion,
        timezoneId: emulationState.timezoneId,
        locale: emulationState.locale,
        geolocation: emulationState.geolocation,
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
      const externalSession = this.getExternalPageSession(sessionId)
      if (externalSession) {
        const result = await externalSession.driver.executeJavaScript<BrowserPageStorageResult>(
          this.scripts.buildPageStorageScript(options),
          true
        )
        this.syncExternalPageStateFromScriptResult(sessionId, externalSession, result, context.url)
        const origins = await this.readExternalStorageOrigins(externalSession, options)
        if (options.includeCookies && externalSession.driver.readCookies) {
          const cookies = await this.readExternalBrowserCookies(
            externalSession,
            options,
            result.cookies ?? []
          )
          return {
            ...result,
            origins: toOptional(origins),
            cookies,
          }
        }
        return {
          ...result,
          origins: toOptional(origins),
        }
      }

      const session = await this.getLivePageSessionUnlocked(sessionId, abortSignal)

      return session.webContents.executeJavaScript(
        this.scripts.buildPageStorageScript(options),
        true
      ) as Promise<BrowserPageStorageResult>
    })
  }

  private async readExternalStorageOrigins(
    externalSession: ExternalBrowserPageSession,
    options: BrowserPageStorageOptions
  ): Promise<Nullable<BrowserOriginStorage[]>> {
    if (options.storageScope !== 'all-origins' || !externalSession.driver.readStorageOrigins) return null

    try {
      const limit = this.clampInteger(options.limit, 1, 300, 100)
      const maxValueChars = this.clampInteger(options.maxValueChars, 1, 50_000, 4_000)
      return await externalSession.driver.readStorageOrigins({
        includeLocalStorage: options.includeLocalStorage ?? true,
        includeSessionStorage: options.includeSessionStorage ?? true,
        limit,
        maxValueChars,
      })
    } catch (error) {
      this.log.debug('读取外部浏览器跨 origin storage 失败，回退当前页面 storage', {
        error: AppError.from(error).message,
      })
      return null
    }
  }

  private async readExternalBrowserCookies(
    externalSession: ExternalBrowserPageSession,
    options: BrowserPageStorageOptions,
    fallbackCookies: BrowserStorageEntry[]
  ): Promise<BrowserStorageEntry[]> {
    if (!externalSession.driver.readCookies) return fallbackCookies

    try {
      const limit = this.clampInteger(options.limit, 1, 300, 100)
      const maxValueChars = this.clampInteger(options.maxValueChars, 1, 50_000, 4_000)
      const cookies = await externalSession.driver.readCookies({
        scope: options.cookieScope ?? 'current-url',
      })
      return cookies
        .map((cookie) => this.mapExternalCookieToStorageEntry(cookie, maxValueChars))
        .filter((entry): entry is BrowserStorageEntry => Boolean(entry))
        .slice(0, limit)
    } catch (error) {
      this.log.debug('读取外部浏览器 cookie jar 失败，回退页面脚本 cookie', {
        error: AppError.from(error).message,
      })
      return fallbackCookies
    }
  }

  private mapExternalCookieToStorageEntry(
    cookie: BrowserPageDriverCookie,
    maxValueChars: number
  ): Nullable<BrowserStorageEntry> {
    const name = cookie.name.trim()
    if (!name) return null

    const value = String(cookie.value ?? '')
    const details = this.buildExternalCookieDetails(cookie)
    const detailKeys = Object.keys(details)
    return {
      name,
      value: value.length > maxValueChars ? value.slice(0, maxValueChars) : value,
      valueTruncated: value.length > maxValueChars,
      ...(!detailKeys.isEmpty ? { details } : {}),
    }
  }

  private buildExternalCookieDetails(cookie: BrowserPageDriverCookie): Record<string, unknown> {
    const details: Record<string, unknown> = {}
    this.assignCookieStringDetail(details, 'domain', cookie.domain)
    this.assignCookieStringDetail(details, 'path', cookie.path)
    this.assignCookieNumberDetail(details, 'expires', cookie.expires)
    this.assignCookieNumberDetail(details, 'size', cookie.size)
    this.assignCookieBooleanDetail(details, 'httpOnly', cookie.httpOnly)
    this.assignCookieBooleanDetail(details, 'secure', cookie.secure)
    this.assignCookieBooleanDetail(details, 'session', cookie.session)
    this.assignCookieStringDetail(details, 'sameSite', cookie.sameSite)
    return details
  }

  private assignCookieStringDetail(
    details: Record<string, unknown>,
    key: string,
    value: LooseOptional<string>
  ): void {
    if (isNonBlankString(value)) {
      details[key] = value
    }
  }

  private assignCookieNumberDetail(
    details: Record<string, unknown>,
    key: string,
    value: LooseOptional<number>
  ): void {
    if (isFiniteNumber(value)) {
      details[key] = value
    }
  }

  private assignCookieBooleanDetail(
    details: Record<string, unknown>,
    key: string,
    value: LooseOptional<boolean>
  ): void {
    if (isBoolean(value)) {
      details[key] = value
    }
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
      const externalSession = this.getExternalPageSession(sessionId)
      if (externalSession) {
        const result = await externalSession.driver.executeJavaScript<BrowserEvaluateScriptResult>(
          this.scripts.buildEvaluateScript(options),
          true
        )
        this.syncExternalPageStateFromScriptResult(sessionId, externalSession, result, context.url)
        return result
      }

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

  private async captureExternalScreenshot(
    sessionId: string,
    context: BrowserSiteContext,
    session: ExternalBrowserPageSession,
    options: BrowserCaptureScreenshotOptions
  ): Promise<BrowserScreenshotArtifact> {
    if (!session.driver.captureScreenshot) {
      throw new AppError('VALIDATION', '当前外部浏览器 driver 不支持截图。')
    }

    const metadata = await this.readExternalScreenshotMetadata(session)
    const screenshotOptions = await this.resolveExternalScreenshotOptions(session, metadata, options)
    const captured = await session.driver.captureScreenshot(screenshotOptions)
    const image = electron.nativeImage.createFromBuffer(captured.bytes)
    if (image.isEmpty()) {
      throw new AppError('EXECUTION_FAILED', '外部浏览器截图不是有效图像。')
    }

    const imageSize = image.getSize()
    const bytes = Buffer.from(captured.bytes)
    const artifactPath = this.resolveScreenshotPath(context.workspaceRoot, options.path)
    const diff = optionalWhenLazy(options.compareWithPrevious, () =>
      this.buildScreenshotDiff(sessionId, image, bytes)
    )
    const modelImage = await this.buildScreenshotModelImage(
      image,
      options.includeModelImage,
      captured.capture
    )
    const persistedModelImage = modelImage
      ? await this.writeScreenshotModelImage(
          context.workspaceRoot,
          artifactPath.relativePath,
          modelImage
        )
      : null

    await mkdir(dirname(artifactPath.path), { recursive: true })
    await writeFile(artifactPath.path, bytes)

    return {
      url: session.url || session.driver.getURL() || context.url,
      path: artifactPath.path,
      relativePath: artifactPath.relativePath,
      width: imageSize.width,
      height: imageSize.height,
      bytes: bytes.byteLength,
      capturedAt: Date.now(),
      capture: captured.capture,
      metadata,
      diff: toOptional(diff),
      modelImage: toOptional(persistedModelImage),
    }
  }

  private async resolveExternalScreenshotOptions(
    session: ExternalBrowserPageSession,
    metadata: BrowserScreenshotMetadata,
    options: BrowserCaptureScreenshotOptions
  ): Promise<BrowserPageDriverScreenshotOptions> {
    if (options.region) {
      const clip = await this.resolveExternalScreenshotRegionRect(session, options.region)
      if (clip) return {
          mode: 'region',
          metadata,
          clip,
        }
    }

    const fullPageOptions = this.resolveScreenshotFullPageOptions(options.fullPage)
    if (fullPageOptions) return {
        mode: 'full-page',
        metadata,
        maxWidth: fullPageOptions.maxWidth,
        maxHeight: fullPageOptions.maxHeight,
      }

    return {
      mode: 'viewport',
      metadata,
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
      elementLegend: this.buildScreenshotElementLegend(elementLabels),
      stability,
      recentEvents: this.readRecentBrowserEvents(session),
      login: this.normalizeLoginDetection(pageMetadata.login),
    }
  }

  private async readExternalScreenshotMetadata(
    session: ExternalBrowserPageSession
  ): Promise<BrowserScreenshotMetadata> {
    let pageMetadata: Record<string, unknown> = {}

    if (!session.driver.isDestroyed()) {
      try {
        const rawPageMetadata = await session.driver.executeJavaScript(
          this.buildScreenshotMetadataScript(),
          true
        )
        pageMetadata = isPlainObject(rawPageMetadata) ? rawPageMetadata : {}
      } catch (error) {
        this.log.debug('读取外部浏览器截图元数据失败，使用默认元数据', {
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
      zoomFactor: this.clampZoomFactor(this.readFiniteNumber(pageMetadata.zoomFactor), 1),
      cursor: this.normalizeScreenshotCursor(pageMetadata.cursor),
      elementLabels: [],
      elementLegend: [],
      stability: null,
      recentEvents: [],
      login: this.normalizeLoginDetection(pageMetadata.login),
    }
  }

  private async resolveExternalScreenshotRegionRect(
    session: ExternalBrowserPageSession,
    region: BrowserScreenshotRegionOptions
  ): Promise<Nullable<{ x: number; y: number; width: number; height: number }>> {
    if (region.selector?.trim()) {
      const selectorLiteral = JSON.stringify(region.selector.trim())
      const resolved = await session.driver.executeJavaScript<
        Nullable<{ x?: number; y?: number; width?: number; height?: number }>
      >(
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
      )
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

  private readRecentBrowserEvents(
    session: BrowserSession
  ): BrowserScreenshotMetadata['recentEvents'] {
    return session.diagnostics
      .filter((entry) => entry.kind !== 'console')
      .slice(-8)
      .map((entry) => ({ ...entry }))
  }

  private buildScreenshotElementLegend(
    labels: BrowserScreenshotElementLabel[]
  ): BrowserScreenshotElementLegendItem[] {
    return labels.map((label) => {
      const role = label.role || label.tagName || 'element'
      const quotedText = label.text ? ` "${label.text}"` : ''
      const selectorText = label.selector ? ` (${label.selector})` : ''
      const target: BrowserElementTargetHint = {
        ref: `@e${label.index}`,
        css: label.selector,
        role: label.role,
        text: label.text,
        name: null,
        attributes: {},
      }

      return {
        index: label.index,
        label: `[${label.index}]`,
        role: label.role,
        text: label.text,
        selector: label.selector,
        description: `[${label.index}] ${role}${quotedText}${selectorText}`,
        target,
      }
    })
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

  private async ensureExternalContextPageUnlocked(
    sessionId: string,
    session: ExternalBrowserPageSession,
    context: BrowserSiteContext
  ): Promise<ExternalBrowserPageSession> {
    const targetUrl = this.normalizeUrl(context.url)
    const currentUrl = session.url || session.driver.getURL()
    if (currentUrl === targetUrl) return session

    const previousUrl = session.url
    const state = await session.driver.navigateTo(targetUrl)
    this.applyExternalPageState(session, state, targetUrl)
    if (session.url && session.url !== previousUrl) {
      this.sessionManager.syncExternalSessionSiteContext(sessionId, session.url)
    }
    this.clearInspectionTargetRefs(sessionId)

    return session
  }

  private async refreshExternalPageState(
    sessionId: string,
    session: ExternalBrowserPageSession,
    fallbackUrl?: LooseOptional<string>
  ): Promise<BrowserPageDriverState> {
    const previousUrl = session.url
    const state = await session.driver.refreshPageState()
    this.applyExternalPageState(session, state, fallbackUrl)
    if (session.url && session.url !== previousUrl) {
      this.sessionManager.syncExternalSessionSiteContext(sessionId, session.url)
    }

    return {
      url: session.url || '',
      title: session.title || '',
    }
  }

  private updateExternalPageStateFromInspection(
    sessionId: string,
    session: ExternalBrowserPageSession,
    inspection: BrowserPageInspection
  ): void {
    const previousUrl = session.url
    this.applyExternalPageState(session, {
      url: inspection.url || session.driver.getURL(),
      title: inspection.title || session.driver.getTitle(),
    })
    if (session.url && session.url !== previousUrl) {
      this.sessionManager.syncExternalSessionSiteContext(sessionId, session.url)
    }
  }

  private syncExternalPageStateFromScriptResult(
    sessionId: string,
    session: ExternalBrowserPageSession,
    result: unknown,
    fallbackUrl?: LooseOptional<string>
  ): void {
    const previousUrl = session.url
    const resultRecord = isObject(result) ? (result as { url?: unknown; title?: unknown }) : {}
    this.applyExternalPageState(
      session,
      {
        url: isNonBlankString(resultRecord.url) ? resultRecord.url : session.driver.getURL(),
        title: isString(resultRecord.title) ? resultRecord.title : session.driver.getTitle(),
      },
      fallbackUrl
    )
    if (session.url && session.url !== previousUrl) {
      this.sessionManager.syncExternalSessionSiteContext(sessionId, session.url)
    }
  }

  private resolveExternalPageUrl(
    session: ExternalBrowserPageSession,
    fallbackUrl: string
  ): string {
    return session.url || session.driver.getURL() || fallbackUrl
  }

  private async navigateExternalPage(
    sessionId: string,
    session: ExternalBrowserPageSession,
    context: BrowserSiteContext,
    options: BrowserPageNavigationOptions
  ): Promise<BrowserPageNavigationResult> {
    if (options.action === 'goto') {
      if (!options.url?.trim()) {
        throw new AppError('VALIDATION', 'goto 导航必须提供 URL。')
      }

      const targetUrl = this.normalizeUrl(options.url)
      const previousUrl = session.url || session.driver.getURL() || this.normalizeUrl(context.url)
      if (previousUrl === targetUrl) return this.buildExternalNavigationResult(session, options.action, false)

      const previousSessionUrl = session.url
      const state = await session.driver.navigateTo(targetUrl)
      this.applyExternalPageState(session, state, targetUrl)
      if (session.url && session.url !== previousSessionUrl) {
        this.sessionManager.syncExternalSessionSiteContext(sessionId, session.url)
      }
      this.clearInspectionTargetRefs(sessionId)
      return this.buildExternalNavigationResult(session, options.action, true)
    }

    if (options.action === 'reload') {
      const targetUrl = session.url || session.driver.getURL() || this.normalizeUrl(context.url)
      const previousSessionUrl = session.url
      const state = await session.driver.navigateTo(targetUrl)
      this.applyExternalPageState(session, state, targetUrl)
      if (session.url && session.url !== previousSessionUrl) {
        this.sessionManager.syncExternalSessionSiteContext(sessionId, session.url)
      }
      this.clearInspectionTargetRefs(sessionId)
      return this.buildExternalNavigationResult(session, options.action, true)
    }

    return this.buildExternalNavigationResult(session, options.action, false)
  }

  private applyExternalPageState(
    session: ExternalBrowserPageSession,
    state: BrowserPageDriverState,
    fallbackUrl?: LooseOptional<string>
  ): void {
    const nextUrl = state.url || fallbackUrl || session.url
    const nextTitle = state.title || session.title
    session.url = toNullable(nextUrl)
    session.title = toNullable(nextTitle)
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
        driverKind: 'webview',
        url: null,
        title: null,
        canGoBack: false,
        canGoForward: false,
      }

    return {
      active: true,
      visible: session.visible,
      driverKind: 'webview',
      url: this.getLoadedPageUrl(session) ?? session.url,
      title: session.webContents.getTitle() || null,
      canGoBack: this.canNavigateRenderableHistory(session, -1),
      canGoForward: this.canNavigateRenderableHistory(session, 1),
    }
  }

  private buildWebviewCurrentPageTarget(
    session: BrowserSession,
    fallbackUrl: string
  ): BrowserPageTargetInfo {
    return {
      id: 'current',
      type: 'page',
      url: this.getLoadedPageUrl(session) ?? session.url ?? fallbackUrl,
      title: session.webContents.getTitle() || '',
      active: true,
    }
  }

  private buildExternalWindowState(session: ExternalBrowserPageSession): BrowserPageWindowState {
    if (session.driver.isDestroyed())
      return {
        active: false,
        visible: false,
        driverKind: 'external',
        url: null,
        title: null,
        canGoBack: false,
        canGoForward: false,
      }

    return {
      active: true,
      visible: session.visible,
      driverKind: 'external',
      url: toNullable(session.url || session.driver.getURL()),
      title: toNullable(session.title || session.driver.getTitle()),
      canGoBack: false,
      canGoForward: false,
    }
  }

  private buildExternalCurrentPageTarget(
    session: ExternalBrowserPageSession,
    state: BrowserPageDriverState
  ): BrowserPageTargetInfo {
    return {
      id: 'current',
      type: 'page',
      url: state.url || session.url || session.driver.getURL(),
      title: state.title || session.title || session.driver.getTitle(),
      active: true,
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

  /** 外部 CDP 页面没有内嵌 viewport 可读时，仅清洗为合法 CSS 像素坐标。 */
  private clampExternalViewportPoint(x: number, y: number): BrowserPointerPoint {
    return {
      x: this.clampInteger(x, 0, 32_000, 0),
      y: this.clampInteger(y, 0, 32_000, 0),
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

  private buildExternalNavigationResult(
    session: ExternalBrowserPageSession,
    action: BrowserPageNavigationOptions['action'],
    navigated: boolean
  ): BrowserPageNavigationResult {
    return {
      action,
      navigated,
      url: session.url || session.driver.getURL() || '',
      title: toNullable(session.title || session.driver.getTitle()),
      canGoBack: false,
      canGoForward: false,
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
