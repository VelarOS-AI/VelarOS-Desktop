import electron from 'electron'
import { mkdir, writeFile } from 'fs/promises'
import { dirname, isAbsolute, relative, resolve, sep } from 'path'
import { AppError } from '@shared/error'
import type {
  BrowserCaptureScreenshotOptions,
  BrowserInspectPageOptions,
  BrowserPageInspection,
  BrowserScreenshotArtifact,
  BrowserSiteContext,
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

class ElectronBrowserRuntime implements ToolBrowserRuntimeApi {
  private readonly sessions = new Map<string, BrowserSession>()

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

  private ensureSession(sessionId: string): BrowserSession {
    const existing = this.sessions.get(sessionId)
    if (existing && !existing.window.isDestroyed()) {
      return existing
    }

    const window = new electron.BrowserWindow({
      show: false,
      width: DEFAULT_VIEWPORT.width,
      height: DEFAULT_VIEWPORT.height,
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

    window.on('closed', () => {
      if (this.sessions.get(sessionId)?.window === window) {
        this.sessions.delete(sessionId)
      }
    })
    this.sessions.set(sessionId, session)
    return session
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

  private buildInspectionScript(args: {
    includeHtml: boolean
    maxTextChars: number
    maxHtmlChars: number
  }): string {
    return `(() => {
      const normalize = (value) => String(value || '').replace(/\\s+/g, ' ').trim()
      const truncate = (value, max) => {
        const text = String(value || '')
        return {
          value: text.length > max ? text.slice(0, max) : text,
          truncated: text.length > max,
        }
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
        .map((node) => ({
          text: normalize(node.textContent || node.getAttribute('aria-label') || node.getAttribute('title')),
          href: node.href,
        }))
        .filter((entry) => entry.href)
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
