import { basename } from 'node:path'

import type { ElectronBrowserRuntime } from '@velaros/browser-runtime'
import {
  BrowserWorkspaceArtifactDirectoryMap,
  BrowserWorkspaceArtifactManager,
} from '@velaros/browser-runtime'

import { AppError } from '@shared/error'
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
import {
  getRelativePathInsideRoot,
  toPortableRelativePath,
} from '@shared/utils/PathContainmentHelper'

import { type WorkspaceDomainService, type WorkspaceRootService } from '../../workspace/domain'
import { type SystemDomainService } from '../domain/Service'

import {
  assertSameBrowserOrigin,
  buildRecipeSkeletonPreview,
  normalizeBrowserRecipePath,
} from './RecipePreview'

const BrowserArtifactKindByDirectory = Object.fromEntries(
  Object.entries(BrowserWorkspaceArtifactDirectoryMap).map(([kind, directory]) => [
    directory,
    kind as BrowserWorkspaceArtifactKind,
  ])
) as Record<string, BrowserWorkspaceArtifactKind>

/**
 * 系统浏览器应用服务。
 *
 * 负责把 renderer 的浏览器页面操作转给 ElectronBrowserRuntime，并把浏览器网站上下文
 * 绑定到 WorkspaceRootService。浏览器 artifact/recipe 读取时会临时进入对应网站 workspace。
 */
class SystemBrowserService {
  constructor(
    private readonly systemDomainService: SystemDomainService,
    private readonly workspaceRootService: WorkspaceRootService,
    private readonly workspaceDomainService: WorkspaceDomainService,
    private readonly browserRuntime: ElectronBrowserRuntime
  ) {}

  /** 把浏览器页面挂到指定 webContents 上展示。 */
  public attachBrowserPage(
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

  /** 隐藏当前 session 的浏览器页面，但不清除网站上下文。 */
  public detachBrowserPage(sessionId: string): Promise<BrowserPageWindowState> {
    return this.browserRuntime.hideSession(sessionId)
  }

  /** 执行浏览器导航动作，例如打开 URL、前进后退或刷新。 */
  public navigateBrowserPage(
    request: SystemBrowserPageNavigationRequest
  ): Promise<BrowserPageNavigationResult> {
    const browserContext = this.getBrowserContext(request.sessionId)
    return this.browserRuntime.navigatePage(request.sessionId, browserContext, {
      action: request.action,
      url: request.url,
    })
  }

  /** 进入一个浏览器网站工作区，并返回最新系统 overview。 */
  public enterBrowserSite(request: SystemBrowserSiteRequest): SystemOverview {
    const url = request.url?.trim()
    if (!url) {
      throw new AppError('VALIDATION', '浏览器网站 URL 不能为空。')
    }

    this.workspaceRootService.enterBrowserSiteContext(request.sessionId, url)
    return this.systemDomainService.getOverview(request.sessionId)
  }

  /** 截取当前浏览器页面，并把截图作为 artifact 保存。 */
  public async captureBrowserPageScreenshot(
    request: SystemBrowserScreenshotRequest
  ): Promise<BrowserScreenshotArtifact> {
    const browserContext = this.getBrowserContext(request.sessionId)
    return this.browserRuntime.captureScreenshot(request.sessionId, browserContext, request)
  }

  /** 离开浏览器网站：关闭浏览器 session 并清理 workspace site context。 */
  public async leaveBrowserSite(sessionId: string): Promise<SystemOverview> {
    await this.browserRuntime.closeSession(sessionId)
    this.workspaceRootService.clearBrowserSiteContext(sessionId)
    return this.systemDomainService.getOverview(sessionId)
  }

  /**
   * 列出浏览器网站 workspace 中的 artifacts。
   *
   * 这里会在 runWithBrowserWorkspace 中临时把 workspace root 切到网站专属目录，
   * 再用 BrowserWorkspaceArtifactManager 读取 manifest 和 artifact 列表。
   */
  public async getBrowserWorkspaceArtifacts(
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
            this.workspaceDomainService.readFile(path, startLine, endLine, maxChars, sessionId),
          writeFile: (path, content, options) =>
            this.workspaceDomainService.writeFile(path, content, options, sessionId),
          listFiles: (options) => this.workspaceDomainService.listFiles(options),
        })
        const manifest = await manager.getManifest(browserContext)
        const entries = await manager.listArtifacts({
          context: browserContext,
          kind,
          limit: safeLimit,
        })
        const artifacts = entries
          .map((entry): Nullable<BrowserWorkspaceArtifactListItem> => {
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

  /**
   * 读取 recipe skeleton 预览。
   *
   * 路径只能位于当前网站 workspace 的 recipes/ 下，且 recipe URL 必须与当前浏览器 origin 一致。
   */
  public async getBrowserRecipeSkeletonPreview(
    sessionId: string,
    path: string
  ): Promise<BrowserRecipeSkeletonPreview> {
    const browserContext = this.getBrowserContext(sessionId)
    const recipePath = normalizeBrowserRecipePath(path)

    return this.workspaceRootService.runWithBrowserWorkspace(
      sessionId,
      browserContext.url,
      async () => {
        const file = await this.workspaceDomainService.readFile(
          recipePath,
          1,
          undefined,
          500000,
          sessionId
        )
        const preview = buildRecipeSkeletonPreview(recipePath, file.content)
        assertSameBrowserOrigin(preview.url, browserContext.url)
        return preview
      }
    )
  }

  /** 获取当前 session 的浏览器网站上下文；没有上下文时所有浏览器 workspace 操作都应失败。 */
  private getBrowserContext(sessionId: string) {
    const browserContext = this.workspaceRootService.getBrowserSiteContext(sessionId)
    if (!browserContext) {
      throw new AppError('VALIDATION', '当前还没有激活浏览器网站工作区。')
    }

    return browserContext
  }
}

export { SystemBrowserService }
