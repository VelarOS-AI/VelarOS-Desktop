import type { BrowserInspectPageOptions, BrowserSiteContext } from '@shared/types'
import type { WorkspaceDomainService, WorkspaceRootService } from '../../domain/workspace'
import type { ToolBrowserRuntimeApi } from '../../tools/ToolTypes'
import { BrowserWorkspaceArtifactManager, buildBrowserPageSnapshotName } from './BrowserWorkspaceArtifactManager'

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

  private async captureIfCurrent(sessionId: string, url: string, generation: number): Promise<void> {
    if (this.generations.get(sessionId) !== generation) {
      return
    }

    const context = this.workspaceRootService.enterBrowserSiteContext(sessionId, url)

    try {
      const inspection = await this.browserRuntime.inspectPage(sessionId, context, this.inspectOptions)
      const latestContext = this.workspaceRootService.enterBrowserSiteContext(sessionId, inspection.url)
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
      this.log.warn('auto browser page snapshot failed', {
        sessionId,
        url,
        error: error instanceof Error ? error.message : String(error),
      })
    }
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
