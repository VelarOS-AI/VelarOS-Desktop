import electron from 'electron'
import { mkdir, writeFile } from 'fs/promises'
import { dirname, isAbsolute, relative, resolve, sep } from 'path'
import { AppError } from '@shared/error'
import type {
  BrowserCaptureScreenshotOptions,
  BrowserClickCoordinatesOptions,
  BrowserClickCoordinatesResult,
  BrowserElementQueryOptions,
  BrowserElementQueryResult,
  BrowserEvaluateScriptOptions,
  BrowserEvaluateScriptResult,
  BrowserInspectPageOptions,
  BrowserPageDiagnostics,
  BrowserPageDiagnosticsOptions,
  BrowserPageBounds,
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
      const wc = session.window.webContents
      const url = wc.getURL() || session.url || ''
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
      await this.openPageUnlocked(sessionId, context, abortSignal)
    })
  }

  async showPage(
    sessionId: string,
    context: BrowserSiteContext,
    abortSignal?: AbortSignal
  ): Promise<BrowserPageWindowState> {
    return this.actionQueue.run(sessionId, async () => {
      abortSignal?.throwIfAborted()
      const session = await this.openPageUnlocked(sessionId, context, abortSignal)

      if (!session.window.isVisible()) {
        session.window.show()
      }
      session.window.focus()

      return this.buildWindowState(session)
    })
  }

  async presentPage(
    sessionId: string,
    context: BrowserSiteContext,
    parentWindow: electron.BrowserWindow,
    bounds: BrowserPageBounds,
    abortSignal?: AbortSignal
  ): Promise<BrowserPageWindowState> {
    return this.actionQueue.run(sessionId, async () => {
      abortSignal?.throwIfAborted()
      const session = await this.openPageUnlocked(sessionId, context, abortSignal)

      if (!parentWindow.isDestroyed()) {
        session.window.setParentWindow(parentWindow)
        session.window.setBounds(this.resolveChildWindowBounds(parentWindow, bounds))
      }
      if (!session.window.isVisible()) {
        session.window.showInactive()
      }

      return this.buildWindowState(session)
    })
  }

  async hideSession(sessionId: string): Promise<BrowserPageWindowState> {
    return this.actionQueue.run(sessionId, async () => {
      const session = this.sessionManager.getSession(sessionId)

      if (!session || session.window.isDestroyed()) {
        return {
          active: false,
          visible: false,
          url: null,
          title: null,
          canGoBack: false,
          canGoForward: false,
        }
      }

      session.window.hide()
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
    // E2: inspectPage 是只读操作，走 runReadOnly 不阻塞写队列
    return this.actionQueue.runReadOnly(sessionId, async () => {
      abortSignal?.throwIfAborted()
      const session = await this.openPageUnlocked(sessionId, context, abortSignal)
      // E1: network idle 等待 — SPA 渲染完成后再抓取，避免拿到旧内容
      if (options.waitForNetworkIdle) {
        await this.pageWaiter.waitForNetworkIdle(
          session.window,
          options.waitForNetworkIdle === true ? 500 : options.waitForNetworkIdle
        )
      }
      const maxTextChars = options.maxTextChars ?? 20_000
      const maxHtmlChars = options.maxHtmlChars ?? 30_000
      const maxElements = options.maxElements ?? 80

      return session.window.webContents.executeJavaScript(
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

  // E2: 只读操作 (inspectPage) 走 runReadOnly 提升并发
  async captureScreenshot(
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserCaptureScreenshotOptions = {},
    abortSignal?: AbortSignal
  ): Promise<BrowserScreenshotArtifact> {
    return this.actionQueue.run(sessionId, async () => {
      abortSignal?.throwIfAborted()
      const session = await this.openPageUnlocked(sessionId, context, abortSignal)
      const viewport = this.resolveViewport(options)
      session.window.setContentSize(viewport.width, viewport.height)

      const image = await session.window.webContents.capturePage()
      const bytes = image.toPNG()
      const artifactPath = this.resolveScreenshotPath(context.workspaceRoot, options.path)

      await mkdir(dirname(artifactPath.path), { recursive: true })
      await writeFile(artifactPath.path, bytes)

      return {
        url: session.window.webContents.getURL() || context.url,
        path: artifactPath.path,
        relativePath: artifactPath.relativePath,
        width: viewport.width,
        height: viewport.height,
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
      const session = await this.openPageUnlocked(sessionId, context, abortSignal)
      const actionResult = (await session.window.webContents.executeJavaScript(
        this.scripts.buildTargetActionScript(options),
        true
      )) as BrowserTargetActionResult

      if (actionResult.matched && options.action === 'click') {
        await this.pageWaiter.waitForTargetActionToSettle(session.window, abortSignal)
      }

      const finalUrl = session.window.webContents.getURL() || actionResult.url || context.url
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
      const session = await this.openPageUnlocked(sessionId, context, abortSignal)
      let navigated = false

      if (options.action === 'goto') {
        if (!options.url?.trim()) {
          throw new AppError('VALIDATION', 'goto 导航必须提供 URL。')
        }

        await this.pageWaiter.loadUrl(session.window, this.normalizeUrl(options.url), abortSignal)
        navigated = true
      } else if (options.action === 'reload') {
        session.window.webContents.reload()
        await this.pageWaiter.waitForNavigationToSettle(session.window, abortSignal)
        navigated = true
      } else if (options.action === 'back') {
        navigated = session.window.webContents.canGoBack()
        if (navigated) {
          session.window.webContents.goBack()
          await this.pageWaiter.waitForNavigationToSettle(session.window, abortSignal)
        }
      } else if (options.action === 'forward') {
        navigated = session.window.webContents.canGoForward()
        if (navigated) {
          session.window.webContents.goForward()
          await this.pageWaiter.waitForNavigationToSettle(session.window, abortSignal)
        }
      }

      const finalUrl = session.window.webContents.getURL() || session.url || context.url
      session.url = finalUrl
      this.sessionManager.syncSessionSiteContext(sessionId, finalUrl)

      return this.buildNavigationResult(session, options.action, navigated)
    })
  }

  async scrollPage(
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserPageScrollOptions = {},
    abortSignal?: AbortSignal
  ): Promise<BrowserPageScrollResult> {
    return this.actionQueue.run(sessionId, async () => {
      abortSignal?.throwIfAborted()
      const session = await this.openPageUnlocked(sessionId, context, abortSignal)

      return session.window.webContents.executeJavaScript(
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
      const session = await this.openPageUnlocked(sessionId, context, abortSignal)

      return session.window.webContents.executeJavaScript(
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
      const session = await this.openPageUnlocked(sessionId, context, abortSignal)
      const limit = this.clampInteger(options.limit, 1, this.diagnostics.maxEntries, 100)
      const entries = session.diagnostics.slice(-limit)

      if (options.clear === true) {
        session.diagnostics = []
      }

      return {
        url: session.window.webContents.getURL() || session.url || context.url,
        title: session.window.webContents.getTitle() || null,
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
      const session = await this.openPageUnlocked(sessionId, context, abortSignal)

      await session.window.webContents.insertText(options.text)

      return {
        url: session.window.webContents.getURL() || session.url || context.url,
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
      const session = await this.openPageUnlocked(sessionId, context, abortSignal)
      const repeat = this.clampInteger(options.repeat, 1, 50, 1)
      const modifiers = options.modifiers ?? []

      for (let index = 0; index < repeat; index += 1) {
        abortSignal?.throwIfAborted()
        session.window.webContents.sendInputEvent({
          type: 'keyDown',
          keyCode: options.key,
          modifiers,
        } as Electron.KeyboardInputEvent)
        session.window.webContents.sendInputEvent({
          type: 'keyUp',
          keyCode: options.key,
          modifiers,
        } as Electron.KeyboardInputEvent)
      }

      if (options.waitForNavigation === true) {
        await this.pageWaiter.waitForTargetActionToSettle(session.window, abortSignal)
      }

      const finalUrl = session.window.webContents.getURL() || session.url || context.url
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
      const session = await this.openPageUnlocked(sessionId, context, abortSignal)
      const x = this.clampInteger(options.x, 0, 10_000, 0)
      const y = this.clampInteger(options.y, 0, 10_000, 0)
      const button = options.button ?? 'left'
      const clickCount = this.clampInteger(options.clickCount, 1, 5, 1)

      await this.updateVirtualPointer(session, x, y, false)
      session.window.webContents.sendInputEvent({
        type: 'mouseMove',
        x,
        y,
        button,
        clickCount,
      } as Electron.MouseInputEvent)
      await this.updateVirtualPointer(session, x, y, true)
      session.window.webContents.sendInputEvent({
        type: 'mouseDown',
        x,
        y,
        button,
        clickCount,
      } as Electron.MouseInputEvent)
      session.window.webContents.sendInputEvent({
        type: 'mouseUp',
        x,
        y,
        button,
        clickCount,
      } as Electron.MouseInputEvent)
      await this.updateVirtualPointer(session, x, y, false)

      if (options.waitForNavigation !== false) {
        await this.pageWaiter.waitForTargetActionToSettle(session.window, abortSignal)
      }

      const finalUrl = session.window.webContents.getURL() || session.url || context.url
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
      const session = await this.openPageUnlocked(sessionId, context, abortSignal)
      const x = this.clampInteger(options.x, 0, 10_000, 0)
      const y = this.clampInteger(options.y, 0, 10_000, 0)

      await this.updateVirtualPointer(session, x, y, false)
      session.window.webContents.sendInputEvent({
        type: 'mouseMove',
        x,
        y,
        button: 'left',
        clickCount: 1,
      } as Electron.MouseInputEvent)

      return {
        url: session.window.webContents.getURL() || session.url || context.url,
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
      const session = await this.openPageUnlocked(sessionId, context, abortSignal)

      return session.window.webContents.executeJavaScript(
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
      const session = await this.openPageUnlocked(sessionId, context, abortSignal)
      const width = this.clampInteger(options.width, 320, 3840, DEFAULT_BROWSER_VIEWPORT.width)
      const height = this.clampInteger(options.height, 240, 2160, DEFAULT_BROWSER_VIEWPORT.height)

      session.window.setContentSize(width, height)

      return {
        url: session.window.webContents.getURL() || session.url || context.url,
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
      const session = await this.openPageUnlocked(sessionId, context, abortSignal)

      return session.window.webContents.executeJavaScript(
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
      const session = await this.openPageUnlocked(sessionId, context, abortSignal)

      return session.window.webContents.executeJavaScript(
        this.scripts.buildEvaluateScript(options),
        true
      ) as Promise<BrowserEvaluateScriptResult>
    })
  }

  private async openPageUnlocked(
    sessionId: string,
    context: BrowserSiteContext,
    abortSignal?: AbortSignal
  ): Promise<BrowserSession> {
    abortSignal?.throwIfAborted()
    const session = this.sessionManager.ensureSession(sessionId)
    const url = this.normalizeUrl(context.url)

    if (session.url === url) {
      return session
    }

    await this.pageWaiter.loadUrl(session.window, url, abortSignal)
    session.url = session.window.webContents.getURL() || url
    return session
  }

  private buildWindowState(session: BrowserSession): BrowserPageWindowState {
    if (session.window.isDestroyed()) {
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
      visible: session.window.isVisible(),
      url: session.window.webContents.getURL() || session.url,
      title: session.window.webContents.getTitle() || null,
      canGoBack: session.window.webContents.canGoBack(),
      canGoForward: session.window.webContents.canGoForward(),
    }
  }

  private async updateVirtualPointer(
    session: BrowserSession,
    x: number,
    y: number,
    pressed: boolean
  ): Promise<void> {
    if (session.window.isDestroyed()) {
      return
    }

    try {
      await session.window.webContents.executeJavaScript(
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
      url: session.window.webContents.getURL() || session.url || '',
      title: session.window.webContents.getTitle() || null,
      canGoBack: session.window.webContents.canGoBack(),
      canGoForward: session.window.webContents.canGoForward(),
      capturedAt: Date.now(),
    }
  }

  private resolveChildWindowBounds(
    parentWindow: electron.BrowserWindow,
    bounds: BrowserPageBounds
  ): Electron.Rectangle {
    const contentBounds = parentWindow.getContentBounds()

    return {
      x: Math.round(contentBounds.x + Math.max(0, bounds.x)),
      y: Math.round(contentBounds.y + Math.max(0, bounds.y)),
      width: Math.max(320, Math.round(bounds.width)),
      height: Math.max(240, Math.round(bounds.height)),
    }
  }

  private resolveViewport(options: BrowserCaptureScreenshotOptions): {
    width: number
    height: number
  } {
    return {
      width: this.clampInteger(options.width, 320, 3840, DEFAULT_BROWSER_VIEWPORT.width),
      height: this.clampInteger(options.height, 240, 2160, DEFAULT_BROWSER_VIEWPORT.height),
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
    const pathFromRoot = relative(resolvedRoot, resolvedPath)

    if (pathFromRoot === '..' || pathFromRoot.startsWith(`..${sep}`)) {
      throw new AppError('PERMISSION', '截图路径不能离开当前浏览器工作区。')
    }

    return {
      path: resolvedPath,
      relativePath: pathFromRoot.split(sep).join('/'),
    }
  }

  private normalizeUrl(rawUrl: string): string {
    const candidate = /^[a-z][a-z0-9+.-]*:/i.test(rawUrl) ? rawUrl : `https://${rawUrl}`

    try {
      return new URL(candidate).toString()
    } catch (error) {
      throw new AppError('VALIDATION', `无效的浏览器 URL：${rawUrl}`, error)
    }
  }
}

export { ElectronBrowserRuntime }
