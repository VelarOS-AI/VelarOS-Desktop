import {
  BrowserWorkspaceArtifactManager,
  buildBrowserPageSnapshotName,
} from '@velaros/browser-runtime'
import { type TimerLease, TimerScope } from '@velaros/core/utils/TimerScope'

import { AppError } from '@shared/error'
import type { BrowserInspectPageOptions, BrowserSiteContext } from '@shared/types'

import type { ToolBrowserRuntimeApi } from './tools/ToolTypes'
import type { WorkspaceDomainService, WorkspaceRootService } from './workspace/domain'

/** 判断 URL 是否显式包含协议。 */
const BrowserExplicitSchemePattern = /^[a-z][a-z0-9+.-]*:\/\//i
/** 识别本地开发地址，用于 local:// 归一化比较。 */
const BrowserLocalAddressPattern = /^(?:localhost|127(?:\.\d{1,3}){3}|\[?::1\]?)(?::|\/|$)/i

/** 自动快照服务配置。 */
interface BrowserAutoSnapshotOptions {
  debounceMs?: number
  inspectOptions?: BrowserInspectPageOptions
}

/**
 * 浏览器工作区自动快照服务。
 *
 * 页面 ready 后延迟检查当前页面，保存 page snapshot 和 recipe skeleton；
 * generation 用来避免旧导航的异步快照写入新页面的工作区。
 */
class BrowserAutoSnapshotService {
  private readonly log = Log.tag('BrowserAutoSnapshotService')
  private readonly debounceMs: number
  private readonly inspectOptions: BrowserInspectPageOptions
  /** 每个 session 的 debounce timer。 */
  private readonly timers = new TimerScope({ name: 'BrowserAutoSnapshotService' })
  private readonly pendingSnapshots = new Map<string, TimerLease>()
  /** 每次 schedule 递增，用于识别过期快照任务。 */
  private readonly generations = new Map<string, number>()

  constructor(
    private readonly workspaceRootService: WorkspaceRootService,
    private readonly workspaceDomainService: WorkspaceDomainService,
    private readonly browserRuntime: ToolBrowserRuntimeApi,
    options: BrowserAutoSnapshotOptions = {}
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

  /** 安排一次页面自动快照。 */
  public schedule(sessionId: string, url: string): void {
    const nextGeneration = (this.generations.get(sessionId) ?? 0) + 1
    this.generations.set(sessionId, nextGeneration)
    this.clearTimer(sessionId)

    const timer = this.timers.after(this.debounceMs, () => {
      this.pendingSnapshots.delete(sessionId)
      void this.captureIfCurrent(sessionId, url, nextGeneration)
    })

    this.pendingSnapshots.set(sessionId, timer)
  }

  /** 清理某个 session 的自动快照状态。 */
  public clearSession(sessionId: string): void {
    this.clearTimer(sessionId)
    this.generations.delete(sessionId)
  }

  /** 释放全部 timer。 */
  public dispose(): void {
    this.timers.dispose()
    this.pendingSnapshots.clear()
    this.generations.clear()
  }

  /** 如果任务仍对应当前 URL 和 generation，则执行快照。 */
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
        // inspect 过程中页面跳转了，丢弃本次结果。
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

  /** 判断 session 当前 site context 是否仍匹配本次快照任务。 */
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

  /** URL 比较用规范化：本地地址统一成 local://，避免 http/host 细节导致误判。 */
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
    } catch (error) {
      this.log.debug('failed to normalize browser snapshot URL; keeping raw value', {
        url,
        error: AppError.from(error).message,
      })
      return value
    }
  }

  /** 判断是否是本地浏览器 URL。 */
  private isLocalBrowserUrl(url: URL): boolean {
    return (
      url.hostname === 'localhost' ||
      url.hostname === '127.0.0.1' ||
      url.hostname === '::1' ||
      url.hostname === '[::1]'
    )
  }

  /** 过期任务/页面未就绪类错误不需要报警。 */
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

  /** 在当前 browser workspace 中创建 artifact manager。 */
  private createArtifactManager(
    sessionId: string,
    context: BrowserSiteContext
  ): BrowserWorkspaceArtifactManager {
    const runInBrowserWorkspace = <T>(action: () => Promise<T>): Promise<T> =>
      this.workspaceRootService.runWithBrowserWorkspace(sessionId, context.url, action)

    return new BrowserWorkspaceArtifactManager({
      readFile: (path, startLine, endLine, maxChars) =>
        runInBrowserWorkspace(() =>
          this.workspaceDomainService.readFile(path, startLine, endLine, maxChars, sessionId)
        ),
      writeFile: (path, content, options) =>
        runInBrowserWorkspace(() =>
          this.workspaceDomainService.writeFile(path, content, options, sessionId)
        ),
      listFiles: (options) =>
        runInBrowserWorkspace(() => this.workspaceDomainService.listFiles(options)),
    })
  }

  /** 清除指定 session 的 debounce timer。 */
  private clearTimer(sessionId: string): void {
    const timer = this.pendingSnapshots.get(sessionId)
    if (timer) {
      timer.cancel()
      this.pendingSnapshots.delete(sessionId)
    }
  }
}

export { BrowserAutoSnapshotService }
