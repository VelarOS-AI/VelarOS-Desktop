import { basename } from 'path'
import { AppError } from '@shared/error'
import {
  getRelativePathInsideRoot,
  toPortableRelativePath,
} from '@shared/utils/PathContainmentHelper'
import type {
  BrowserPageNavigationResult,
  BrowserPageWindowState,
  BrowserRecipeSkeletonPreview,
  BrowserScreenshotArtifact,
  BrowserWorkspaceArtifactKind,
  BrowserWorkspaceArtifactListItem,
  BrowserWorkspaceArtifactsOverview,
  SystemBrowserPageNavigationRequest,
  SystemBrowserPagePresentationRequest,
  SystemBrowserScreenshotRequest,
  SystemBrowserSiteRequest,
  SystemOverview,
} from '@shared/types'
import type { ElectronBrowserRuntime } from '../../infrastructure/browser'
import {
  BrowserWorkspaceArtifactDirectoryMap,
  BrowserWorkspaceArtifactManager,
} from '../../infrastructure/browser/BrowserWorkspaceArtifactManager'
import { SystemDomainService } from '../../domain/system'
import { WorkspaceDomainService, WorkspaceRootService } from '../../domain/workspace'
import {
  assertSameBrowserOrigin,
  buildRecipeSkeletonPreview,
  normalizeBrowserRecipePath,
} from './BrowserRecipePreviewHelper'

const BrowserArtifactKindByDirectory = Object.fromEntries(
  Object.entries(BrowserWorkspaceArtifactDirectoryMap).map(([kind, directory]) => [
    directory,
    kind as BrowserWorkspaceArtifactKind,
  ])
) as Record<string, BrowserWorkspaceArtifactKind>

class SystemBrowserService {
  constructor(
    private readonly systemDomainService: SystemDomainService,
    private readonly workspaceRootService: WorkspaceRootService,
    private readonly workspaceDomainService: WorkspaceDomainService,
    private readonly browserRuntime: ElectronBrowserRuntime
  ) {}

  attachBrowserPage(
    request: SystemBrowserPagePresentationRequest
  ): Promise<BrowserPageWindowState> {
    const browserContext = this.getBrowserContext(request.sessionId)
    return this.browserRuntime.presentPage(
      request.sessionId,
      browserContext,
      request.webContentsId,
      request.navigationHistory
    )
  }

  detachBrowserPage(sessionId: string): Promise<BrowserPageWindowState> {
    return this.browserRuntime.hideSession(sessionId)
  }

  navigateBrowserPage(
    request: SystemBrowserPageNavigationRequest
  ): Promise<BrowserPageNavigationResult> {
    const browserContext = this.getBrowserContext(request.sessionId)
    return this.browserRuntime.navigatePage(request.sessionId, browserContext, {
      action: request.action,
      url: request.url,
    })
  }

  enterBrowserSite(request: SystemBrowserSiteRequest): SystemOverview {
    const url = request.url?.trim()
    if (!url) {
      throw new AppError('VALIDATION', '浏览器网站 URL 不能为空。')
    }

    this.workspaceRootService.enterBrowserSiteContext(request.sessionId, url)
    return this.systemDomainService.getOverview(request.sessionId)
  }

  async captureBrowserPageScreenshot(
    request: SystemBrowserScreenshotRequest
  ): Promise<BrowserScreenshotArtifact> {
    const browserContext = this.getBrowserContext(request.sessionId)
    return this.browserRuntime.captureScreenshot(request.sessionId, browserContext, request)
  }

  async leaveBrowserSite(sessionId: string): Promise<SystemOverview> {
    await this.browserRuntime.closeSession(sessionId)
    this.workspaceRootService.clearBrowserSiteContext(sessionId)
    return this.systemDomainService.getOverview(sessionId)
  }

  async getBrowserWorkspaceArtifacts(
    sessionId: string,
    kind?: BrowserWorkspaceArtifactKind,
    limit = 80
  ): Promise<BrowserWorkspaceArtifactsOverview> {
    const browserContext = this.getBrowserContext(sessionId)
    const safeLimit = Math.min(Math.max(Math.trunc(limit || 80), 1), 300)

    return this.workspaceRootService.runWithBrowserWorkspace(
      sessionId,
      browserContext.url,
      async () => {
        const manager = new BrowserWorkspaceArtifactManager({
          readFile: (path, startLine, endLine, maxChars) =>
            this.workspaceDomainService.readFile(path, startLine, endLine, maxChars),
          writeFile: (path, content, options) =>
            this.workspaceDomainService.writeFile(path, content, options),
          listFiles: (options) => this.workspaceDomainService.listFiles(options),
        })
        const manifest = await manager.getManifest(browserContext)
        const entries = await manager.listArtifacts({
          context: browserContext,
          kind,
          limit: safeLimit,
        })
        const artifacts = entries
          .map((entry): BrowserWorkspaceArtifactListItem | null => {
            const rawRelativePath = getRelativePathInsideRoot(
              browserContext.workspaceRoot,
              entry.path
            )
            if (!rawRelativePath) {
              return null
            }
            const relativePath = toPortableRelativePath(rawRelativePath)
            const directory = relativePath.split('/')[0] ?? ''
            const artifactKind = BrowserArtifactKindByDirectory[directory]
            if (!artifactKind) {
              return null
            }

            return {
              kind: artifactKind,
              type: entry.type,
              path: entry.path,
              relativePath,
              name: basename(entry.path),
            }
          })
          .filter((entry): entry is BrowserWorkspaceArtifactListItem => !!entry)

        return {
          browserContext,
          manifest,
          artifacts,
        }
      }
    )
  }

  async getBrowserRecipeSkeletonPreview(
    sessionId: string,
    path: string
  ): Promise<BrowserRecipeSkeletonPreview> {
    const browserContext = this.getBrowserContext(sessionId)
    const recipePath = normalizeBrowserRecipePath(path)

    return this.workspaceRootService.runWithBrowserWorkspace(
      sessionId,
      browserContext.url,
      async () => {
        const file = await this.workspaceDomainService.readFile(recipePath, 1, undefined, 500000)
        const preview = buildRecipeSkeletonPreview(recipePath, file.content)
        assertSameBrowserOrigin(preview.url, browserContext.url)
        return preview
      }
    )
  }

  private getBrowserContext(sessionId: string) {
    const browserContext = this.workspaceRootService.getBrowserSiteContext(sessionId)
    if (!browserContext) {
      throw new AppError('VALIDATION', '当前还没有激活浏览器网站工作区。')
    }

    return browserContext
  }
}

export { SystemBrowserService }
