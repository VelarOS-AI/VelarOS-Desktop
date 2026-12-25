import { randomUUID } from 'node:crypto'
import { realpath, stat } from 'node:fs/promises'
import { basename, relative, sep } from 'node:path'

import {
  type BrowserWorkspaceArtifactsOverview,
  type DesktopBrowserPageCaptureFreezeEvent,
  type DesktopBrowserPageNavigationRequest,
  type DesktopBrowserPanel,
  type DesktopBrowserSessionState,
} from '@velaros/ipc'
import type { WebContents } from 'electron'

import {
  type BrowserSpacePort,
  createBrowserSiteWorkspaceFileAccess,
  type ElectronBrowserRuntimeApi,
  type ElectronBrowserRuntimeOptions,
} from '@velaros-ai/capabilities/browser'
import {
  type BrowserCaptureScreenshotOptions,
  BrowserFileLimits,
  type BrowserPagePreviewFrame,
  type BrowserPageZoomOptions,
  type BrowserPageZoomResult,
  type BrowserScreenshotArtifact,
  type BrowserSearchEngineId,
  type BrowserSiteContext,
  type BrowserUserScriptManageRequest,
  type BrowserUserScriptMutationResult,
  type BrowserViewportOptions,
  type BrowserViewportResult,
  type ProjectReadFileResult,
} from '@velaros-ai/capabilities/browser/contracts'
import { browserAddress } from '@velaros-ai/capabilities/browser/renderer'
import { isEmpty, Log, toNullable } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'

import { userFacingError } from '@shared/UserFacingError'

import {
  browserArtifactKind,
  BrowserWorkspaceLimits,
  clampBrowserWorkspaceLimit,
  describeBrowserPage,
  isListedBrowserArtifact,
} from '../../domain/rules/BrowserRules'
import type { ConversationBrowser } from '../../domain/types/ConversationTypes'
import { featureRequestSignal } from '../runtime/BuiltinFeatureAccess'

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

/** 宿主持有每个产品会话的原生页面及其独立窗口。 */
export interface BrowserSessionPagesApi {
  ensure(sessionId: string): Promise<WebContents>
  get(sessionId: string): Nullable<{ webContents: WebContents; visible: boolean }>
  show(sessionId: string, signal?: AbortSignal): Promise<void>
  toggle(sessionId: string, signal?: AbortSignal): Promise<boolean>
  showPanel(sessionId: string, panel: DesktopBrowserPanel, signal?: AbortSignal): Promise<void>
  close(sessionId: string): Promise<void>
  closeAll(): Promise<void>
  onHidden(listener: (sessionId: string) => void): () => void
  onChanged(listener: (sessionId: string, committedUrl?: string) => void): () => void
  onZoomRequested(
    listener: (sessionId: string, options: BrowserPageZoomOptions) => void
  ): () => void
}

interface BrowserServiceOptions {
  /** 当前安装代次是否仍由功能中心启用。 */
  isAvailable(): boolean
  /** 建立本次启用期间共用的浏览器运行时。 */
  createRuntime(callbacks: BrowserRuntimeCallbacks): ElectronBrowserRuntimeApi
  /** 站点工作区根：同一个站点跨会话共用一格。 */
  siteWorkspacePath(url: string): string
  /** 用户脚本的全局目录。 */
  userScriptsPath: string
  /** 地址栏里不像网址的输入交给哪个搜索引擎。 */
  searchEngine(): BrowserSearchEngineId
  /** 页面独立于模型运行与渲染界面存活。 */
  pages: BrowserSessionPagesApi
}

type SiteChangedListener = (sessionId: string) => void
type PageCaptureFreezeListener = (event: DesktopBrowserPageCaptureFreezeEvent) => void

/**
 * 浏览器：每个会话进的站点、界面上的受控页面，以及交给模型的浏览器能力。
 *
 * 用户与模型操作本次启用期间由会话持有的同一原生页面。
 * 页面导航与模型进出站点统一更新内存中的站点上下文并通知界面，不改变会话的资源空间或执行目录。
 */
export interface BrowserServiceApi {
  /** 人员工作会话当前进的站点；尚未进站时为 null。 */
  getSite(sessionId: string): Nullable<BrowserSiteContext>
  /** 打开站点；页面由宿主按会话创建并交给运行时接管。 */
  enterSite(sessionId: string, url: string, present?: boolean): Promise<BrowserSiteContext>
  /** 离开站点或删除会话时释放页面、窗口与站点上下文。 */
  leaveSite(sessionId: string): Promise<void>
  showSessionWindow(sessionId: string): Promise<DesktopBrowserSessionState>
  toggleSessionWindow(sessionId: string): Promise<DesktopBrowserSessionState>
  showPanelWindow(sessionId: string, panel: DesktopBrowserPanel): Promise<void>
  getSessionState(sessionId: string): DesktopBrowserSessionState
  openHome(sessionId: string): Promise<DesktopBrowserSessionState>
  setViewport(sessionId: string, options: BrowserViewportOptions): Promise<BrowserViewportResult>
  setPageZoom(sessionId: string, options: BrowserPageZoomOptions): Promise<BrowserPageZoomResult>
  captureScreenshot(
    sessionId: string,
    options: BrowserCaptureScreenshotOptions
  ): Promise<BrowserScreenshotArtifact>
  manageUserScripts(
    sessionId: string,
    request: BrowserUserScriptManageRequest
  ): Promise<BrowserUserScriptMutationResult>
  listArtifacts(sessionId: string, limit?: number): Promise<BrowserWorkspaceArtifactsOverview>
  readWorkspaceFile(
    sessionId: string,
    path: string,
    maxChars?: number
  ): Promise<ProjectReadFileResult>
  navigatePage(request: DesktopBrowserPageNavigationRequest): Promise<void>
  /** 主任务复用产品会话的内部页面。 */
  conversation(sessionId: string): ConversationBrowser
  /** 子任务使用独立外部页面，并在其上下文关闭时回收。 */
  externalConversation(sessionId: string): ConversationBrowser
  /** 订阅站点上下文变化；返回退订函数。 */
  onSiteChanged(listener: SiteChangedListener): () => void
  /**
   * 订阅截图定格：截图要临时改动页面画面（画元素编号、按一屏切块重画）时，请界面盖上此刻这一屏（frame），
   * 截完拿掉（frame 为 null）。界面盖好要回执 confirmPageCaptureFrozen，截图才开始。返回退订函数。
   */
  onPageCaptureFreeze(listener: PageCaptureFreezeListener): () => void
  /** 界面盖好了这一次的定格图：在等它的截图开始截。 */
  confirmPageCaptureFrozen(freezeId: string): void
  /** 功能停用、安装被替换或应用退出时释放运行时、页面与窗口。 */
  close(): Promise<void>
}

export class BrowserService implements BrowserServiceApi {
  private readonly log = Log.tag('BrowserService')
  private readonly lifetime = new AbortController()
  private closing?: Promise<void>
  private readonly runtime: ElectronBrowserRuntimeApi
  private readonly userScripts: BrowserUserScriptService
  private readonly sites = new Map<string, BrowserSiteContext>()
  /** 外部浏览器使用独立身份，启动失败也不接入内置页面。 */
  private readonly externalSessions = new Set<string>()
  /** 一个会话内重复点击正在打开的同一链接只导航一次。 */
  private readonly openingLinks = new Map<
    string,
    { url: string; pending: Promise<BrowserSiteContext> }
  >()
  private readonly siteListeners = new Set<SiteChangedListener>()
  private readonly captureFreezeListeners = new Set<PageCaptureFreezeListener>()
  /** 在等界面盖好定格图的截图：freezeId → 会话与放行函数。 */
  private readonly pendingCaptureFreezes = new Map<
    string,
    { sessionId: string; proceed: () => void }
  >()
  private readonly releaseHidden: () => void
  private readonly releaseZoom: () => void
  private readonly releaseChanged: () => void

  public constructor(private readonly options: BrowserServiceOptions) {
    this.runtime = options.createRuntime({
      // 页面自己导航（点链接、重定向、前进后退）：站点上下文跟着页面走。
      onSessionSiteChange: (sessionId, url) => {
        if (!this.available) return
        if (url === 'about:blank') this.clearSite(sessionId)
        else this.recordSite(sessionId, url)
      },
      onSessionPageReady: (sessionId, url) => {
        if (!this.available) return
        const site = this.recordSite(sessionId, url)
        void this.userScripts.inject(sessionId, site, url, this.lifetime.signal)
      },
      onSessionViewportChange: (sessionId) => {
        if (this.available) this.notify(this.siteListeners, (listener) => listener(sessionId))
      },
      // 截图要临时改动页面画面：界面盖上定格图、回执了才截，截完请它拿掉。
      onPageCaptureFreeze: (sessionId, frame) =>
        this.available ? this.freezePageForCapture(sessionId, frame) : Promise.resolve(),
      onSessionClosed: (sessionId) => this.clearSite(sessionId),
      // 首次使用时创建空白原生页面，由运行时加载；窗口显示与否不改变页面身份。
      provideBackgroundPage: async (sessionId) => {
        const site = this.getSite(sessionId)
        if (!site || this.externalSessions.has(sessionId)) return null
        const webContents = await options.pages.ensure(sessionId)
        return this.available ? { webContents, url: site.url } : null
      },
    })
    this.releaseHidden = options.pages.onHidden((sessionId) => {
      this.openingLinks.delete(sessionId)
      this.settleCaptureFreezes((pending) => pending.sessionId === sessionId)
      void this.runtime
        .hideSession(sessionId)
        .catch((error) => this.log.caught('Failed to hide browser session', error))
    })
    this.releaseZoom = options.pages.onZoomRequested((sessionId, options) => {
      void this.setPageZoom(sessionId, options).catch((error) =>
        this.log.caught('Failed to zoom browser page', error)
      )
    })
    this.releaseChanged = options.pages.onChanged((sessionId, committedUrl) => {
      // 新 guest 的初始空白导航不代表用户离开正在请求的站点。
      if (
        !options.pages.get(sessionId) ||
        (committedUrl === 'about:blank' && this.runtime.getTurnContextSnapshot(sessionId))
      )
        this.clearSite(sessionId)
      this.notify(this.siteListeners, (listener) => listener(sessionId))
    })
    this.userScripts = new BrowserUserScriptService(this.runtime, options.userScriptsPath)
  }

  public getSite(sessionId: string): Nullable<BrowserSiteContext> {
    return this.available ? toNullable(this.sites.get(sessionId)) : null
  }

  public async enterSite(
    sessionId: string,
    url: string,
    present = false
  ): Promise<BrowserSiteContext> {
    this.assertAvailable()
    if (!present) {
      this.openingLinks.delete(sessionId)
      return this.navigateSite(sessionId, url, false)
    }
    const previous = this.openingLinks.get(sessionId)
    if (previous?.url === url) return previous.pending
    const pending = this.navigateSite(sessionId, url, true)
    this.openingLinks.set(sessionId, { url, pending })
    try {
      return await pending
    } finally {
      if (this.openingLinks.get(sessionId)?.pending === pending) this.openingLinks.delete(sessionId)
    }
  }

  private async navigateSite(
    sessionId: string,
    url: string,
    present: boolean
  ): Promise<BrowserSiteContext> {
    const site = this.resolveSite(sessionId, url)
    const { signal } = this.lifetime
    // 显示窗口只等本地壳，远端响应慢或失败时用户仍能看到加载状态并操作窗口。
    if (present) await this.checked(this.options.pages.show(sessionId, signal))
    await this.checked(this.runtime.openPage(sessionId, site, signal))
    const currentSite = this.getSite(sessionId) ?? site
    if (this.options.pages.get(sessionId)?.visible)
      await this.checked(this.runtime.showPage(sessionId, currentSite, signal))
    return this.getSite(sessionId) ?? site
  }

  private resolveSite(sessionId: string, url: string): BrowserSiteContext {
    this.assertAvailable()
    const address = browserAddress.resolveSearchOrNavigationInput(url, this.options.searchEngine())
    if (!address)
      throw userFacingError('VALIDATION', '浏览器工作区的网址不能为空。', {
        key: 'errors.browserWorkspace.urlRequired',
      })
    return this.recordSite(sessionId, address)
  }

  public async leaveSite(sessionId: string): Promise<void> {
    if (!this.available) return
    this.openingLinks.delete(sessionId)
    await this.runtime.closeSession(sessionId)
    if (!this.available) return
    await this.options.pages.close(sessionId)
    this.externalSessions.delete(sessionId)
    this.clearSite(sessionId)
  }

  public async showSessionWindow(sessionId: string): Promise<DesktopBrowserSessionState> {
    this.assertAvailable()
    await this.checked(this.options.pages.show(sessionId, this.lifetime.signal))
    return this.focusSessionPage(sessionId)
  }

  public async toggleSessionWindow(sessionId: string): Promise<DesktopBrowserSessionState> {
    this.assertAvailable()
    const shown = await this.checked(this.options.pages.toggle(sessionId, this.lifetime.signal))
    if (shown && this.options.pages.get(sessionId)?.visible) return this.focusSessionPage(sessionId)
    return this.getSessionState(sessionId)
  }

  private async focusSessionPage(sessionId: string): Promise<DesktopBrowserSessionState> {
    const site = this.getSite(sessionId)
    if (site) await this.runtime.showPage(sessionId, site, this.lifetime.signal)
    return this.getSessionState(sessionId)
  }

  public showPanelWindow(sessionId: string, panel: DesktopBrowserPanel): Promise<void> {
    this.assertAvailable()
    return this.checked(this.options.pages.showPanel(sessionId, panel, this.lifetime.signal))
  }

  public getSessionState(sessionId: string): DesktopBrowserSessionState {
    this.assertAvailable()
    const page = this.options.pages.get(sessionId)
    const contents = page?.webContents
    const site = this.getSite(sessionId)
    const snapshot = this.runtime.getTurnContextSnapshot(sessionId)
    const url = contents?.getURL()
    const failure = snapshot?.lastNavigationError
    return {
      site,
      url: site ? (url && url !== 'about:blank' ? url : site.url) : '',
      title: site ? (contents?.getTitle() ?? '') : '',
      visible: page?.visible ?? false,
      loading: contents?.isLoading() ?? false,
      canGoBack: contents?.navigationHistory.canGoBack() ?? false,
      canGoForward: contents?.navigationHistory.canGoForward() ?? false,
      // HTTP 响应有可交互的站点正文；仅网络加载失败使用宿主错误页。
      error: site && failure && failure.errorCode < 0 ? failure.errorDescription : null,
      viewport: snapshot?.viewport ?? null,
      zoomFactor: contents?.getZoomFactor() ?? 1,
    }
  }

  /** 返回首页只导航同一原生页面；模型离开站点仍使用 leaveSite 的释放语义。 */
  public async openHome(sessionId: string): Promise<DesktopBrowserSessionState> {
    this.assertAvailable()
    const contents = await this.checked(this.options.pages.ensure(sessionId))
    await contents.loadURL('about:blank')
    this.clearSite(sessionId)
    return this.getSessionState(sessionId)
  }

  public setViewport(
    sessionId: string,
    options: BrowserViewportOptions
  ): Promise<BrowserViewportResult> {
    return this.checked(
      this.runtime.setViewport(
        sessionId,
        this.requireSite(sessionId),
        options,
        this.lifetime.signal
      )
    )
  }

  public async setPageZoom(
    sessionId: string,
    options: BrowserPageZoomOptions,
    signal = this.lifetime.signal
  ): Promise<BrowserPageZoomResult> {
    signal.throwIfAborted()
    const result = await this.checked(
      this.runtime.setPageZoom(sessionId, this.requireSite(sessionId), options, signal),
      signal
    )
    this.notify(this.siteListeners, (listener) => listener(sessionId))
    return result
  }

  public captureScreenshot(
    sessionId: string,
    options: BrowserCaptureScreenshotOptions
  ): Promise<BrowserScreenshotArtifact> {
    return this.checked(
      this.runtime.captureScreenshot(
        sessionId,
        this.requireSite(sessionId),
        options,
        this.lifetime.signal
      )
    )
  }

  public manageUserScripts(
    sessionId: string,
    request: BrowserUserScriptManageRequest
  ): Promise<BrowserUserScriptMutationResult> {
    return this.checked(
      this.userScripts.manage(
        sessionId,
        this.requireSite(sessionId),
        request,
        'user',
        this.lifetime.signal
      )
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
    this.assertAvailable()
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
    this.assertAvailable()
    stamped.sort((left, right) => right.modifiedAt - left.modifiedAt)
    return {
      browserContext: site,
      artifacts: stamped.slice(
        0,
        clampBrowserWorkspaceLimit(limit, BrowserWorkspaceLimits.artifacts)
      ),
    }
  }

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
    const target = path.trim()
    if (!target)
      throw userFacingError('VALIDATION', '浏览器工作区的文件路径不能为空。', {
        key: 'errors.browserWorkspace.pathRequired',
      })
    return this.checked(
      createBrowserSiteWorkspaceFileAccess(this.requireSite(sessionId)).readWorkspacePath(
        target,
        1,
        undefined,
        clampBrowserWorkspaceLimit(maxChars, BrowserWorkspaceLimits.previewChars)
      )
    )
  }

  /** 手动导航交给当前页面的原生历史；模型操作仍走运行时端口。 */
  public async navigatePage(request: DesktopBrowserPageNavigationRequest): Promise<void> {
    this.assertAvailable()
    if (request.action === 'goto') {
      await this.enterSite(request.sessionId, request.url ?? '')
      return
    }
    const contents = await this.checked(this.options.pages.ensure(request.sessionId))
    const history = contents.navigationHistory
    if (request.action === 'back' && history.canGoBack()) history.goBack()
    else if (request.action === 'forward' && history.canGoForward()) history.goForward()
    else if (request.action === 'reload') contents.reload()
  }

  public conversation(sessionId: string): ConversationBrowser {
    // 一个运行只自动唤起一次。用户在此之后隐藏窗口，除显式显示外继续使用同一页面。
    let presented: Promise<void> | undefined
    return this.resource(sessionId, 'internal', (signal) => {
      signal.throwIfAborted()
      return (presented ??= this.presentOnFirstUse(sessionId, signal).catch((error: unknown) => {
        presented = undefined
        throw error
      }))
    })
  }

  public externalConversation(sessionId: string): ConversationBrowser {
    return {
      ...this.resource(sessionId, 'external'),
      close: async () => {
        if (this.externalSessions.has(sessionId)) await this.leaveSite(sessionId)
      },
    }
  }

  private async presentOnFirstUse(sessionId: string, signal: AbortSignal): Promise<void> {
    this.assertAvailable()
    signal.throwIfAborted()
    const { pages } = this.options
    if (pages.get(sessionId)?.visible) return
    await this.checked(pages.show(sessionId, signal), signal)
    if (pages.get(sessionId)?.visible)
      await this.runtime.showPage(sessionId, this.requireSite(sessionId), signal)
  }

  private resource(
    sessionId: string,
    kind: 'internal' | 'external',
    present?: (signal: AbortSignal) => Promise<void>
  ): ConversationBrowser {
    return {
      available: () => this.available,
      port: (signal) =>
        this.port(sessionId, featureRequestSignal(this.lifetime.signal, signal), kind, present),
      environment: (): Readonly<Record<string, string>> => {
        if (!this.available) return {}
        const site = this.sites.get(sessionId)
        if (kind === 'external' && !site) return {}
        const page = describeBrowserPage(
          toNullable(site?.url),
          this.runtime.getTurnContextSnapshot(sessionId)
        )
        return kind === 'internal' ? { browser: page } : { externalBrowser: page }
      },
    }
  }

  public onSiteChanged(listener: SiteChangedListener): () => void {
    this.siteListeners.add(listener)
    return () => this.siteListeners.delete(listener)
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

  public close(): Promise<void> {
    return (this.closing ??= this.dispose())
  }

  private async dispose(): Promise<void> {
    this.lifetime.abort(new AppError('UNAVAILABLE', 'Browser Feature is unavailable.'))
    this.siteListeners.clear()
    this.captureFreezeListeners.clear()
    this.settleCaptureFreezes(() => true)
    this.sites.clear()
    this.externalSessions.clear()
    this.releaseHidden()
    this.releaseZoom()
    this.releaseChanged()
    try {
      this.runtime.dispose()
    } finally {
      await this.options.pages.closeAll()
    }
  }

  private get available(): boolean {
    return !this.lifetime.signal.aborted && this.options.isAvailable()
  }

  private assertAvailable(): void {
    if (!this.available) throw new AppError('UNAVAILABLE', 'Browser Feature is unavailable.')
  }

  private async checked<T>(operation: Promise<T>, signal = this.lifetime.signal): Promise<T> {
    const value = await operation
    this.assertAvailable()
    signal.throwIfAborted()
    return value
  }

  /**
   * 模型用的空间端口：会话已经绑好，站点在每次调用时现读，模型进出站点后下一次调用就落在新站点上。
   * 取消信号是这一次调用的。
   */
  private port(
    sessionId: string,
    signal: AbortSignal,
    kind: 'internal' | 'external',
    present?: (signal: AbortSignal) => Promise<void>
  ): BrowserSpacePort {
    const runtime = this.runtime
    // 没进站点时以拒绝交出去：端口的方法约定返回 Promise。
    const withSite = async <T>(run: (site: BrowserSiteContext) => Promise<T>): Promise<T> => {
      signal.throwIfAborted()
      return this.checked(run(this.requireSite(sessionId)), signal)
    }
    const interact = <T>(run: (site: BrowserSiteContext) => Promise<T>): Promise<T> =>
      withSite(async () => {
        await present?.(signal)
        signal.throwIfAborted()
        return run(this.requireSite(sessionId))
      })
    return {
      isActive: () => !!this.getSite(sessionId),
      getContext: () => this.getSite(sessionId),
      enterSite: async (url) => {
        signal.throwIfAborted()
        const context = this.resolveSite(sessionId, url)
        if (kind === 'external' && !runtime.hasExternalPage(sessionId)) {
          this.externalSessions.add(sessionId)
          await this.checked(
            runtime.launchExternalBrowserPage(sessionId, context, {}, signal),
            signal
          )
        } else await this.checked(runtime.openPage(sessionId, context, signal), signal)
        await present?.(signal)
        this.assertAvailable()
        return this.sites.get(sessionId) ?? context
      },
      leaveSite: async () => {
        this.assertAvailable()
        signal.throwIfAborted()
        await this.checked(this.leaveSite(sessionId), signal)
      },
      showPage: () =>
        withSite(async (site) => {
          if (kind === 'internal') {
            await this.checked(this.options.pages.show(sessionId, signal), signal)
            await present?.(signal)
          }
          signal.throwIfAborted()
          return runtime.showPage(sessionId, site, signal)
        }),
      inspectPage: (options) =>
        withSite((site) => runtime.inspectPage(sessionId, site, options, signal)),
      captureScreenshot: (options) =>
        withSite((site) => runtime.captureScreenshot(sessionId, site, options, signal)),
      performTargetAction: (options) =>
        interact((site) => runtime.performTargetAction(sessionId, site, options, signal)),
      navigatePage: (options) =>
        interact((site) => runtime.navigatePage(sessionId, site, options, signal)),
      getPageDiagnostics: (options) =>
        withSite((site) => runtime.getPageDiagnostics(sessionId, site, options, signal)),
      insertText: (options) =>
        interact((site) => runtime.insertText(sessionId, site, options, signal)),
      pressKey: (options) => interact((site) => runtime.pressKey(sessionId, site, options, signal)),
      keyDown: (input) => interact((site) => runtime.keyDown(sessionId, site, input, signal)),
      keyUp: (input) => interact((site) => runtime.keyUp(sessionId, site, input, signal)),
      moveMouse: (options) =>
        interact((site) => runtime.moveMouse(sessionId, site, options, signal)),
      mouseDown: (input) => interact((site) => runtime.mouseDown(sessionId, site, input, signal)),
      mouseUp: (input) => interact((site) => runtime.mouseUp(sessionId, site, input, signal)),
      mouseWheel: (input) => interact((site) => runtime.mouseWheel(sessionId, site, input, signal)),
      clickCoordinates: (options) =>
        interact((site) => runtime.clickCoordinates(sessionId, site, options, signal)),
      dragTargets: (options) =>
        interact((site) => runtime.dragTargets(sessionId, site, options, signal)),
      waitForPage: (options) =>
        withSite((site) => runtime.waitForPage(sessionId, site, options, signal)),
      setPageZoom: (options) => this.setPageZoom(sessionId, options, signal),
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
        interact((site) => runtime.uploadFile(sessionId, site, options, signal)),
      fetchResource: (options) =>
        withSite((site) => runtime.fetchResource(sessionId, site, options, signal)),
      exportPagePdf: (options) =>
        withSite((site) => runtime.exportPagePdf(sessionId, site, options, signal)),
      listFrames: () => withSite((site) => runtime.listFrames(sessionId, site, signal)),
      evaluateScript: (options) =>
        interact((site) => runtime.evaluateScript(sessionId, site, options, signal)),
      sendProtocolCommand: (command) =>
        withSite((site) => runtime.sendProtocolCommand(sessionId, site, command, signal)),
      readProtocolEvents: (query) =>
        withSite((site) => runtime.readProtocolEvents(sessionId, site, query, signal)),
      resetProtocolSession: () =>
        withSite((site) => runtime.resetProtocolSession(sessionId, site, signal)),
      getPageState: () => withSite((site) => runtime.getPageState(sessionId, site, signal)),
      // 管脚本只读站点上下文，不要求页面已经挂载。
      manageUserScripts: (request) =>
        withSite((site) => this.userScripts.manage(sessionId, site, request, 'agent', signal)),
    }
  }

  /**
   * 记下会话的站点：地址跟着页面，工作区根按站点分格（同站点内导航不换根）。
   */
  private recordSite(sessionId: string, url: string): BrowserSiteContext {
    const site = { url, workspaceRoot: this.options.siteWorkspacePath(url) }
    this.sites.set(sessionId, site)
    this.notify(this.siteListeners, (listener) => listener(sessionId))
    return site
  }

  private clearSite(sessionId: string): void {
    if (!this.sites.delete(sessionId)) return
    this.notify(this.siteListeners, (listener) => listener(sessionId))
  }

  private requireSite(sessionId: string): BrowserSiteContext {
    this.assertAvailable()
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
    if (!frame) {
      this.settleCaptureFreezes((pending) => pending.sessionId === sessionId)
    }
    const event = { sessionId, freezeId: randomUUID(), frame }
    if (
      !frame ||
      !this.options.pages.get(sessionId)?.visible ||
      this.captureFreezeListeners.size === 0
    ) {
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
