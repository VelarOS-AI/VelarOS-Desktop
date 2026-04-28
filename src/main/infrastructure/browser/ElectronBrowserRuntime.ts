import electron from 'electron'
import { mkdir, writeFile } from 'fs/promises'
import { dirname, isAbsolute, relative, resolve, sep } from 'path'
import { AppError } from '@shared/error'
import type {
  BrowserCaptureScreenshotOptions,
  BrowserInspectPageOptions,
  BrowserPageBounds,
  BrowserPageInspection,
  BrowserPageWindowState,
  BrowserScreenshotArtifact,
  BrowserSiteContext,
  BrowserTargetActionOptions,
  BrowserTargetActionResult,
} from '@shared/types'
import type { ToolBrowserRuntimeApi } from '../../tools/ToolTypes'

const DEFAULT_VIEWPORT = {
  width: 1365,
  height: 768,
}

interface BrowserSession {
  window: electron.BrowserWindow
  url: string | null
}

interface ElectronBrowserRuntimeOptions {
  onSessionSiteChange?: (sessionId: string, url: string) => void
  onSessionPageReady?: (sessionId: string, url: string) => void
  onSessionClosed?: (sessionId: string) => void
}

class ElectronBrowserRuntime implements ToolBrowserRuntimeApi {
  private readonly sessions = new Map<string, BrowserSession>()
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
    abortSignal?.throwIfAborted()
    const session = this.ensureSession(sessionId)
    const url = this.normalizeUrl(context.url)

    if (session.url === url) {
      return
    }

    await this.loadUrl(session.window, url, abortSignal)
    session.url = session.window.webContents.getURL() || url
  }

  async showPage(
    sessionId: string,
    context: BrowserSiteContext,
    abortSignal?: AbortSignal
  ): Promise<BrowserPageWindowState> {
    abortSignal?.throwIfAborted()
    await this.openPage(sessionId, context, abortSignal)
    const session = this.ensureSession(sessionId)

    if (!session.window.isVisible()) {
      session.window.show()
    }
    session.window.focus()

    return this.buildWindowState(session)
  }

  async presentPage(
    sessionId: string,
    context: BrowserSiteContext,
    parentWindow: electron.BrowserWindow,
    bounds: BrowserPageBounds,
    abortSignal?: AbortSignal
  ): Promise<BrowserPageWindowState> {
    abortSignal?.throwIfAborted()
    await this.openPage(sessionId, context, abortSignal)
    const session = this.ensureSession(sessionId)

    if (!parentWindow.isDestroyed()) {
      session.window.setParentWindow(parentWindow)
      session.window.setBounds(this.resolveChildWindowBounds(parentWindow, bounds))
    }
    if (!session.window.isVisible()) {
      session.window.showInactive()
    }

    return this.buildWindowState(session)
  }

  async hideSession(sessionId: string): Promise<BrowserPageWindowState> {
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
  }

  async closeSession(sessionId: string): Promise<void> {
    const session = this.sessions.get(sessionId)
    if (!session) {
      return
    }

    this.sessions.delete(sessionId)
    this.closeWindow(session.window)
  }

  dispose(): void {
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
    abortSignal?.throwIfAborted()
    await this.openPage(sessionId, context, abortSignal)
    const session = this.ensureSession(sessionId)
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
  }

  async captureScreenshot(
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserCaptureScreenshotOptions = {},
    abortSignal?: AbortSignal
  ): Promise<BrowserScreenshotArtifact> {
    abortSignal?.throwIfAborted()
    await this.openPage(sessionId, context, abortSignal)
    const session = this.ensureSession(sessionId)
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
  }

  async performTargetAction(
    sessionId: string,
    context: BrowserSiteContext,
    options: BrowserTargetActionOptions,
    abortSignal?: AbortSignal
  ): Promise<BrowserTargetActionResult> {
    abortSignal?.throwIfAborted()
    await this.openPage(sessionId, context, abortSignal)
    const session = this.ensureSession(sessionId)
    const actionResult = await session.window.webContents.executeJavaScript(
      this.buildTargetActionScript(options),
      true
    ) as BrowserTargetActionResult

    if (actionResult.matched && options.action === 'click') {
      await this.waitForTargetActionToSettle(session.window, abortSignal)
    }

    const finalUrl = session.window.webContents.getURL() || actionResult.url || context.url
    session.url = finalUrl
    this.syncSessionSiteContext(sessionId, finalUrl)

    return {
      ...actionResult,
      url: finalUrl,
      capturedAt: Date.now(),
    }
  }

  private ensureSession(sessionId: string): BrowserSession {
    const existing = this.sessions.get(sessionId)
    if (existing && !existing.window.isDestroyed()) {
      return existing
    }

    const window = new electron.BrowserWindow({
      show: false,
      width: DEFAULT_VIEWPORT.width,
      height: DEFAULT_VIEWPORT.height,
      frame: false,
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    })
    const session = {
      window,
      url: null,
    }

    window.webContents.setWindowOpenHandler((details) => {
      try {
        void this.loadUrl(window, this.normalizeUrl(details.url)).catch((error) => {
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

  private loadUrl(
    window: electron.BrowserWindow,
    url: string,
    abortSignal?: AbortSignal
  ): Promise<void> {
    return new Promise((resolveLoad, rejectLoad) => {
      const cleanup = () => {
        clearTimeout(timeout)
        window.webContents.off('did-finish-load', handleFinish)
        window.webContents.off('did-fail-load', handleFail)
        abortSignal?.removeEventListener('abort', handleAbort)
      }
      const handleFinish = () => {
        cleanup()
        resolveLoad()
      }
      const handleFail = (
        _event: Electron.Event,
        errorCode: number,
        errorDescription: string
      ) => {
        cleanup()
        rejectLoad(
          new AppError(
            'NETWORK',
            `浏览器页面加载失败：${errorDescription || errorCode}`,
            undefined,
            { url, errorCode }
          )
        )
      }
      const handleAbort = () => {
        cleanup()
        window.webContents.stop()
        rejectLoad(new AppError('EXECUTION_ABORTED', '浏览器页面加载已取消。'))
      }
      const timeout = setTimeout(() => {
        cleanup()
        window.webContents.stop()
        rejectLoad(new AppError('TIMEOUT', `浏览器页面加载超时：${url}`))
      }, 30_000)

      window.webContents.once('did-finish-load', handleFinish)
      window.webContents.once('did-fail-load', handleFail)
      abortSignal?.addEventListener('abort', handleAbort, { once: true })
      window.loadURL(url).catch((error) => {
        cleanup()
        rejectLoad(AppError.from(error))
      })
    })
  }

  private waitForTargetActionToSettle(
    window: electron.BrowserWindow,
    abortSignal?: AbortSignal
  ): Promise<void> {
    return new Promise((resolveWait, rejectWait) => {
      const cleanup = () => {
        clearTimeout(timeout)
        window.webContents.off('did-finish-load', handleFinish)
        window.webContents.off('did-fail-load', handleFail)
        window.webContents.off('did-navigate-in-page', handleInPageNavigate)
        abortSignal?.removeEventListener('abort', handleAbort)
      }
      const settle = () => {
        cleanup()
        resolveWait()
      }
      const handleFinish = () => {
        settle()
      }
      const handleFail = (
        _event: Electron.Event,
        errorCode: number,
        errorDescription: string,
        validatedURL?: string,
        isMainFrame?: boolean
      ) => {
        if (isMainFrame === false) {
          return
        }

        cleanup()
        rejectWait(
          new AppError(
            'NETWORK',
            `浏览器动作后的页面加载失败：${errorDescription || errorCode}`,
            undefined,
            { url: validatedURL, errorCode }
          )
        )
      }
      const handleInPageNavigate = (_event: Electron.Event, _url: string, isMainFrame: boolean) => {
        if (isMainFrame) {
          settle()
        }
      }
      const handleAbort = () => {
        cleanup()
        window.webContents.stop()
        rejectWait(new AppError('EXECUTION_ABORTED', '浏览器动作等待已取消。'))
      }
      const timeout = setTimeout(settle, 1_200)

      window.webContents.once('did-finish-load', handleFinish)
      window.webContents.once('did-fail-load', handleFail)
      window.webContents.once('did-navigate-in-page', handleInPageNavigate)
      abortSignal?.addEventListener('abort', handleAbort, { once: true })
    })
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

  private resolveViewport(options: BrowserCaptureScreenshotOptions): {
    width: number
    height: number
  } {
    return {
      width: this.clampInteger(options.width, 320, 3840, DEFAULT_VIEWPORT.width),
      height: this.clampInteger(options.height, 240, 2160, DEFAULT_VIEWPORT.height),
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
