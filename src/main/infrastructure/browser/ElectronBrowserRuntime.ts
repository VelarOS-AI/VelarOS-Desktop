import electron from 'electron'
import { mkdir, writeFile } from 'fs/promises'
import { dirname, isAbsolute, resolve } from 'path'
import { AppError } from '@shared/error'
import {
  getRelativePathInsideRoot,
  toPortableRelativePath,
} from '@shared/utils/PathContainmentHelper'
import type {
  BrowserCaptureScreenshotOptions,
  BrowserClickCoordinatesOptions,
  BrowserClickCoordinatesResult,
  BrowserElementQueryOptions,
  BrowserElementQueryResult,
  BrowserEvaluateScriptOptions,
  BrowserEvaluateScriptResult,
  BrowserInspectPageOptions,
  BrowserNavigationHistoryRestore,
  BrowserPageDiagnostics,
  BrowserPageDiagnosticsOptions,
  BrowserPageInspection,
  BrowserPageNavigationOptions,
  BrowserPageNavigationResult,
  BrowserPageScrollOptions,
  BrowserPageScrollResult,
  BrowserPageStorageOptions,
  BrowserPageStorageResult,
  BrowserMoveMouseOptions,
  BrowserMoveMouseResult,
  BrowserPressKeyOptions,
  BrowserPressKeyResult,
  BrowserTypeTextOptions,
  BrowserTypeTextResult,
  BrowserViewportOptions,
  BrowserViewportResult,
  BrowserWaitForSelectorOptions,
  BrowserWaitForSelectorResult,
  BrowserPageWindowState,
  BrowserScreenshotArtifact,
  BrowserSiteContext,
  BrowserTargetActionOptions,
  BrowserTargetActionResult,
} from '@shared/types'
import type { ToolBrowserRuntimeApi } from '../../tools/ToolTypes'
import { BrowserDiagnosticsRecorder } from './BrowserDiagnosticsRecorder'
import { BrowserPageScriptBuilder } from './BrowserPageScriptBuilder'
import { BrowserPageWaiter } from './BrowserPageWaiter'
import { BrowserSessionManager } from './BrowserSessionManager'
import {
  DEFAULT_BROWSER_VIEWPORT,
  type BrowserSession,
  type ElectronBrowserRuntimeOptions,
} from './BrowserRuntimeTypes'
import { BrowserSessionActionQueue } from './BrowserSessionActionQueue'

const BrowserExplicitSchemePattern = /^[a-z][a-z0-9+.-]*:\/\//i
const BrowserLocalAddressPattern = /^(?:localhost|127(?:\.\d{1,3}){3}|\[?::1\]?)(?::|\/|$)/i

class ElectronBrowserRuntime implements ToolBrowserRuntimeApi {
  private readonly actionQueue = new BrowserSessionActionQueue()
  private readonly diagnostics = new BrowserDiagnosticsRecorder()
  private readonly pageWaiter = new BrowserPageWaiter()
  private readonly scripts = new BrowserPageScriptBuilder()
  private readonly sessionManager: BrowserSessionManager

  constructor(options: ElectronBrowserRuntimeOptions = {}) {
    this.sessionManager = new BrowserSessionManager({
      callbacks: options,
      diagnostics: this.diagnostics,
      pageWaiter: this.pageWaiter,
      normalizeUrl: (rawUrl) => this.normalizeUrl(rawUrl),
    })
  }

  setOptions(options: ElectronBrowserRuntimeOptions): void {
    this.sessionManager.setCallbacks(options)
  }

  // B1: 轻量页面状态查询（只读，走 runReadOnly）
  async getPageState(
    sessionId: string,
    context: BrowserSiteContext,
    abortSignal?: AbortSignal
  ): Promise<{
    url: string
    title: string
    loadState: 'loaded' | 'error' | 'unknown'
    lastNavigationError: {
      url: string
      errorCode: number
      errorDescription: string
      failedAt: number
    } | null
  }> {
    return this.actionQueue.runReadOnly(sessionId, async () => {
      abortSignal?.throwIfAborted()
      const session = this.sessionManager.getSession(sessionId)
      if (!session) throw new AppError('NOT_FOUND', `浏览器会话不存在：${sessionId}`)
      const wc = session.webContents
      const url = this.getLoadedPageUrl(session) ?? session.url ?? ''
      const title = wc.getTitle() || ''
      const loadState = session.lastNavigationError ? 'error' : url ? 'loaded' : 'unknown'
      return { url, title, loadState, lastNavigationError: session.lastNavigationError ?? null }
    })
  }

  async openPage(
    sessionId: string,
    context: BrowserSiteContext,
    abortSignal?: AbortSignal
  ): Promise<void> {
    await this.actionQueue.run(sessionId, async () => {
      await this.ensureContextPageUnlocked(sessionId, context, abortSignal)
    })
  }

  async showPage(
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

  async presentPage(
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
      await this.restoreNavigationHistory(embeddedWebContents, navigationHistory, abortSignal)
      const session = await this.ensureContextPageUnlocked(sessionId, context, abortSignal)
      session.visible = true

      return this.buildWindowState(session)
    })
  }

  async hideSession(sessionId: string): Promise<BrowserPageWindowState> {
    return this.actionQueue.run(sessionId, async () => {
      const session = this.sessionManager.getSession(sessionId)

      if (!session || session.webContents.isDestroyed()) {
        return {
          active: false,
          visible: false,
          url: null,
          title: null,
          canGoBack: false,
          canGoForward: false,
        }
      }

      session.visible = false
      return this.buildWindowState(session)
    })
  }

  async closeSession(sessionId: string): Promise<void> {
    await this.actionQueue.run(sessionId, async () => {
      this.sessionManager.closeSession(sessionId)
    })
    this.actionQueue.clear(sessionId)
  }

  dispose(): void {
    this.actionQueue.clearAll()
    this.sessionManager.dispose()
  }

  async inspectPage(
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
          options.waitForNetworkIdle === true ? 500 : options.waitForNetworkIdle
        )
      }
      const maxTextChars = options.maxTextChars ?? 20_000
      const maxHtmlChars = options.maxHtmlChars ?? 30_000
      const maxElements = options.maxElements ?? 80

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

  async captureScreenshot(
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserCaptureScreenshotOptions = {},
    abortSignal?: AbortSignal
  ): Promise<BrowserScreenshotArtifact> {
    return this.actionQueue.run(sessionId, async () => {
      abortSignal?.throwIfAborted()
      const session = await this.getLivePageSessionUnlocked(sessionId, abortSignal)

      const image = await session.webContents.capturePage()
      const imageSize = image.getSize()
      const bytes = image.toPNG()
      const artifactPath = this.resolveScreenshotPath(context.workspaceRoot, options.path)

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
      }
    })
  }

  async performTargetAction(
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

      if (actionResult.matched && options.action === 'click') {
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

  async navigatePage(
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
        const targetUrl = this.normalizeUrl(options.url)
        if (previousUrl === targetUrl) {
          return this.buildNavigationResult(session, options.action, false)
        }

        try {
          await this.probeUrlLoad(targetUrl, abortSignal)
          await this.pageWaiter.loadUrl(session.webContents, targetUrl, abortSignal)
        } catch (error) {
          if (!session.webContents.isDestroyed()) {
            session.url = previousCommittedUrl ?? this.getLoadedPageUrl(session) ?? session.url
          }

          throw error
        }
        navigated = true
      } else if (options.action === 'reload') {
        session.webContents.reload()
        await this.pageWaiter.waitForNavigationToSettle(session.webContents, abortSignal)
        navigated = true
      } else if (options.action === 'back') {
        navigated = session.webContents.navigationHistory.canGoBack()
        if (navigated) {
          session.webContents.navigationHistory.goBack()
          await this.pageWaiter.waitForNavigationToSettle(session.webContents, abortSignal)
        }
      } else if (options.action === 'forward') {
        navigated = session.webContents.navigationHistory.canGoForward()
        if (navigated) {
          session.webContents.navigationHistory.goForward()
          await this.pageWaiter.waitForNavigationToSettle(session.webContents, abortSignal)
        }
      }

      const finalUrl = this.resolveCurrentPageUrl(session, context.url)
      session.url = finalUrl
      this.sessionManager.syncSessionSiteContext(sessionId, finalUrl)

      return this.buildNavigationResult(session, options.action, navigated)
    })
  }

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

  async scrollPage(
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserPageScrollOptions = {},
    abortSignal?: AbortSignal
  ): Promise<BrowserPageScrollResult> {
    return this.actionQueue.run(sessionId, async () => {
      abortSignal?.throwIfAborted()
      const session = await this.getLivePageSessionUnlocked(sessionId, abortSignal)

      return session.webContents.executeJavaScript(
        this.scripts.buildScrollScript(options),
        true
      ) as Promise<BrowserPageScrollResult>
    })
  }

  async queryElements(
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserElementQueryOptions,
    abortSignal?: AbortSignal
  ): Promise<BrowserElementQueryResult> {
    return this.actionQueue.run(sessionId, async () => {
      abortSignal?.throwIfAborted()
      const session = await this.getLivePageSessionUnlocked(sessionId, abortSignal)

      return session.webContents.executeJavaScript(
        this.scripts.buildElementQueryScript(options),
        true
      ) as Promise<BrowserElementQueryResult>
    })
  }

  async getPageDiagnostics(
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

      if (options.clear === true) {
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

  async typeText(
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

  async pressKey(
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
        } as Electron.KeyboardInputEvent)
        session.webContents.sendInputEvent({
          type: 'keyUp',
          keyCode: options.key,
          modifiers,
        } as Electron.KeyboardInputEvent)
      }

      if (options.waitForNavigation === true) {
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

  async clickCoordinates(
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserClickCoordinatesOptions,
    abortSignal?: AbortSignal
  ): Promise<BrowserClickCoordinatesResult> {
    return this.actionQueue.run(sessionId, async () => {
      abortSignal?.throwIfAborted()
      const session = await this.getLivePageSessionUnlocked(sessionId, abortSignal)
      const x = this.clampInteger(options.x, 0, 10_000, 0)
      const y = this.clampInteger(options.y, 0, 10_000, 0)
      const button = options.button ?? 'left'
      const clickCount = this.clampInteger(options.clickCount, 1, 5, 1)

      await this.updateVirtualPointer(session, x, y, false)
      session.webContents.sendInputEvent({
        type: 'mouseMove',
        x,
        y,
        button,
        clickCount,
      } as Electron.MouseInputEvent)
      await this.updateVirtualPointer(session, x, y, true)
      session.webContents.sendInputEvent({
        type: 'mouseDown',
        x,
        y,
        button,
        clickCount,
      } as Electron.MouseInputEvent)
      session.webContents.sendInputEvent({
        type: 'mouseUp',
        x,
        y,
        button,
        clickCount,
      } as Electron.MouseInputEvent)
      await this.updateVirtualPointer(session, x, y, false)

      if (options.waitForNavigation !== false) {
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

  async moveMouse(
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserMoveMouseOptions,
    abortSignal?: AbortSignal
  ): Promise<BrowserMoveMouseResult> {
    return this.actionQueue.run(sessionId, async () => {
      abortSignal?.throwIfAborted()
      const session = await this.getLivePageSessionUnlocked(sessionId, abortSignal)
      const x = this.clampInteger(options.x, 0, 10_000, 0)
      const y = this.clampInteger(options.y, 0, 10_000, 0)

      await this.updateVirtualPointer(session, x, y, false)
      session.webContents.sendInputEvent({
        type: 'mouseMove',
        x,
        y,
        button: 'left',
        clickCount: 1,
      } as Electron.MouseInputEvent)

      return {
        url: this.resolveCurrentPageUrl(session, context.url),
        x,
        y,
        capturedAt: Date.now(),
      }
    })
  }

  async waitForSelector(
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

  async setViewport(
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

      return {
        url: this.resolveCurrentPageUrl(session, context.url),
        width,
        height,
        capturedAt: Date.now(),
      }
    })
  }

  async readPageStorage(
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

  async evaluateScript(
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

  private async getLivePageSessionUnlocked(
    sessionId: string,
    abortSignal?: AbortSignal
  ): Promise<BrowserSession> {
    abortSignal?.throwIfAborted()
    const session = await this.sessionManager.waitForSession(sessionId)
    session.url = this.getLoadedPageUrl(session) ?? session.url
    return session
  }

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

    await this.pageWaiter.loadUrl(session.webContents, url, abortSignal)
    session.url = this.getLoadedPageUrl(session) ?? url
    return session
  }

  private buildWindowState(session: BrowserSession): BrowserPageWindowState {
    if (session.webContents.isDestroyed()) {
      return {
        active: false,
        visible: false,
        url: null,
        title: null,
        canGoBack: false,
        canGoForward: false,
      }
    }

    return {
      active: true,
      visible: session.visible,
      url: this.getLoadedPageUrl(session) ?? session.url,
      title: session.webContents.getTitle() || null,
      canGoBack: session.webContents.navigationHistory.canGoBack(),
      canGoForward: session.webContents.navigationHistory.canGoForward(),
    }
  }

  private async restoreNavigationHistory(
    webContents: Electron.WebContents,
    navigationHistory?: BrowserNavigationHistoryRestore,
    abortSignal?: AbortSignal
  ): Promise<void> {
    abortSignal?.throwIfAborted()
    if (
      !navigationHistory?.entries.length ||
      webContents.isDestroyed() ||
      !this.isPlaceholderUrl(webContents.getURL())
    ) {
      return
    }

    const entries = navigationHistory.entries
      .map((entry): Electron.NavigationEntry | null => {
        try {
          return {
            url: this.normalizeUrl(entry.url),
            title: entry.title ?? '',
            pageState: entry.pageState ?? undefined,
          }
        } catch {
          return null
        }
      })
      .filter((entry): entry is Electron.NavigationEntry => !!entry)

    if (entries.length < 2) {
      return
    }

    const index = this.clampInteger(
      navigationHistory.index,
      0,
      entries.length - 1,
      entries.length - 1
    )

    try {
      await webContents.navigationHistory.restore({ entries, index })
    } catch {
      // History restore is a convenience; normal loading below remains the fallback.
    }
  }

  private async updateVirtualPointer(
    session: BrowserSession,
    x: number,
    y: number,
    pressed: boolean
  ): Promise<void> {
    if (session.webContents.isDestroyed()) {
      return
    }

    try {
      await session.webContents.executeJavaScript(
        this.buildVirtualPointerScript(x, y, pressed),
        true
      )
    } catch {
      // The input event should still go through even when the page cannot render an overlay.
    }
  }

  private buildVirtualPointerScript(x: number, y: number, pressed: boolean): string {
    return `(() => {
  const pointerId = '__velaros_virtual_pointer__';
  const pulseId = '__velaros_virtual_pointer_pulse__';
  let pointer = document.getElementById(pointerId);
  if (!pointer) {
    pointer = document.createElement('div');
    pointer.id = pointerId;
    pointer.setAttribute('aria-hidden', 'true');
    pointer.innerHTML = '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M4 3L4.7 19L9.2 14.6L12.1 21L15 19.7L12.1 13.3L18.4 13.2L4 3Z" fill="white" stroke="#0f172a" stroke-width="1.7" stroke-linejoin="round"/></svg><span id="' + pulseId + '"></span>';
    Object.assign(pointer.style, {
      position: 'fixed',
      left: '0',
      top: '0',
      width: '24px',
      height: '24px',
      zIndex: '2147483647',
      pointerEvents: 'none',
      opacity: '0.96',
      transformOrigin: '4px 4px',
      transition: 'transform 110ms ease, opacity 110ms ease',
      filter: 'drop-shadow(0 2px 3px rgba(15, 23, 42, 0.32))'
    });
    const pulse = pointer.querySelector('#' + pulseId);
    Object.assign(pulse.style, {
      position: 'absolute',
      left: '-7px',
      top: '-7px',
      width: '22px',
      height: '22px',
      borderRadius: '999px',
      background: 'rgba(37, 99, 235, 0.26)',
      opacity: '0',
      transform: 'scale(0.85)',
      transition: 'opacity 100ms ease, transform 120ms ease'
    });
    (document.body || document.documentElement).appendChild(pointer);
  }
  const pulse = pointer.querySelector('#' + pulseId);
  pointer.style.transform = 'translate(${x}px, ${y}px) scale(${pressed ? '0.92' : '1'})';
  pointer.dataset.x = '${x}';
  pointer.dataset.y = '${y}';
  pointer.dataset.pressed = '${pressed ? 'true' : 'false'}';
  if (pulse) {
    pulse.style.opacity = '${pressed ? '1' : '0'}';
    pulse.style.transform = '${pressed ? 'scale(1.55)' : 'scale(0.85)'}';
  }
  return true;
})()`
  }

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
      canGoBack: session.webContents.navigationHistory.canGoBack(),
      canGoForward: session.webContents.navigationHistory.canGoForward(),
      capturedAt: Date.now(),
    }
  }

  private getLoadedPageUrl(session: BrowserSession): string | null {
    const currentUrl = session.webContents.getURL()
    if (!currentUrl || this.isPlaceholderUrl(currentUrl)) {
      return null
    }

    try {
      return this.normalizeUrl(currentUrl)
    } catch {
      return currentUrl
    }
  }

  private getKnownSessionUrl(session: BrowserSession): string | null {
    if (!session.url || this.isPlaceholderUrl(session.url)) {
      return null
    }

    try {
      return this.normalizeUrl(session.url)
    } catch {
      return session.url
    }
  }

  private isWebContentsLoading(webContents: Electron.WebContents): boolean {
    try {
      return !webContents.isDestroyed() && webContents.isLoading()
    } catch {
      return false
    }
  }

  private resolveCurrentPageUrl(session: BrowserSession, fallbackUrl: string): string {
    return this.getLoadedPageUrl(session) ?? session.url ?? fallbackUrl
  }

  private isPlaceholderUrl(url: string | null | undefined): boolean {
    return (
      url === 'about:blank' ||
      url === 'about:srcdoc' ||
      (!!url && url.startsWith('chrome-error://'))
    )
  }

  private focusWebContents(session: BrowserSession): void {
    try {
      if (!session.webContents.isDestroyed()) {
        session.webContents.focus()
      }
    } catch {
      // Embedded webview focus is best-effort.
    }
  }

  private clampInteger(
    value: number | undefined,
    min: number,
    max: number,
    fallback: number
  ): number {
    if (!Number.isFinite(value)) {
      return fallback
    }

    return Math.min(Math.max(Math.round(value as number), min), max)
  }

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
      throw new AppError('PERMISSION', '截图路径不能离开当前浏览器工作区。')
    }

    return {
      path: resolvedPath,
      relativePath: toPortableRelativePath(pathFromRoot),
    }
  }

  private normalizeUrl(rawUrl: string): string {
    const value = rawUrl.trim()
    const candidate = BrowserExplicitSchemePattern.test(value)
      ? value
      : `${BrowserLocalAddressPattern.test(value) ? 'http' : 'https'}://${value}`

    try {
      return new URL(candidate).toString()
    } catch (error) {
      throw new AppError('VALIDATION', `无效的浏览器 URL：${rawUrl}`, error)
    }
  }
}

export { ElectronBrowserRuntime }
