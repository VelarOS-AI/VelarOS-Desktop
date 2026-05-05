import type { BrowserInspectPageOptions, BrowserSiteContext } from '@shared/types'
import { AppError } from '@shared/error'
import type { WorkspaceDomainService, WorkspaceRootService } from '../../domain/workspace'
import type { ToolBrowserRuntimeApi } from '../../tools/ToolTypes'
import { BrowserWorkspaceArtifactManager, buildBrowserPageSnapshotName } from './BrowserWorkspaceArtifactManager'

const BrowserExplicitSchemePattern = /^[a-z][a-z0-9+.-]*:\/\//i
const BrowserLocalAddressPattern = /^(?:localhost|127(?:\.\d{1,3}){3}|\[?::1\]?)(?::|\/|$)/i

interface BrowserWorkspaceAutoSnapshotServiceOptions {
  debounceMs?: number
  inspectOptions?: BrowserInspectPageOptions
}

class BrowserWorkspaceAutoSnapshotService {
  private readonly log = Log.tag('BrowserWorkspaceAutoSnapshotService')
  private readonly debounceMs: number
  private readonly inspectOptions: BrowserInspectPageOptions
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>()
  private readonly generations = new Map<string, number>()

  constructor(
    private readonly workspaceRootService: WorkspaceRootService,
    private readonly workspaceDomainService: WorkspaceDomainService,
    private readonly browserRuntime: ToolBrowserRuntimeApi,
    options: BrowserWorkspaceAutoSnapshotServiceOptions = {}
  ) {
    // 150ms debounce: 足够吸收快速跳转抖动，同时保证 did-finish-load 后快速拿到最新页面状态
    this.debounceMs = options.debounceMs ?? 150
    this.inspectOptions = options.inspectOptions ?? {
      maxTextChars: 20_000,
      includeHtml: false,
      maxHtmlChars: 30_000,
      maxElements: 80,
    }
  }

  schedule(sessionId: string, url: string): void {
    const nextGeneration = (this.generations.get(sessionId) ?? 0) + 1
    this.generations.set(sessionId, nextGeneration)
    this.clearTimer(sessionId)

    const timer = setTimeout(() => {
      this.timers.delete(sessionId)
      void this.captureIfCurrent(sessionId, url, nextGeneration)
    }, this.debounceMs)

    this.timers.set(sessionId, timer)
  }

  clearSession(sessionId: string): void {
    this.clearTimer(sessionId)
    this.generations.delete(sessionId)
  }

  dispose(): void {
    for (const sessionId of this.timers.keys()) {
      this.clearTimer(sessionId)
    }
    this.generations.clear()
  }

  private async captureIfCurrent(
    sessionId: string,
    url: string,
    generation: number
  ): Promise<void> {
    const context = this.getCurrentSnapshotContext(sessionId, [url], generation)
    if (!context) {
      return
    }

    try {
      const inspection = await this.browserRuntime.inspectPage(
        sessionId,
        context,
        this.inspectOptions
      )
      if (!this.getCurrentSnapshotContext(sessionId, [url, inspection.url], generation)) {
        return
      }

      const latestContext = this.getCurrentSnapshotContext(
        sessionId,
        [url, inspection.url],
        generation
      )
      if (!latestContext) {
        return
      }

      const artifactManager = this.createArtifactManager(sessionId, latestContext)
      const snapshot = await artifactManager.savePageSnapshot({
        context: latestContext,
        inspection,
        name: buildBrowserPageSnapshotName(inspection.url, inspection.title),
        overwrite: true,
      })
      await artifactManager.saveRecipeSkeleton({
        context: latestContext,
        inspection,
        sourceSnapshotPath: snapshot.artifact.relativePath,
        overwrite: true,
      })
    } catch (error) {
      if (this.isStaleSnapshotError(error)) {
        return
      }

      this.log.warn('auto browser page snapshot failed', {
        sessionId,
        url,
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }

  private getCurrentSnapshotContext(
    sessionId: string,
    urls: string[],
    generation: number
  ): BrowserSiteContext | null {
    if (this.generations.get(sessionId) !== generation) {
      return null
    }

    const context = this.workspaceRootService.getBrowserSiteContext(sessionId)
    if (!context) {
      return null
    }

    const currentUrl = this.normalizeComparableUrl(context.url)
    return urls.some((url) => currentUrl === this.normalizeComparableUrl(url)) ? context : null
  }

  private normalizeComparableUrl(url: string): string {
    const value = url.trim()
    const candidate = BrowserExplicitSchemePattern.test(value)
      ? value
      : `${BrowserLocalAddressPattern.test(value) ? 'http' : 'https'}://${value}`

    try {
      const parsedUrl = new URL(candidate)
      if (this.isLocalBrowserUrl(parsedUrl)) {
        const localUrl = `local://${parsedUrl.host.toLowerCase()}${parsedUrl.pathname}`
        return `${localUrl}${parsedUrl.search}${parsedUrl.hash}`
      }

      return parsedUrl.toString()
    } catch {
      return value
    }
  }

  private isLocalBrowserUrl(url: URL): boolean {
    return (
      url.hostname === 'localhost' ||
      url.hostname === '127.0.0.1' ||
      url.hostname === '::1' ||
      url.hostname === '[::1]'
    )
  }

  private isStaleSnapshotError(error: unknown): boolean {
    const appError = AppError.from(error)
    return (
      appError.code === 'EXECUTION_ABORTED' ||
      appError.code === 'NOT_FOUND' ||
      appError.context.errorCode === -3 ||
      /\bERR_ABORTED\b|\(-3\)|浏览器页面运行时已释放|内嵌浏览器页面还没有准备好/.test(
        appError.message
      )
    )
  }

  private createArtifactManager(
    sessionId: string,
    context: BrowserSiteContext
  ): BrowserWorkspaceArtifactManager {
    const runInBrowserWorkspace = <T>(action: () => Promise<T>): Promise<T> =>
      this.workspaceRootService.runWithBrowserWorkspace(sessionId, context.url, action)

    return new BrowserWorkspaceArtifactManager({
      readFile: (path, startLine, endLine, maxChars) =>
        runInBrowserWorkspace(() =>
          this.workspaceDomainService.readFile(path, startLine, endLine, maxChars)
        ),
      writeFile: (path, content, options) =>
        runInBrowserWorkspace(() => this.workspaceDomainService.writeFile(path, content, options)),
      listFiles: (options) =>
        runInBrowserWorkspace(() => this.workspaceDomainService.listFiles(options)),
    })
  }

  private clearTimer(sessionId: string): void {
    const timer = this.timers.get(sessionId)
    if (timer) {
      clearTimeout(timer)
      this.timers.delete(sessionId)
    }
  }
}

export { BrowserWorkspaceAutoSnapshotService }
