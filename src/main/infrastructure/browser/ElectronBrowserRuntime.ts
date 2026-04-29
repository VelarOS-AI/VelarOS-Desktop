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
import { BrowserPageWaiter } from './BrowserPageWaiter'
import {
  DEFAULT_BROWSER_VIEWPORT,
  type BrowserSession,
  type ElectronBrowserRuntimeOptions,
} from './BrowserRuntimeTypes'
import { BrowserSessionActionQueue } from './BrowserSessionActionQueue'

class ElectronBrowserRuntime implements ToolBrowserRuntimeApi {
  private readonly sessions = new Map<string, BrowserSession>()
  private readonly actionQueue = new BrowserSessionActionQueue()
  private readonly diagnostics = new BrowserDiagnosticsRecorder()
  private readonly pageWaiter = new BrowserPageWaiter()
  private readonly log = Log.tag('ElectronBrowserRuntime')
  private options: ElectronBrowserRuntimeOptions

  constructor(options: ElectronBrowserRuntimeOptions = {}) {
    this.options = options
  }

  setOptions(options: ElectronBrowserRuntimeOptions): void {
    this.options = options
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
      const session = this.sessions.get(sessionId)

      if (!session || session.window.isDestroyed()) {
        return {
          active: false,
          visible: false,
          url: null,
          title: null,
        }
      }

      session.window.hide()
      return this.buildWindowState(session)
    })
  }

  async closeSession(sessionId: string): Promise<void> {
    await this.actionQueue.run(sessionId, async () => {
      const session = this.sessions.get(sessionId)
      if (!session) {
        return
      }

      this.sessions.delete(sessionId)
      this.closeWindow(session.window)
      this.options.onSessionClosed?.(sessionId)
    })
    this.actionQueue.clear(sessionId)
  }

  dispose(): void {
    this.actionQueue.clearAll()
    const sessions = [...this.sessions.values()]
    this.sessions.clear()

    sessions.forEach((session) => {
      this.closeWindow(session.window)
    })
  }

  async inspectPage(
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserInspectPageOptions = {},
    abortSignal?: AbortSignal
  ): Promise<BrowserPageInspection> {
    return this.actionQueue.run(sessionId, async () => {
      abortSignal?.throwIfAborted()
      const session = await this.openPageUnlocked(sessionId, context, abortSignal)
      const maxTextChars = options.maxTextChars ?? 20_000
      const maxHtmlChars = options.maxHtmlChars ?? 30_000

      return session.window.webContents.executeJavaScript(
        this.buildInspectionScript({
          includeHtml: !!options.includeHtml,
          maxTextChars,
          maxHtmlChars,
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
      const actionResult = await session.window.webContents.executeJavaScript(
        this.buildTargetActionScript(options),
        true
      ) as BrowserTargetActionResult

      if (actionResult.matched && options.action === 'click') {
        await this.pageWaiter.waitForTargetActionToSettle(session.window, abortSignal)
      }

      const finalUrl = session.window.webContents.getURL() || actionResult.url || context.url
      session.url = finalUrl
      this.syncSessionSiteContext(sessionId, finalUrl)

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
      this.syncSessionSiteContext(sessionId, finalUrl)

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
        this.buildScrollScript(options),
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
        this.buildElementQueryScript(options),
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
      this.syncSessionSiteContext(sessionId, finalUrl)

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

      session.window.webContents.sendInputEvent({
        type: 'mouseMove',
        x,
        y,
        button,
        clickCount,
      } as Electron.MouseInputEvent)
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

      if (options.waitForNavigation !== false) {
        await this.pageWaiter.waitForTargetActionToSettle(session.window, abortSignal)
      }

      const finalUrl = session.window.webContents.getURL() || session.url || context.url
      session.url = finalUrl
      this.syncSessionSiteContext(sessionId, finalUrl)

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
        this.buildWaitForSelectorScript(options),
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
        this.buildPageStorageScript(options),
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
        this.buildEvaluateScript(options),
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
    const session = this.ensureSession(sessionId)
    const url = this.normalizeUrl(context.url)

    if (session.url === url) {
      return session
    }

    await this.pageWaiter.loadUrl(session.window, url, abortSignal)
    session.url = session.window.webContents.getURL() || url
    return session
  }

  private ensureSession(sessionId: string): BrowserSession {
    const existing = this.sessions.get(sessionId)
    if (existing && !existing.window.isDestroyed()) {
      return existing
    }

    const window = new electron.BrowserWindow({
      show: false,
      width: DEFAULT_BROWSER_VIEWPORT.width,
      height: DEFAULT_BROWSER_VIEWPORT.height,
      frame: false,
      hasShadow: false,
      roundedCorners: false,
      backgroundColor: '#ffffff',
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    })
    const session = {
      window,
      url: null,
      diagnostics: [],
    }

    window.webContents.setWindowOpenHandler((details) => {
      try {
        void this.pageWaiter.loadUrl(window, this.normalizeUrl(details.url)).catch((error) => {
          this.log.warn('failed to route browser popup into controlled window', {
            sessionId,
            url: details.url,
            error: AppError.from(error).message,
          })
        })
      } catch (error) {
        this.log.warn('failed to normalize browser popup URL', {
          sessionId,
          url: details.url,
          error: AppError.from(error).message,
        })
      }

      return { action: 'deny' }
    })
    window.webContents.on('did-navigate', (_event, url) => {
      this.syncSessionSiteContext(sessionId, url)
    })
    window.webContents.on('did-navigate-in-page', (_event, url, isMainFrame) => {
      if (isMainFrame) {
        this.syncSessionSiteContext(sessionId, url)
        this.notifyPageReady(sessionId, url)
      }
    })
    window.webContents.on('did-finish-load', () => {
      const currentUrl = window.webContents.getURL()
      if (currentUrl) {
        this.notifyPageReady(sessionId, currentUrl)
      }
    })
    window.webContents.on('console-message', (_event, level, message, line, sourceId) => {
      this.diagnostics.record(session, {
        kind: 'console',
        level: this.diagnostics.normalizeConsoleLevel(level),
        message,
        url: sourceId || window.webContents.getURL() || null,
        line: typeof line === 'number' ? line : null,
        column: null,
        code: null,
        capturedAt: Date.now(),
      })
    })
    window.webContents.on(
      'did-fail-load',
      (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
        if (isMainFrame === false) {
          return
        }

        this.diagnostics.record(session, {
          kind: 'load-error',
          level: 'error',
          message: errorDescription || `load failed with code ${errorCode}`,
          url: validatedURL || window.webContents.getURL() || null,
          line: null,
          column: null,
          code: errorCode,
          capturedAt: Date.now(),
        })
      }
    )
    window.webContents.on('render-process-gone', (_event, details) => {
      this.diagnostics.record(session, {
        kind: 'render-process-gone',
        level: 'error',
        message: details.reason,
        url: window.webContents.getURL() || session.url,
        line: null,
        column: null,
        code: details.exitCode,
        capturedAt: Date.now(),
      })
    })

    window.on('closed', () => {
      if (this.sessions.get(sessionId)?.window === window) {
        this.sessions.delete(sessionId)
        this.options.onSessionClosed?.(sessionId)
      }
    })
    this.sessions.set(sessionId, session)
    return session
  }

  private buildWindowState(session: BrowserSession): BrowserPageWindowState {
    if (session.window.isDestroyed()) {
      return {
        active: false,
        visible: false,
        url: null,
        title: null,
      }
    }

    return {
      active: true,
      visible: session.window.isVisible(),
      url: session.window.webContents.getURL() || session.url,
      title: session.window.webContents.getTitle() || null,
    }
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

  private closeWindow(window: electron.BrowserWindow): void {
    if (!window.isDestroyed()) {
      window.close()
    }
  }

  private buildInspectionScript(args: {
    includeHtml: boolean
    maxTextChars: number
    maxHtmlChars: number
  }): string {
    return `(() => {
      const normalize = (value) => String(value || '').replace(/\\s+/g, ' ').trim()
      const escapeCss = (value) => {
        if (window.CSS && typeof window.CSS.escape === 'function') return window.CSS.escape(String(value))
        return String(value).replace(/[^a-zA-Z0-9_-]/g, '\\\\$&')
      }
      const truncate = (value, max) => {
        const text = String(value || '')
        return {
          value: text.length > max ? text.slice(0, max) : text,
          truncated: text.length > max,
        }
      }
      const buildCssPath = (node) => {
        if (!(node instanceof Element)) return null
        const id = node.getAttribute('id')
        if (id) return '#' + escapeCss(id)
        for (const attr of ['data-testid', 'data-test', 'data-qa']) {
          const value = node.getAttribute(attr)
          if (value) return node.tagName.toLowerCase() + '[' + attr + '="' + value.replace(/"/g, '\\\\"') + '"]'
        }
        const name = node.getAttribute('name')
        if (name) return node.tagName.toLowerCase() + '[name="' + name.replace(/"/g, '\\\\"') + '"]'
        const ariaLabel = node.getAttribute('aria-label')
        if (ariaLabel) return node.tagName.toLowerCase() + '[aria-label="' + ariaLabel.replace(/"/g, '\\\\"') + '"]'
        const href = node instanceof HTMLAnchorElement ? node.getAttribute('href') : null
        if (href) return 'a[href="' + href.replace(/"/g, '\\\\"') + '"]'

        const parts = []
        let current = node
        while (current && current instanceof Element && parts.length < 4) {
          const parent = current.parentElement
          const tagName = current.tagName.toLowerCase()
          if (!parent) {
            parts.unshift(tagName)
            break
          }
          const siblings = Array.from(parent.children).filter((child) => child.tagName === current.tagName)
          const index = siblings.indexOf(current) + 1
          parts.unshift(siblings.length > 1 ? tagName + ':nth-of-type(' + index + ')' : tagName)
          current = parent
        }
        return parts.join(' > ') || null
      }
      const buildTarget = (node, role, text) => {
        if (!(node instanceof Element)) return null
        const attributes = {}
        for (const attr of ['id', 'name', 'type', 'href', 'aria-label', 'data-testid', 'data-test', 'data-qa']) {
          const value = node.getAttribute(attr)
          if (value) attributes[attr] = value
        }
        return {
          css: buildCssPath(node),
          role,
          text: text || null,
          name: node.getAttribute('name') || null,
          attributes,
        }
      }
      const inferFormFieldRole = (node) => {
        const tagName = node.tagName.toLowerCase()
        if (tagName === 'select') return 'combobox'
        if (node instanceof HTMLInputElement) {
          const type = normalize(node.type).toLowerCase()
          if (type === 'checkbox') return 'checkbox'
          if (type === 'radio') return 'radio'
        }
        return 'textbox'
      }
      const textResult = truncate(document.body?.innerText || '', ${args.maxTextChars})
      const htmlResult = truncate(document.documentElement?.outerHTML || '', ${args.maxHtmlChars})
      const headings = Array.from(document.querySelectorAll('h1,h2,h3,h4,h5,h6'))
        .slice(0, 40)
        .map((node) => ({
          level: Number(node.tagName.slice(1)),
          text: normalize(node.textContent),
        }))
        .filter((entry) => entry.text)
      const links = Array.from(document.querySelectorAll('a[href]'))
        .slice(0, 80)
        .map((node) => {
          const text = normalize(node.textContent || node.getAttribute('aria-label') || node.getAttribute('title'))
          return {
            text,
            href: node.href,
            target: buildTarget(node, 'link', text),
          }
        })
        .filter((entry) => entry.href)
      const actionNodes = Array.from(
        document.querySelectorAll('button, input[type="button"], input[type="submit"], [role="button"], a[href]')
      )
        .slice(0, 40)
        .map((node) => {
          const tagName = node.tagName.toLowerCase()
          const inputType = node instanceof HTMLInputElement ? normalize(node.type) : ''
          const role =
            tagName === 'a'
              ? 'link'
              : inputType === 'submit'
                ? 'submit'
                : 'button'
          const text = normalize(
            node.textContent
            || node.getAttribute('aria-label')
            || node.getAttribute('title')
            || (node instanceof HTMLInputElement ? node.value : '')
          )
          return {
            text,
            role,
            target: buildTarget(node, role, text),
          }
        })
        .filter((entry) => entry.text)
      const formFields = Array.from(document.querySelectorAll('input, textarea, select'))
        .slice(0, 60)
        .map((node) => {
          const element = node
          const fieldId = element.getAttribute('id')
          const labelText = fieldId
            ? normalize(document.querySelector('label[for="' + escapeCss(fieldId) + '"]')?.textContent)
            : ''
          const ariaLabel = normalize(element.getAttribute('aria-label'))
          const placeholder = normalize(element.getAttribute('placeholder'))
          const name = normalize(element.getAttribute('name'))
          const type = normalize(element.getAttribute('type') || node.tagName.toLowerCase())
          return {
            label: labelText || ariaLabel || placeholder || name || type,
            type: type || 'field',
            name: name || null,
            placeholder: placeholder || null,
            required: element.hasAttribute('required') || element.getAttribute('aria-required') === 'true',
            target: buildTarget(element, inferFormFieldRole(element), labelText || ariaLabel || placeholder || name || type),
          }
        })
        .filter((entry) => entry.label)
      const metaDescription = document.querySelector('meta[name="description"]')?.getAttribute('content') || null
      return {
        url: location.href,
        title: document.title || '',
        metaDescription,
        text: textResult.value,
        textTruncated: textResult.truncated,
        ${args.includeHtml ? 'html: htmlResult.value, htmlTruncated: htmlResult.truncated,' : ''}
        headings,
        links,
        actions: actionNodes,
        formFields,
        capturedAt: Date.now(),
      }
    })()`
  }

  private buildTargetActionScript(options: BrowserTargetActionOptions): string {
    const payload = JSON.stringify({
      action: options.action,
      target: options.target,
      value: options.value ?? '',
    })

    return `(() => {
      const payload = ${payload}
      const normalize = (value) => String(value || '').replace(/\\s+/g, ' ').trim()
      const escapeCss = (value) => {
        if (window.CSS && typeof window.CSS.escape === 'function') return window.CSS.escape(String(value))
        return String(value).replace(/[^a-zA-Z0-9_-]/g, '\\\\$&')
      }
      const quoteAttr = (value) => String(value).replace(/"/g, '\\\\"')
      const tryQuery = (selector) => {
        if (!selector) return null
        try {
          return document.querySelector(selector)
        } catch {
          return null
        }
      }
      const addAttributeSelector = (selectors, tagName, attr, value) => {
        if (!value) return
        selectors.push((tagName || '') + '[' + attr + '="' + quoteAttr(value) + '"]')
      }
      const target = payload.target || {}
      const attributes = target.attributes || {}
      const selectors = []
      if (target.css) selectors.push(target.css)
      if (attributes.id) selectors.push('#' + escapeCss(attributes.id))
      addAttributeSelector(selectors, '', 'data-testid', attributes['data-testid'])
      addAttributeSelector(selectors, '', 'data-test', attributes['data-test'])
      addAttributeSelector(selectors, '', 'data-qa', attributes['data-qa'])
      addAttributeSelector(selectors, '', 'name', attributes.name || target.name)
      addAttributeSelector(selectors, '', 'aria-label', attributes['aria-label'])
      addAttributeSelector(selectors, 'a', 'href', attributes.href)

      let element = null
      let matchedSelector = null
      for (const selector of selectors) {
        element = tryQuery(selector)
        if (element) {
          matchedSelector = selector
          break
        }
      }

      const inferRole = (node) => {
        const explicitRole = normalize(node.getAttribute('role'))
        if (explicitRole) return explicitRole
        const tagName = node.tagName.toLowerCase()
        if (tagName === 'a') return 'link'
        if (tagName === 'button') return 'button'
        if (tagName === 'select') return 'combobox'
        if (tagName === 'textarea') return 'textbox'
        if (tagName === 'input') {
          const type = normalize(node.getAttribute('type')).toLowerCase()
          if (type === 'submit') return 'submit'
          if (type === 'button') return 'button'
          if (type === 'checkbox') return 'checkbox'
          if (type === 'radio') return 'radio'
          return 'textbox'
        }
        return null
      }
      const elementText = (node) => normalize(
        node.textContent
        || node.getAttribute('aria-label')
        || node.getAttribute('title')
        || node.getAttribute('placeholder')
        || node.getAttribute('value')
      )

      if (!element) {
        const targetRole = normalize(target.role)
        const targetText = normalize(target.text)
        const targetName = normalize(target.name || attributes.name)
        const candidates = Array.from(document.querySelectorAll(
          'button,input,textarea,select,a[href],[role="button"],[role="link"]'
        ))
        element = candidates.find((node) => {
          const role = inferRole(node)
          const roleMatches =
            !targetRole
            || role === targetRole
            || (targetRole === 'textbox' && role === 'textbox')
            || (targetRole === 'button' && role === 'submit')
          if (!roleMatches) return false
          if (targetName && normalize(node.getAttribute('name')) === targetName) return true
          if (!targetText) return false
          const text = elementText(node)
          return text === targetText || text.includes(targetText)
        }) || null
      }

      if (!element) {
        return {
          action: payload.action,
          url: location.href,
          matched: false,
          selector: matchedSelector,
          text: null,
          capturedAt: Date.now(),
        }
      }

      const visibleText = elementText(element)
      element.scrollIntoView({ block: 'center', inline: 'center' })

      if (payload.action === 'fill') {
        const value = String(payload.value || '')
        if (element instanceof HTMLInputElement && ['checkbox', 'radio'].includes(element.type.toLowerCase())) {
          const normalizedValue = value.trim().toLowerCase()
          element.focus()
          element.checked = ['true', '1', 'yes', 'y', 'on', 'checked'].includes(normalizedValue)
          element.dispatchEvent(new Event('input', { bubbles: true }))
          element.dispatchEvent(new Event('change', { bubbles: true }))
        } else if (element instanceof HTMLSelectElement) {
          element.focus()
          const optionByText = Array.from(element.options).find((option) => normalize(option.textContent) === value)
          element.value = optionByText?.value ?? value
          element.dispatchEvent(new Event('input', { bubbles: true }))
          element.dispatchEvent(new Event('change', { bubbles: true }))
        } else if ('value' in element) {
          element.focus()
          element.value = value
          element.dispatchEvent(new Event('input', { bubbles: true }))
          element.dispatchEvent(new Event('change', { bubbles: true }))
        } else if (element.isContentEditable) {
          element.focus()
          element.textContent = value
          element.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: value }))
        } else {
          return {
            action: payload.action,
            url: location.href,
            matched: false,
            selector: matchedSelector || target.css || null,
            text: visibleText || null,
            capturedAt: Date.now(),
          }
        }
      } else {
        element.click()
      }

      return {
        action: payload.action,
        url: location.href,
        matched: true,
        selector: matchedSelector || target.css || null,
        text: visibleText || null,
        capturedAt: Date.now(),
      }
    })()`
  }

  private buildScrollScript(options: BrowserPageScrollOptions): string {
    const payload = JSON.stringify({
      direction: options.direction ?? 'down',
      amount: this.clampInteger(options.amount, 1, 5000, 600),
      x: this.clampInteger(options.x, -10000, 10000, 0),
      y: this.clampInteger(options.y, -10000, 10000, 0),
      hasExplicitX: typeof options.x === 'number',
      hasExplicitY: typeof options.y === 'number',
    })

    return `(() => {
      const payload = ${payload}
      const page = document.scrollingElement || document.documentElement || document.body
      const getState = () => {
        const maxScrollX = Math.max(0, (page?.scrollWidth || 0) - window.innerWidth)
        const maxScrollY = Math.max(0, (page?.scrollHeight || 0) - window.innerHeight)
        return {
          url: location.href,
          scrollX: Math.round(window.scrollX || page?.scrollLeft || 0),
          scrollY: Math.round(window.scrollY || page?.scrollTop || 0),
          maxScrollX: Math.round(maxScrollX),
          maxScrollY: Math.round(maxScrollY),
          viewportWidth: Math.round(window.innerWidth),
          viewportHeight: Math.round(window.innerHeight),
          capturedAt: Date.now(),
        }
      }

      if (!page) return getState()

      const amount = Number(payload.amount) || 600
      let left = payload.hasExplicitX ? Number(payload.x) || 0 : 0
      let top = payload.hasExplicitY ? Number(payload.y) || 0 : 0

      if (!payload.hasExplicitX && !payload.hasExplicitY) {
        if (payload.direction === 'up') top = -amount
        else if (payload.direction === 'left') left = -amount
        else if (payload.direction === 'right') left = amount
        else if (payload.direction === 'top') window.scrollTo({ top: 0, left: window.scrollX, behavior: 'auto' })
        else if (payload.direction === 'bottom') window.scrollTo({ top: page.scrollHeight, left: window.scrollX, behavior: 'auto' })
        else top = amount
      }

      if (left || top) {
        window.scrollBy({ left, top, behavior: 'auto' })
      }

      return getState()
    })()`
  }

  private buildElementQueryScript(options: BrowserElementQueryOptions): string {
    const defaultAttributes = [
      'id',
      'class',
      'name',
      'type',
      'href',
      'role',
      'aria-label',
      'data-testid',
      'data-test',
      'data-qa',
      'placeholder',
    ]
    const payload = JSON.stringify({
      selector: options.selector,
      attributes: (options.attributes?.length ? options.attributes : defaultAttributes).slice(0, 20),
      includeHtml: options.includeHtml === true,
      limit: this.clampInteger(options.limit, 1, 100, 50),
      maxTextChars: this.clampInteger(options.maxTextChars, 1, 20000, 2000),
      maxHtmlChars: this.clampInteger(options.maxHtmlChars, 1, 50000, 5000),
    })

    return `(() => {
      const payload = ${payload}
      const normalize = (value) => String(value || '').replace(/\\s+/g, ' ').trim()
      const escapeCss = (value) => {
        if (window.CSS && typeof window.CSS.escape === 'function') return window.CSS.escape(String(value))
        return String(value).replace(/[^a-zA-Z0-9_-]/g, '\\\\$&')
      }
      const truncate = (value, max) => {
        const text = String(value || '')
        return {
          value: text.length > max ? text.slice(0, max) : text,
          truncated: text.length > max,
        }
      }
      const quoteAttr = (value) => String(value).replace(/"/g, '\\\\"')
      const buildCssPath = (node) => {
        if (!(node instanceof Element)) return null
        const id = node.getAttribute('id')
        if (id) return '#' + escapeCss(id)
        for (const attr of ['data-testid', 'data-test', 'data-qa']) {
          const value = node.getAttribute(attr)
          if (value) return node.tagName.toLowerCase() + '[' + attr + '="' + quoteAttr(value) + '"]'
        }
        const name = node.getAttribute('name')
        if (name) return node.tagName.toLowerCase() + '[name="' + quoteAttr(name) + '"]'
        const ariaLabel = node.getAttribute('aria-label')
        if (ariaLabel) return node.tagName.toLowerCase() + '[aria-label="' + quoteAttr(ariaLabel) + '"]'

        const parts = []
        let current = node
        while (current && current instanceof Element && parts.length < 4) {
          const parent = current.parentElement
          const tagName = current.tagName.toLowerCase()
          if (!parent) {
            parts.unshift(tagName)
            break
          }
          const siblings = Array.from(parent.children).filter((child) => child.tagName === current.tagName)
          const index = siblings.indexOf(current) + 1
          parts.unshift(siblings.length > 1 ? tagName + ':nth-of-type(' + index + ')' : tagName)
          current = parent
        }
        return parts.join(' > ') || null
      }
      const inferRole = (node) => {
        const explicitRole = normalize(node.getAttribute('role'))
        if (explicitRole) return explicitRole
        const tagName = node.tagName.toLowerCase()
        if (tagName === 'a') return 'link'
        if (tagName === 'button') return 'button'
        if (tagName === 'select') return 'combobox'
        if (tagName === 'textarea') return 'textbox'
        if (tagName === 'input') {
          const type = normalize(node.getAttribute('type')).toLowerCase()
          if (type === 'submit') return 'submit'
          if (type === 'button') return 'button'
          if (type === 'checkbox') return 'checkbox'
          if (type === 'radio') return 'radio'
          return 'textbox'
        }
        return null
      }
      const buildTarget = (node, text) => {
        if (!(node instanceof Element)) return null
        const attributes = {}
        for (const attr of ['id', 'name', 'type', 'href', 'aria-label', 'data-testid', 'data-test', 'data-qa']) {
          const value = node.getAttribute(attr)
          if (value) attributes[attr] = value
        }
        return {
          css: buildCssPath(node),
          role: inferRole(node),
          text: text || null,
          name: node.getAttribute('name') || null,
          attributes,
        }
      }
      const isVisible = (node) => {
        if (!(node instanceof Element)) return false
        const style = window.getComputedStyle(node)
        const rect = node.getBoundingClientRect()
        return style.display !== 'none'
          && style.visibility !== 'hidden'
          && style.opacity !== '0'
          && rect.width > 0
          && rect.height > 0
      }

      let nodes = []
      try {
        nodes = Array.from(document.querySelectorAll(payload.selector))
      } catch (error) {
        return {
          url: location.href,
          selector: payload.selector,
          selectorError: error instanceof Error ? error.message : String(error),
          count: 0,
          limit: payload.limit,
          elements: [],
          capturedAt: Date.now(),
        }
      }

      const elements = nodes.slice(0, payload.limit).map((node, index) => {
        const textResult = truncate(normalize(node.textContent), payload.maxTextChars)
        const htmlResult = truncate(node.outerHTML || '', payload.maxHtmlChars)
        const attributes = {}
        for (const attr of payload.attributes) {
          const value = node.getAttribute(attr)
          if (value !== null) attributes[attr] = value
        }

        return {
          index,
          tagName: node.tagName.toLowerCase(),
          text: textResult.value,
          textTruncated: textResult.truncated,
          ...(payload.includeHtml ? { html: htmlResult.value, htmlTruncated: htmlResult.truncated } : {}),
          attributes,
          href: node instanceof HTMLAnchorElement || node instanceof HTMLAreaElement ? node.href : null,
          value: 'value' in node ? String(node.value ?? '') : null,
          checked: node instanceof HTMLInputElement && ['checkbox', 'radio'].includes(node.type.toLowerCase()) ? node.checked : null,
          visible: isVisible(node),
          target: buildTarget(node, textResult.value),
        }
      })

      return {
        url: location.href,
        selector: payload.selector,
        selectorError: null,
        count: nodes.length,
        limit: payload.limit,
        elements,
        capturedAt: Date.now(),
      }
    })()`
  }

  private buildWaitForSelectorScript(options: BrowserWaitForSelectorOptions): string {
    const payload = JSON.stringify({
      selector: options.selector,
      visible: options.visible === true,
      timeoutMs: this.clampInteger(options.timeoutMs, 1, 60_000, 5_000),
    })

    return `(() => {
      const payload = ${payload}
      const startedAt = Date.now()
      const normalize = (value) => String(value || '').replace(/\\s+/g, ' ').trim()
      const escapeCss = (value) => {
        if (window.CSS && typeof window.CSS.escape === 'function') return window.CSS.escape(String(value))
        return String(value).replace(/[^a-zA-Z0-9_-]/g, '\\\\$&')
      }
      const quoteAttr = (value) => String(value).replace(/"/g, '\\\\"')
      const buildCssPath = (node) => {
        if (!(node instanceof Element)) return null
        const id = node.getAttribute('id')
        if (id) return '#' + escapeCss(id)
        for (const attr of ['data-testid', 'data-test', 'data-qa']) {
          const value = node.getAttribute(attr)
          if (value) return node.tagName.toLowerCase() + '[' + attr + '="' + quoteAttr(value) + '"]'
        }
        const name = node.getAttribute('name')
        if (name) return node.tagName.toLowerCase() + '[name="' + quoteAttr(name) + '"]'
        const parts = []
        let current = node
        while (current && current instanceof Element && parts.length < 4) {
          const parent = current.parentElement
          const tagName = current.tagName.toLowerCase()
          if (!parent) {
            parts.unshift(tagName)
            break
          }
          const siblings = Array.from(parent.children).filter((child) => child.tagName === current.tagName)
          const index = siblings.indexOf(current) + 1
          parts.unshift(siblings.length > 1 ? tagName + ':nth-of-type(' + index + ')' : tagName)
          current = parent
        }
        return parts.join(' > ') || null
      }
      const inferRole = (node) => {
        const explicitRole = normalize(node.getAttribute('role'))
        if (explicitRole) return explicitRole
        const tagName = node.tagName.toLowerCase()
        if (tagName === 'a') return 'link'
        if (tagName === 'button') return 'button'
        if (tagName === 'select') return 'combobox'
        if (tagName === 'textarea') return 'textbox'
        if (tagName === 'input') {
          const type = normalize(node.getAttribute('type')).toLowerCase()
          if (type === 'submit') return 'submit'
          if (type === 'button') return 'button'
          if (type === 'checkbox') return 'checkbox'
          if (type === 'radio') return 'radio'
          return 'textbox'
        }
        return null
      }
      const isVisible = (node) => {
        if (!(node instanceof Element)) return false
        const style = window.getComputedStyle(node)
        const rect = node.getBoundingClientRect()
        return style.display !== 'none'
          && style.visibility !== 'hidden'
          && style.opacity !== '0'
          && rect.width > 0
          && rect.height > 0
      }
      const buildTarget = (node) => {
        if (!(node instanceof Element)) return null
        const text = normalize(node.textContent || node.getAttribute('aria-label') || node.getAttribute('title') || node.getAttribute('value'))
        const attributes = {}
        for (const attr of ['id', 'name', 'type', 'href', 'aria-label', 'data-testid', 'data-test', 'data-qa']) {
          const value = node.getAttribute(attr)
          if (value) attributes[attr] = value
        }
        return {
          css: buildCssPath(node),
          role: inferRole(node),
          text: text || null,
          name: node.getAttribute('name') || null,
          attributes,
        }
      }
      const inspect = () => {
        let nodes = []
        try {
          nodes = Array.from(document.querySelectorAll(payload.selector))
        } catch {
          nodes = []
        }
        const firstVisible = nodes.find((node) => isVisible(node)) || null
        const first = payload.visible ? firstVisible : nodes[0] || null
        const visible = !!firstVisible
        return {
          matched: payload.visible ? visible : nodes.length > 0,
          visible,
          count: nodes.length,
          target: first ? buildTarget(first) : null,
        }
      }
      const finish = (state) => ({
        url: location.href,
        selector: payload.selector,
        matched: state.matched,
        visible: state.visible,
        count: state.count,
        elapsedMs: Date.now() - startedAt,
        target: state.target,
        capturedAt: Date.now(),
      })
      const initial = inspect()
      if (initial.matched) return finish(initial)

      return new Promise((resolve) => {
        const deadline = startedAt + payload.timeoutMs
        const timer = setInterval(() => {
          const state = inspect()
          if (state.matched || Date.now() >= deadline) {
            clearInterval(timer)
            resolve(finish(state))
          }
        }, 100)
      })
    })()`
  }

  private buildPageStorageScript(options: BrowserPageStorageOptions): string {
    const payload = JSON.stringify({
      includeLocalStorage: options.includeLocalStorage !== false,
      includeSessionStorage: options.includeSessionStorage !== false,
      includeCookies: options.includeCookies === true,
      limit: this.clampInteger(options.limit, 1, 300, 100),
      maxValueChars: this.clampInteger(options.maxValueChars, 1, 50_000, 4_000),
    })

    return `(() => {
      const payload = ${payload}
      const truncate = (value) => {
        const text = String(value || '')
        return {
          value: text.length > payload.maxValueChars ? text.slice(0, payload.maxValueChars) : text,
          valueTruncated: text.length > payload.maxValueChars,
        }
      }
      const readStorage = (storage) => {
        const entries = []
        try {
          for (let index = 0; index < storage.length && entries.length < payload.limit; index += 1) {
            const name = storage.key(index)
            if (!name) continue
            entries.push({
              name,
              ...truncate(storage.getItem(name) || ''),
            })
          }
        } catch (error) {
          entries.push({
            name: '__error__',
            ...truncate(error instanceof Error ? error.message : String(error)),
          })
        }
        return entries
      }
      const readCookies = () => {
        if (!document.cookie) return []
        return document.cookie
          .split(';')
          .map((entry) => entry.trim())
          .filter(Boolean)
          .slice(0, payload.limit)
          .map((entry) => {
            const separator = entry.indexOf('=')
            const name = separator >= 0 ? entry.slice(0, separator) : entry
            const value = separator >= 0 ? entry.slice(separator + 1) : ''
            return {
              name,
              ...truncate(value),
            }
          })
      }

      return {
        url: location.href,
        ...(payload.includeLocalStorage ? { localStorage: readStorage(window.localStorage) } : {}),
        ...(payload.includeSessionStorage ? { sessionStorage: readStorage(window.sessionStorage) } : {}),
        ...(payload.includeCookies ? { cookies: readCookies() } : {}),
        capturedAt: Date.now(),
      }
    })()`
  }

  private buildEvaluateScript(options: BrowserEvaluateScriptOptions): string {
    const payload = JSON.stringify({
      script: options.script,
      mode: options.mode ?? 'expression',
      timeoutMs: this.clampInteger(options.timeoutMs, 1, 30_000, 5_000),
      maxResultChars: this.clampInteger(options.maxResultChars, 1, 200_000, 20_000),
    })

    return `(() => {
      const payload = ${payload}
      const startedAt = Date.now()
      const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor
      const truncateText = (value, max) => {
        const text = String(value || '')
        return {
          text: text.length > max ? text.slice(0, max) : text,
          truncated: text.length > max,
        }
      }
      const describeElement = (node) => {
        if (!(node instanceof Element)) return null
        const attributes = {}
        for (const attr of ['id', 'class', 'name', 'type', 'href', 'role', 'aria-label', 'data-testid', 'data-test', 'data-qa']) {
          const value = node.getAttribute(attr)
          if (value) attributes[attr] = value
        }
        return {
          nodeType: 'Element',
          tagName: node.tagName.toLowerCase(),
          text: String(node.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 500),
          attributes,
        }
      }
      const simplify = (value, depth = 0, seen = new WeakSet()) => {
        if (value === null || value === undefined) return value
        const type = typeof value
        if (type === 'string' || type === 'number' || type === 'boolean') return value
        if (type === 'bigint' || type === 'symbol' || type === 'function') return String(value)
        if (value instanceof Error) {
          return {
            name: value.name,
            message: value.message,
            stack: value.stack || null,
          }
        }
        if (value instanceof Element) return describeElement(value)
        if (value instanceof Node) {
          return {
            nodeType: value.nodeType,
            nodeName: value.nodeName,
            text: String(value.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 500),
          }
        }
        if (depth >= 4) return Object.prototype.toString.call(value)
        if (type === 'object') {
          if (seen.has(value)) return '[Circular]'
          seen.add(value)
          if (Array.isArray(value)) {
            return value.slice(0, 100).map((item) => simplify(item, depth + 1, seen))
          }
          const output = {}
          for (const key of Object.keys(value).slice(0, 100)) {
            try {
              output[key] = simplify(value[key], depth + 1, seen)
            } catch (error) {
              output[key] = error instanceof Error ? error.message : String(error)
            }
          }
          return output
        }
        return String(value)
      }
      const serialize = (value) => {
        const simplified = simplify(value)
        let resultText
        try {
          resultText = JSON.stringify(simplified, null, 2)
        } catch {
          resultText = String(simplified)
        }
        if (resultText === undefined) resultText = 'undefined'
        const truncated = truncateText(resultText, payload.maxResultChars)
        return {
          result: truncated.truncated ? null : simplified,
          resultText: truncated.text,
          resultTruncated: truncated.truncated,
        }
      }
      const run = async () => {
        const source = payload.mode === 'function-body'
          ? payload.script
          : 'return (' + payload.script + ')'
        const fn = new AsyncFunction(source)
        return Promise.race([
          fn.call(window),
          new Promise((_, reject) => {
            setTimeout(() => reject(new Error('browser evaluate timeout after ' + payload.timeoutMs + 'ms')), payload.timeoutMs)
          }),
        ])
      }

      return run()
        .then((value) => {
          const serialized = serialize(value)
          return {
            url: location.href,
            ok: true,
            mode: payload.mode,
            ...serialized,
            error: null,
            durationMs: Date.now() - startedAt,
            capturedAt: Date.now(),
          }
        })
        .catch((error) => {
          const err = error instanceof Error ? error : new Error(String(error))
          const stack = truncateText(err.stack || '', 8000)
          return {
            url: location.href,
            ok: false,
            mode: payload.mode,
            result: null,
            resultText: '',
            resultTruncated: false,
            error: {
              name: err.name || 'Error',
              message: err.message,
              stack: stack.text || null,
            },
            durationMs: Date.now() - startedAt,
            capturedAt: Date.now(),
          }
        })
    })()`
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
      requestedPath?.trim()
      || `artifacts/screenshots/browser-${new Date().toISOString().replace(/[:.]/g, '-')}.png`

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

  private notifyPageReady(sessionId: string, rawUrl: string): void {
    if (!rawUrl) {
      return
    }

    let normalizedUrl = rawUrl
    try {
      normalizedUrl = this.normalizeUrl(rawUrl)
    } catch {
      // Keep the raw URL for non-standard but Electron-valid navigations.
    }

    try {
      this.options.onSessionPageReady?.(sessionId, normalizedUrl)
    } catch (error) {
      this.log.warn('failed to notify browser page ready', {
        sessionId,
        url: normalizedUrl,
        error: AppError.from(error).message,
      })
    }
  }

  private syncSessionSiteContext(sessionId: string, rawUrl: string): void {
    const session = this.sessions.get(sessionId)
    if (!session || !rawUrl) {
      return
    }

    let normalizedUrl = rawUrl
    try {
      normalizedUrl = this.normalizeUrl(rawUrl)
    } catch {
      // Keep the raw URL for non-standard but Electron-valid navigations.
    }

    session.url = normalizedUrl

    try {
      this.options.onSessionSiteChange?.(sessionId, normalizedUrl)
    } catch (error) {
      this.log.warn('failed to sync browser site context', {
        sessionId,
        url: normalizedUrl,
        error: AppError.from(error).message,
      })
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
