import { randomUUID } from 'node:crypto'
import { realpath, stat } from 'node:fs/promises'
import { basename, relative, sep } from 'node:path'

import {
  type BrowserWorkspaceArtifactsOverview,
  type DesktopBrowserPageCaptureFreezeEvent,
  type DesktopBrowserPageNavigationRequest,
  type DesktopBrowserPagePresentationRequest,
  type DesktopBrowserPageRuntimeRequest,
  type DesktopBrowserScreenshotRequest,
  type DesktopBrowserViewportRequest,
  type ProjectReadFileResult,
  resolveBrowserRuntimeSessionId,
} from '@velaros/ipc'
import type { WebContents } from 'electron'

import {
  type BrowserSpacePort,
  createBrowserSiteWorkspaceFileAccess,
  type ElectronBrowserRuntimeApi,
  type ElectronBrowserRuntimeOptions,
} from '@velaros-ai/capabilities/browser'
import {
  BrowserFileLimits,
  type BrowserNavigationHistoryRestore,
  type BrowserPageNavigationResult,
  type BrowserPagePreviewFrame,
  type BrowserPageWindowState,
  type BrowserScreenshotArtifact,
  type BrowserSearchEngineId,
  type BrowserSiteContext,
  type BrowserUserScriptManageRequest,
  type BrowserUserScriptMutationResult,
  type BrowserViewportOptions,
  type BrowserViewportResult,
} from '@velaros-ai/capabilities/browser/contracts'
import { browserAddress } from '@velaros-ai/capabilities/browser/renderer'
import { isEmpty, Log, toNullable, toOptional } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'

import { userFacingError } from '@shared/UserFacingError'

import {
  browserArtifactKind,
  BrowserWorkspaceLimits,
  clampBrowserWorkspaceLimit,
  describeBrowserPage,
  isListedBrowserArtifact,
} from '../../domain/rules/BrowserRules'
import type {
  ConversationBrowser,
  ConversationBrowserMode,
} from '../../domain/types/ConversationTypes'

import { BrowserUserScriptService } from './BrowserUserScriptService'

/** 服务接给运行时的回调；运行时由装配层建，建的时候接进去。 */
export type BrowserRuntimeCallbacks = Required<
  Pick<
    ElectronBrowserRuntimeOptions,
    | 'onSessionSiteChange'
    | 'onSessionPageReady'
    | 'onSessionViewportChange'
    | 'onSessionClosed'
    | 'provideBackgroundPage'
    | 'onPageCaptureFreeze'
  >
>

/** 后台页面：界面没挂着会话的网页、这一轮运行又要用网页时，主进程开的不显示的页面。 */
export interface BrowserBackgroundPagesApi {
  /** 给会话开一个空白页面；已经有了就给那一个。 */
  open(sessionId: string): WebContents
  /** 关掉会话的后台页面；没有就什么都不做。 */
  close(sessionId: string): void
  /** 全部关掉。 */
  closeAll(): void
  /** 订阅后台页面开关（open 为真是刚开，假是关掉了）；返回退订函数。 */
  onChanged(listener: BackgroundPageListener): () => void
}

/** 后台页面开关的通知：open 为真是刚开，假是关掉了。 */
export type BackgroundPageListener = (sessionId: string, open: boolean) => void

interface BrowserServiceOptions {
  /** 建进程唯一的浏览器运行时，并接上服务的回调。 */
  createRuntime(callbacks: BrowserRuntimeCallbacks): ElectronBrowserRuntimeApi
  /** 站点工作区根：同一个站点跨会话共用一格。 */
  siteWorkspacePath(url: string): string
  /** 用户脚本的全局目录。 */
  userScriptsPath: string
  /** 地址栏里不像网址的输入交给哪个搜索引擎。 */
  searchEngine(): BrowserSearchEngineId
  /** 后台页面由主进程开，只开给正在运行、界面又没挂着网页的会话。 */
  backgroundPages: BrowserBackgroundPagesApi
}

type SiteChangedListener = (
  sessionId: string,
  navigationHistory?: BrowserNavigationHistoryRestore
) => void
type ViewportChangedListener = (sessionId: string, viewport: BrowserViewportOptions) => void
type PageCaptureFreezeListener = (event: DesktopBrowserPageCaptureFreezeEvent) => void

/**
 * 浏览器：每个会话进的站点、界面上的受控页面，以及交给模型的浏览器能力。
 *
 * 浏览器运行时一个进程一份，按会话管页面（会话 id 就是聊天会话 id）。每个会话都有浏览器，按工作区分两种：
 * - 浏览器工作区用内置浏览器：界面的 webview 与模型的操作落在同一个运行时会话上。站点就是会话的工作区，
 *   页面自己导航、模型进出站点、界面进出站点都经这里改站点上下文，改完通知界面；界面打开会话时按持久化的地址重新进站。
 * - 日常和项目工作区用外部浏览器：模型进站时优先连接可用的 Chrome，需要时以独立配置启动，
 *   每个会话使用自己的标签页。站点供当前会话使用，工作区仍保留原来的身份与绑定；
 *   浏览器或标签页关闭后，下一次操作在原来的站点上重开。
 * 站点上下文只在内存里。
 */
export interface BrowserServiceApi {
  /** 浏览器工作区里会话当前进的站点；没进、或者是外部浏览器的站点，都是 null。 */
  getSite(sessionId: string): Nullable<BrowserSiteContext>
  /** 观察窗读取当前会话的真实页面站点，包含外部浏览器；不改变工作区绑定。 */
  getPreviewSite(sessionId: string): Nullable<BrowserSiteContext>
  /** 进一个站点：记下站点上下文并通知界面把页面挂出来；页面由界面挂上之后按上下文加载。 */
  enterSite(sessionId: string, url: string): BrowserSiteContext
  /** 离开站点（会话删除时也走这里）：关掉页面会话和后台页面，清掉站点上下文。 */
  leaveSite(sessionId: string): Promise<void>
  /** 界面把 webview 交给运行时接管；接管后后台页面就关掉。 */
  attachPage(request: DesktopBrowserPagePresentationRequest): Promise<BrowserPageWindowState>
  /** 界面收起页面：隐藏但不关，站点上下文保留。 */
  detachPage(request: DesktopBrowserPageRuntimeRequest): Promise<BrowserPageWindowState>
  navigatePage(request: DesktopBrowserPageNavigationRequest): Promise<BrowserPageNavigationResult>
  setViewport(request: DesktopBrowserViewportRequest): Promise<BrowserViewportResult>
  captureScreenshot(request: DesktopBrowserScreenshotRequest): Promise<BrowserScreenshotArtifact>
  /** 列站点工作区里的产物，按 Platform 落盘的目录分类。 */
  listArtifacts(sessionId: string, limit?: number): Promise<BrowserWorkspaceArtifactsOverview>
  /** 读站点工作区里的一个文件给界面预览：相对路径，或浏览器能力返回的、仍在站点工作区里的绝对路径。 */
  readWorkspaceFile(
    sessionId: string,
    path: string,
    maxChars?: number
  ): Promise<ProjectReadFileResult>
  /** 界面管理用户脚本。 */
  manageUserScripts(
    sessionId: string,
    request: BrowserUserScriptManageRequest
  ): Promise<BrowserUserScriptMutationResult>
  /**
   * 这个会话这一轮交给模型的浏览器，模式按工作区定。这一轮运行拿着浏览器期间，内置浏览器的界面没挂着网页时
   * 运行时会要后台页面；这一轮结束要调 settleRun。
   */
  conversation(sessionId: string, mode: ConversationBrowserMode): ConversationBrowser
  /** 会话的一轮运行结束：不再给它开后台页面，开着的关掉。 */
  settleRun(sessionId: string): void
  /** 画中画观察窗的取帧源：运行时对会话的页面持续取帧。 */
  readonly previewFrames: Pick<
    ElectronBrowserRuntimeApi,
    'startPreviewFrameStream' | 'stopPreviewFrameStream'
  >
  /** 订阅站点上下文变化；返回退订函数。 */
  onSiteChanged(listener: SiteChangedListener): () => void
  /** 订阅受控页面的视口变化（模型或主进程改的）；返回退订函数。 */
  onViewportChanged(listener: ViewportChangedListener): () => void
  /**
   * 订阅截图定格：截图要临时改动页面画面（画元素编号、按一屏切块重画）时，请界面盖上此刻这一屏（frame），
   * 截完拿掉（frame 为 null）。界面盖好要回执 confirmPageCaptureFrozen，截图才开始。返回退订函数。
   */
  onPageCaptureFreeze(listener: PageCaptureFreezeListener): () => void
  /** 界面盖好了这一次的定格图：在等它的截图开始截。 */
  confirmPageCaptureFrozen(freezeId: string): void
  /** 工作区从挂载起就登记可见性，网页尚未接管时也算；一个窗口只释放自己的登记。 */
  setWorkspaceVisible(sessionId: string, ownerId: number, visible: boolean): void
  /** 窗口关闭或重载时收回它的全部可见性登记。 */
  releaseWorkspaceVisibility(ownerId: number): void
  /**
   * 订阅画中画需求：后台页面存在且工作区没有在任何界面显示时打开；工作区回到前台或后台页面关闭时收起。
   */
  onBackgroundPreviewChanged(listener: BackgroundPageListener): () => void
  /** 应用退出：释放运行时，关掉全部后台页面。 */
  close(): void
}

export class BrowserService implements BrowserServiceApi {
  private readonly log = Log.tag('BrowserService')
  private readonly runtime: ElectronBrowserRuntimeApi
  private readonly userScripts: BrowserUserScriptService
  private readonly sites = new Map<string, BrowserSiteContext>()
  private readonly siteListeners = new Set<SiteChangedListener>()
  private readonly viewportListeners = new Set<ViewportChangedListener>()
  private readonly captureFreezeListeners = new Set<PageCaptureFreezeListener>()
  /** 在等界面盖好定格图的截图：freezeId → 会话与放行函数。 */
  private readonly pendingCaptureFreezes = new Map<
    string,
    { sessionId: string; proceed: () => void }
  >()
  /** 这一轮运行正拿着浏览器的会话：只给它们开后台页面。 */
  private readonly runningSessions = new Set<string>()
  /** 用外部浏览器的会话（非浏览器工作区）：站点不通知界面，也不开后台页面。 */
  private readonly externalSessions = new Set<string>()
  private readonly workspaceViewers = new Map<string, Set<number>>()
  private readonly backgroundSessions = new Set<string>()
  private readonly backgroundPreviewListeners = new Set<BackgroundPageListener>()
  private readonly releaseBackgroundPages: () => void
  public readonly previewFrames: BrowserServiceApi['previewFrames'] = {
    startPreviewFrameStream: (...args) => this.runtime.startPreviewFrameStream(...args),
    stopPreviewFrameStream: (sessionId) => this.runtime.stopPreviewFrameStream(sessionId),
  }

  public constructor(private readonly options: BrowserServiceOptions) {
    this.releaseBackgroundPages = options.backgroundPages.onChanged((sessionId, open) => {
      if (open) this.backgroundSessions.add(sessionId)
      else this.backgroundSessions.delete(sessionId)
      this.notifyBackgroundPreview(sessionId)
    })
    this.runtime = options.createRuntime({
      // 页面自己导航（点链接、重定向、前进后退）：站点上下文跟着页面走。
      onSessionSiteChange: (sessionId, url, navigationHistory) =>
        this.recordSite(sessionId, url, navigationHistory),
      onSessionPageReady: (sessionId, url) => {
        const site = this.sites.get(sessionId)
        if (site) void this.userScripts.inject(sessionId, site, url)
      },
      onSessionViewportChange: (sessionId, viewport) =>
        this.notify(this.viewportListeners, (listener) => listener(sessionId, viewport)),
      // 截图要临时改动页面画面：界面盖上定格图、回执了才截，截完请它拿掉。
      onPageCaptureFreeze: (sessionId, frame) => this.freezePageForCapture(sessionId, frame),
      onSessionClosed: (sessionId) => {
        options.backgroundPages.close(sessionId)
        this.clearSite(sessionId)
      },
      // 界面没挂着这个会话的网页、这一轮运行又要用：开一个不显示的页面，运行时接管后加载站点。
      provideBackgroundPage: (sessionId) => {
        const site = this.sites.get(sessionId)
        if (!site || !this.runningSessions.has(sessionId) || this.externalSessions.has(sessionId))
          return Promise.resolve(null)
        return Promise.resolve({
          webContents: options.backgroundPages.open(sessionId),
          url: site.url,
        })
      },
    })
    this.userScripts = new BrowserUserScriptService(this.runtime, options.userScriptsPath)
  }

  public getSite(sessionId: string): Nullable<BrowserSiteContext> {
    if (this.externalSessions.has(sessionId)) return null
    return toNullable(this.sites.get(sessionId))
  }

  public getPreviewSite(sessionId: string): Nullable<BrowserSiteContext> {
    return toNullable(this.sites.get(sessionId))
  }

  public enterSite(sessionId: string, url: string): BrowserSiteContext {
    const address = browserAddress.resolveSearchOrNavigationInput(url, this.options.searchEngine())
    if (!address)
      throw userFacingError('VALIDATION', '浏览器工作区的网址不能为空。', {
        key: 'errors.browserWorkspace.urlRequired',
      })
    return this.recordSite(sessionId, address)
  }

  public async leaveSite(sessionId: string): Promise<void> {
    await this.runtime.closeSession(sessionId)
    this.options.backgroundPages.close(sessionId)
    this.clearSite(sessionId)
  }

  public async attachPage(
    request: DesktopBrowserPagePresentationRequest
  ): Promise<BrowserPageWindowState> {
    const sessionId = resolveBrowserRuntimeSessionId(request)
    const state = await this.runtime.presentPage(
      sessionId,
      this.requireSite(request.sessionId),
      request.webContentsId,
      request.navigationHistory
    )
    // 界面的 webview 换下了后台页面，后台页面没用了。
    this.options.backgroundPages.close(sessionId)
    return state
  }

  public detachPage(request: DesktopBrowserPageRuntimeRequest): Promise<BrowserPageWindowState> {
    return this.runtime.hideSession(resolveBrowserRuntimeSessionId(request))
  }

  public navigatePage(
    request: DesktopBrowserPageNavigationRequest
  ): Promise<BrowserPageNavigationResult> {
    return this.runtime.navigatePage(
      resolveBrowserRuntimeSessionId(request),
      this.requireSite(request.sessionId),
      { action: request.action, url: request.url }
    )
  }

  public setViewport(request: DesktopBrowserViewportRequest): Promise<BrowserViewportResult> {
    return this.runtime.setViewport(
      resolveBrowserRuntimeSessionId(request),
      this.requireSite(request.sessionId),
      { width: request.width, height: request.height, mobile: request.mobile }
    )
  }

  public captureScreenshot(
    request: DesktopBrowserScreenshotRequest
  ): Promise<BrowserScreenshotArtifact> {
    return this.runtime.captureScreenshot(
      resolveBrowserRuntimeSessionId(request),
      this.requireSite(request.sessionId),
      request
    )
  }

  public async listArtifacts(
    sessionId: string,
    limit?: number
  ): Promise<BrowserWorkspaceArtifactsOverview> {
    const site = this.requireSite(sessionId)
    const entries = await createBrowserSiteWorkspaceFileAccess(site).listFiles({
      recursive: true,
      limit: BrowserFileLimits.listItems,
    })
    // 列出来的是解开符号链接后的真实路径（macOS 的 /var 就是 /private/var），相对路径按根的真实路径算。
    const root = isEmpty(entries) ? site.workspaceRoot : await realpath(site.workspaceRoot)
    const artifacts = entries
      .filter((entry) => entry.type === 'file')
      .map((entry) => {
        const relativePath = relative(root, entry.path).split(sep).join('/')
        return {
          kind: browserArtifactKind(relativePath),
          path: entry.path,
          relativePath,
          name: basename(entry.path),
        }
      })
      .filter((artifact) => isListedBrowserArtifact(artifact.relativePath))
    const stamped = await Promise.all(
      artifacts.map(async (artifact) => ({ ...artifact, ...(await this.fileStamp(artifact.path)) }))
    )
    // 新的在前：条数到了上限截掉的是最旧的
    stamped.sort((left, right) => right.modifiedAt - left.modifiedAt)
    return {
      browserContext: site,
      artifacts: stamped.slice(
        0,
        clampBrowserWorkspaceLimit(limit, BrowserWorkspaceLimits.artifacts)
      ),
    }
  }

  /** 文件的大小与修改时间；刚被删掉之类读不到的记 0，照样列出来。 */
  private async fileStamp(path: string): Promise<{ size: number; modifiedAt: number }> {
    try {
      const info = await stat(path)
      return { size: info.size, modifiedAt: info.mtimeMs }
    } catch (error) {
      this.log.debug('站点文件读不到大小与时间', { path, error: AppError.getMessage(error) })
      return { size: 0, modifiedAt: 0 }
    }
  }

  public readWorkspaceFile(
    sessionId: string,
    path: string,
    maxChars?: number
  ): Promise<ProjectReadFileResult> {
    const site = this.requireSite(sessionId)
    const target = path.trim()
    if (!target)
      throw userFacingError('VALIDATION', '浏览器工作区的文件路径不能为空。', {
        key: 'errors.browserWorkspace.pathRequired',
      })
    return createBrowserSiteWorkspaceFileAccess(site).readWorkspacePath(
      target,
      1,
      undefined,
      clampBrowserWorkspaceLimit(maxChars, BrowserWorkspaceLimits.previewChars)
    )
  }

  public manageUserScripts(
    sessionId: string,
    request: BrowserUserScriptManageRequest
  ): Promise<BrowserUserScriptMutationResult> {
    return this.userScripts.manage(sessionId, this.requireSite(sessionId), request, 'user')
  }

  public conversation(sessionId: string, mode: ConversationBrowserMode): ConversationBrowser {
    this.runningSessions.add(sessionId)
    if (mode === 'external') this.externalSessions.add(sessionId)
    else this.externalSessions.delete(sessionId)
    return {
      mode,
      port: (signal) => this.port(sessionId, signal),
      environment: (): Readonly<Record<string, string>> => {
        const site = this.sites.get(sessionId)
        // 外部浏览器没进站点时不提：非浏览器工作区大多用不上浏览器，每帧一句「还没进站点」是噪音。
        if (mode === 'external' && !site) return {}
        const page = describeBrowserPage(
          toNullable(site?.url),
          this.runtime.getTurnContextSnapshot(sessionId)
        )
        return { browser: mode === 'external' ? `外部浏览器 ${page}` : page }
      },
    }
  }

  public settleRun(sessionId: string): void {
    this.runningSessions.delete(sessionId)
    this.options.backgroundPages.close(sessionId)
  }

  public onSiteChanged(listener: SiteChangedListener): () => void {
    this.siteListeners.add(listener)
    return () => this.siteListeners.delete(listener)
  }

  public onViewportChanged(listener: ViewportChangedListener): () => void {
    this.viewportListeners.add(listener)
    return () => this.viewportListeners.delete(listener)
  }

  public onPageCaptureFreeze(listener: PageCaptureFreezeListener): () => void {
    this.captureFreezeListeners.add(listener)
    return () => this.captureFreezeListeners.delete(listener)
  }

  public confirmPageCaptureFrozen(freezeId: string): void {
    const pending = this.pendingCaptureFreezes.get(freezeId)
    if (!pending) return
    this.pendingCaptureFreezes.delete(freezeId)
    pending.proceed()
  }

  public setWorkspaceVisible(sessionId: string, ownerId: number, visible: boolean): void {
    const wasVisible = this.workspaceViewers.has(sessionId)
    const viewers = this.workspaceViewers.get(sessionId) ?? new Set<number>()
    if (visible) viewers.add(ownerId)
    else viewers.delete(ownerId)
    if (viewers.size > 0) this.workspaceViewers.set(sessionId, viewers)
    else this.workspaceViewers.delete(sessionId)
    if (
      wasVisible !== this.workspaceViewers.has(sessionId) &&
      this.backgroundSessions.has(sessionId)
    )
      this.notifyBackgroundPreview(sessionId)
  }

  public releaseWorkspaceVisibility(ownerId: number): void {
    for (const sessionId of this.workspaceViewers.keys())
      this.setWorkspaceVisible(sessionId, ownerId, false)
  }

  public onBackgroundPreviewChanged(listener: BackgroundPageListener): () => void {
    this.backgroundPreviewListeners.add(listener)
    return () => this.backgroundPreviewListeners.delete(listener)
  }

  private notifyBackgroundPreview(sessionId: string): void {
    const open = this.backgroundSessions.has(sessionId) && !this.workspaceViewers.has(sessionId)
    this.notify(this.backgroundPreviewListeners, (listener) => listener(sessionId, open))
  }

  public close(): void {
    this.siteListeners.clear()
    this.viewportListeners.clear()
    this.captureFreezeListeners.clear()
    this.settleCaptureFreezes(() => true)
    this.sites.clear()
    this.runningSessions.clear()
    this.runtime.dispose()
    this.options.backgroundPages.closeAll()
    this.releaseBackgroundPages()
    this.backgroundSessions.clear()
    this.workspaceViewers.clear()
    this.backgroundPreviewListeners.clear()
  }

  /**
   * 模型用的空间端口：会话已经绑好，站点在每次调用时现读，模型进出站点后下一次调用就落在新站点上。
   * 取消信号是这一次调用的。
   */
  private port(sessionId: string, signal: AbortSignal): BrowserSpacePort {
    const runtime = this.runtime
    // 没进站点时以拒绝交出去：端口的方法约定返回 Promise。外部浏览器被用户关掉了，先在原来的站点上重开。
    const withSite = <T>(run: (site: BrowserSiteContext) => Promise<T>): Promise<T> =>
      Promise.resolve().then(async () => {
        const site = this.requireSite(sessionId)
        if (this.externalSessions.has(sessionId) && !runtime.hasExternalPage(sessionId))
          await this.openExternalPage(sessionId, site, signal)
        return run(site)
      })
    return {
      isActive: () => this.sites.has(sessionId),
      getContext: () => toNullable(this.sites.get(sessionId)),
      enterSite: async (url) => {
        const context = this.enterSite(sessionId, url)
        if (this.externalSessions.has(sessionId)) {
          // 接不上外部浏览器就不算进了站点：state() 如实报没进站点
          await this.openExternalPage(sessionId, context, signal).catch((error: unknown) => {
            this.clearSite(sessionId)
            throw error
          })
        }
        // 界面收到通知才把页面挂出来：这里等它挂上并加载到这个地址。
        else await runtime.openPage(sessionId, context, signal)
        return this.sites.get(sessionId) ?? context
      },
      leaveSite: () => this.leaveSite(sessionId),
      showPage: () => withSite((site) => runtime.showPage(sessionId, site, signal)),
      inspectPage: (options) =>
        withSite((site) => runtime.inspectPage(sessionId, site, options, signal)),
      captureScreenshot: (options) =>
        withSite((site) => runtime.captureScreenshot(sessionId, site, options, signal)),
      performTargetAction: (options) =>
        withSite((site) => runtime.performTargetAction(sessionId, site, options, signal)),
      navigatePage: (options) =>
        withSite((site) => runtime.navigatePage(sessionId, site, options, signal)),
      getPageDiagnostics: (options) =>
        withSite((site) => runtime.getPageDiagnostics(sessionId, site, options, signal)),
      insertText: (options) =>
        withSite((site) => runtime.insertText(sessionId, site, options, signal)),
      pressKey: (options) => withSite((site) => runtime.pressKey(sessionId, site, options, signal)),
      keyDown: (input) => withSite((site) => runtime.keyDown(sessionId, site, input, signal)),
      keyUp: (input) => withSite((site) => runtime.keyUp(sessionId, site, input, signal)),
      moveMouse: (options) =>
        withSite((site) => runtime.moveMouse(sessionId, site, options, signal)),
      mouseDown: (input) => withSite((site) => runtime.mouseDown(sessionId, site, input, signal)),
      mouseUp: (input) => withSite((site) => runtime.mouseUp(sessionId, site, input, signal)),
      mouseWheel: (input) => withSite((site) => runtime.mouseWheel(sessionId, site, input, signal)),
      clickCoordinates: (options) =>
        withSite((site) => runtime.clickCoordinates(sessionId, site, options, signal)),
      dragTargets: (options) =>
        withSite((site) => runtime.dragTargets(sessionId, site, options, signal)),
      waitForPage: (options) =>
        withSite((site) => runtime.waitForPage(sessionId, site, options, signal)),
      setPageZoom: (options) =>
        withSite((site) => runtime.setPageZoom(sessionId, site, options, signal)),
      configureNetwork: (options) =>
        withSite((site) => runtime.configureNetwork(sessionId, site, options, signal)),
      readNetworkRequestDetails: (options) =>
        withSite((site) => runtime.readNetworkRequestDetails(sessionId, site, options, signal)),
      startPerformanceTrace: (options) =>
        withSite((site) => runtime.startPerformanceTrace(sessionId, site, options, signal)),
      stopPerformanceTrace: () =>
        withSite((site) => runtime.stopPerformanceTrace(sessionId, site, signal)),
      analyzePerformanceInsight: (options) =>
        withSite((site) => runtime.analyzePerformanceInsight(sessionId, site, options, signal)),
      captureHeapSnapshot: (options) =>
        withSite((site) => runtime.captureHeapSnapshot(sessionId, site, options, signal)),
      startScreencast: (options) =>
        withSite((site) => runtime.startScreencast(sessionId, site, options, signal)),
      stopScreencast: (options) =>
        withSite((site) => runtime.stopScreencast(sessionId, site, options, signal)),
      listPendingEvents: () =>
        withSite((site) => runtime.listPendingEvents(sessionId, site, signal)),
      listPageTargets: () => withSite((site) => runtime.listPageTargets(sessionId, site, signal)),
      switchPageTarget: (options) =>
        withSite((site) => runtime.switchPageTarget(sessionId, site, options, signal)),
      handleDialog: (options) =>
        withSite((site) => runtime.handleDialog(sessionId, site, options, signal)),
      handleDownload: (options) =>
        withSite((site) => runtime.handleDownload(sessionId, site, options, signal)),
      handlePermission: (options) =>
        withSite((site) => runtime.handlePermission(sessionId, site, options, signal)),
      uploadFile: (options) =>
        withSite((site) => runtime.uploadFile(sessionId, site, options, signal)),
      fetchResource: (options) =>
        withSite((site) => runtime.fetchResource(sessionId, site, options, signal)),
      exportPagePdf: (options) =>
        withSite((site) => runtime.exportPagePdf(sessionId, site, options, signal)),
      listFrames: () => withSite((site) => runtime.listFrames(sessionId, site, signal)),
      evaluateScript: (options) =>
        withSite((site) => runtime.evaluateScript(sessionId, site, options, signal)),
      sendProtocolCommand: (command) =>
        withSite((site) => runtime.sendProtocolCommand(sessionId, site, command, signal)),
      readProtocolEvents: (query) =>
        withSite((site) => runtime.readProtocolEvents(sessionId, site, query, signal)),
      resetProtocolSession: () =>
        withSite((site) => runtime.resetProtocolSession(sessionId, site, signal)),
      getPageState: () => withSite((site) => runtime.getPageState(sessionId, site, signal)),
      // 管脚本不碰页面：外部浏览器关着也不用为它重开。
      manageUserScripts: (request) =>
        Promise.resolve().then(() =>
          this.userScripts.manage(sessionId, this.requireSite(sessionId), request, 'agent')
        ),
    }
  }

  /**
   * 外部浏览器进站：复用当前会话的标签页；首次使用或页面关闭后，由 Platform 优先连接现有浏览器，
   * 需要时以独立配置启动浏览器，再为当前会话打开标签页。
   */
  private async openExternalPage(
    sessionId: string,
    site: BrowserSiteContext,
    signal: AbortSignal
  ): Promise<void> {
    if (this.runtime.hasExternalPage(sessionId)) {
      await this.runtime.openPage(sessionId, site, signal)
      return
    }
    await this.runtime.launchExternalBrowserPage(
      sessionId,
      site,
      { url: site.url, spawnIfNoneRunning: true },
      signal
    )
  }

  /**
   * 记下会话的站点：地址跟着页面，工作区根按站点分格（同站点内导航不换根）。
   * 外部浏览器的站点只给模型用：不通知界面，也不算进会话的工作区。
   */
  private recordSite(
    sessionId: string,
    url: string,
    navigationHistory?: LooseOptional<BrowserNavigationHistoryRestore>
  ): BrowserSiteContext {
    const site = { url, workspaceRoot: this.options.siteWorkspacePath(url) }
    this.sites.set(sessionId, site)
    if (!this.externalSessions.has(sessionId))
      this.notify(this.siteListeners, (listener) =>
        listener(sessionId, toOptional(navigationHistory))
      )
    return site
  }

  private clearSite(sessionId: string): void {
    if (!this.sites.delete(sessionId) || this.externalSessions.has(sessionId)) return
    this.notify(this.siteListeners, (listener) => listener(sessionId))
  }

  private requireSite(sessionId: string): BrowserSiteContext {
    const site = this.sites.get(sessionId)
    if (!site)
      throw userFacingError('VALIDATION', '当前会话还没有进入浏览器网站。', {
        key: 'errors.browserWorkspace.siteNotEntered',
      })
    return site
  }

  /** 逐个通知；一个监听者出错不影响别的，也不影响浏览器本身。 */
  /**
   * 请界面盖上（frame）或拿掉（null）会话页面的定格图。盖上时等界面回执才结算；没有界面在听就不等。
   * 拿掉时，这个会话还在等回执的定格一并放行：界面没来得及盖上，截图也不再等它。
   */
  private freezePageForCapture(
    sessionId: string,
    frame: Nullable<BrowserPagePreviewFrame>
  ): Promise<void> {
    if (!frame) this.settleCaptureFreezes((pending) => pending.sessionId === sessionId)
    const event = { sessionId, freezeId: randomUUID(), frame }
    if (!frame || this.captureFreezeListeners.size === 0) {
      this.notify(this.captureFreezeListeners, (listener) => listener(event))
      return Promise.resolve()
    }
    return new Promise((proceed) => {
      this.pendingCaptureFreezes.set(event.freezeId, { sessionId, proceed })
      this.notify(this.captureFreezeListeners, (listener) => listener(event))
    })
  }

  /** 放行在等界面回执的定格（按条件挑）。 */
  private settleCaptureFreezes(
    matches: (pending: { sessionId: string; proceed: () => void }) => boolean
  ): void {
    for (const [freezeId, pending] of this.pendingCaptureFreezes) {
      if (!matches(pending)) continue
      this.pendingCaptureFreezes.delete(freezeId)
      pending.proceed()
    }
  }

  private notify<T>(listeners: ReadonlySet<T>, deliver: (listener: T) => void): void {
    for (const listener of listeners) {
      try {
        deliver(listener)
      } catch (error) {
        this.log.warn('浏览器变化通知失败', { error: AppError.getMessage(error) })
      }
    }
  }
}
