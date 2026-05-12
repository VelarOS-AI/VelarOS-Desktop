import { readFile, stat } from 'node:fs/promises'
import { basename } from 'node:path'
import { AppError } from '@shared/error'
import {
  type BrowserScreenshotArtifact,
  type BrowserWorkspaceArtifactKind,
  type BrowserWorkspaceArtifactsOverview,
  type BrowserPageNavigationResult,
  type BrowserPageWindowState,
  type BrowserRecipeSkeletonPreview,
  type AppLocale,
  type SystemFileChangePreviewResult,
  type SystemFileChangeRequest,
  type SystemBrowserPageNavigationRequest,
  type SystemBrowserPagePresentationRequest,
  type SystemBrowserSiteRequest,
  type SystemBrowserScreenshotRequest,
  type SystemDefaultEditorOption,
  type SystemLocalAttachmentFileRequest,
  type SystemLocalAttachmentFileResult,
  type SystemOpenPathResult,
  type SystemOverview,
  type SystemPathActionRequest,
  type SystemProjectRescanResult,
  type SystemRevealPathResult,
  type SystemRollbackFileChangeResult,
  type SystemRestoreFileChangeResult,
  type SystemShellEnvironmentRefreshResult,
  type SystemToolInstallRequest,
  type SystemToolInstallResult,
  type SystemWorkspaceGitActionResult,
  type SystemWorkspaceGitCommitMessageRequest,
  type SystemWorkspaceGitCommitMessageResult,
  type SystemWorkspaceGitCommitResult,
  type SystemWorkspaceGitCreateBranchResult,
  type SystemWorkspaceGitDiffRequest,
  type SystemWorkspaceGitDiffResult,
  type SystemWorkspaceGitFileActionRequest,
  type SystemWorkspaceGitFileActionResult,
  type SystemWorkspaceGitLogRequest,
  type SystemWorkspaceGitLogResult,
  type SystemWorkspaceGitSummary,
  type SystemWorkspaceGitSummaryAtPathRequest,
  type SystemWorkspaceGitSummariesResult,
  type SystemWorkspaceGitSwitchBranchResult,
  type SystemWorkspaceRootMutationRequest,
  type WorkspaceGitRemoteAction,
} from '@shared/types'
import type { ElectronBrowserRuntime } from '../../infrastructure/browser'
import { SystemDomainService } from '../../domain/system'
import { WorkspaceDomainService, WorkspaceRootService } from '../../domain/workspace'
import type { ConfigService } from '../config/ConfigService'
import { SystemBrowserService } from './SystemBrowserService'
import { SystemWorkspaceGitService } from './SystemWorkspaceGitService'

const MaxLocalAttachmentRestoreBytes = 100 * 1024 * 1024
const LocalAttachmentMtimeToleranceMs = 1000

/**
 * System 应用服务门面。
 *
 * 这里把系统概览、浏览器页面、工作区根、文件变更回滚、Git、工具安装等
 * UI 入口集中起来。较复杂的浏览器和 Git 逻辑继续下沉到专门子服务。
 */
class SystemService {
  /** 浏览器窗口/页面/截图/recipe artifact 相关能力。 */
  private readonly browserService: SystemBrowserService
  /** 工作区 Git 摘要、diff、commit、branch 和 remote action。 */
  private readonly workspaceGitService: SystemWorkspaceGitService

  constructor(
    /** 系统领域门面，提供项目发现、进程、端口、日志、shell 等能力。 */
    private readonly systemDomainService: SystemDomainService,
    /** session 到工作区 root/browser site 的上下文管理。 */
    private readonly workspaceRootService: WorkspaceRootService,
    /** 文件变更预览、回滚和恢复来自 workspace domain。 */
    private readonly workspaceDomainService: WorkspaceDomainService,
    browserRuntime: ElectronBrowserRuntime,
    configService: ConfigService
  ) {
    this.browserService = new SystemBrowserService(
      systemDomainService,
      workspaceRootService,
      workspaceDomainService,
      browserRuntime
    )
    this.workspaceGitService = new SystemWorkspaceGitService(
      systemDomainService,
      workspaceRootService,
      workspaceDomainService,
      configService
    )
  }

  getOverview(sessionId: string): SystemOverview {
    // overview 是 renderer 侧系统状态面板的主数据源。
    return this.systemDomainService.getOverview(sessionId)
  }

  listDefaultEditors(): Promise<SystemDefaultEditorOption[]> {
    return this.systemDomainService.listDefaultEditors()
  }

  attachBrowserPage(
    request: SystemBrowserPagePresentationRequest
  ): Promise<BrowserPageWindowState> {
    return this.browserService.attachBrowserPage(request)
  }

  detachBrowserPage(sessionId: string): Promise<BrowserPageWindowState> {
    return this.browserService.detachBrowserPage(sessionId)
  }

  navigateBrowserPage(
    request: SystemBrowserPageNavigationRequest
  ): Promise<BrowserPageNavigationResult> {
    return this.browserService.navigateBrowserPage(request)
  }

  enterBrowserSite(request: SystemBrowserSiteRequest): SystemOverview {
    return this.browserService.enterBrowserSite(request)
  }

  async captureBrowserPageScreenshot(
    request: SystemBrowserScreenshotRequest
  ): Promise<BrowserScreenshotArtifact> {
    return this.browserService.captureBrowserPageScreenshot(request)
  }

  async leaveBrowserSite(sessionId: string): Promise<SystemOverview> {
    return this.browserService.leaveBrowserSite(sessionId)
  }

  openPath(request: SystemPathActionRequest): Promise<SystemOpenPathResult> {
    // 路径类操作必须包在 session context 中，SystemDomain 才知道当前工作区边界。
    return this.workspaceRootService.runWithSessionContext(request.sessionId, async () =>
      this.systemDomainService.openPath(request.path)
    )
  }

  revealPath(request: SystemPathActionRequest): Promise<SystemRevealPathResult> {
    // reveal 与 open 类似，但语义是让 Finder/Explorer 定位文件。
    return this.workspaceRootService.runWithSessionContext(request.sessionId, async () =>
      this.systemDomainService.revealPath(request.path)
    )
  }

  getFileChangePreview(request: SystemFileChangeRequest): Promise<SystemFileChangePreviewResult> {
    // 文件变更快照属于 workspace domain；SystemService 只负责按 session 包上下文。
    return this.workspaceRootService.runWithSessionContext(request.sessionId, () =>
      this.workspaceDomainService.getFileChangePreview(request.changeId)
    )
  }

  rollbackFileChange(request: SystemFileChangeRequest): Promise<SystemRollbackFileChangeResult> {
    // rollback 把某个 file change 恢复到修改前状态。
    return this.workspaceRootService.runWithSessionContext(request.sessionId, () =>
      this.workspaceDomainService.rollbackFileChange(request.changeId)
    )
  }

  restoreFileChange(request: SystemFileChangeRequest): Promise<SystemRestoreFileChangeResult> {
    // restore 是 rollback 的反向操作，用于重新应用之前撤回的改动。
    return this.workspaceRootService.runWithSessionContext(request.sessionId, () =>
      this.workspaceDomainService.restoreFileChange(request.changeId)
    )
  }

  async readLocalAttachmentFile(
    request: SystemLocalAttachmentFileRequest
  ): Promise<SystemLocalAttachmentFileResult> {
    const filePath = request.path.trim()

    if (!filePath) {
      throw new AppError('VALIDATION', '附件文件路径不能为空。')
    }

    const stats = await stat(filePath).catch((error: unknown) => {
      throw new AppError('NOT_FOUND', '找不到原附件文件。', error, { path: filePath })
    })

    if (!stats.isFile()) {
      throw new AppError('VALIDATION', '附件路径必须指向文件。', undefined, { path: filePath })
    }

    if (stats.size > MaxLocalAttachmentRestoreBytes) {
      throw new AppError('VALIDATION', '附件文件过大，无法自动恢复。', undefined, {
        path: filePath,
        size: stats.size,
      })
    }

    if (Number.isFinite(request.expectedSize) && request.expectedSize !== stats.size) {
      throw new AppError('VALIDATION', '原附件文件大小已变化，无法自动恢复。', undefined, {
        path: filePath,
        expectedSize: request.expectedSize,
        actualSize: stats.size,
      })
    }

    if (
      Number.isFinite(request.expectedLastModified) &&
      Math.abs((request.expectedLastModified as number) - stats.mtimeMs) >
        LocalAttachmentMtimeToleranceMs
    ) {
      throw new AppError('VALIDATION', '原附件文件修改时间已变化，无法自动恢复。', undefined, {
        path: filePath,
        expectedLastModified: request.expectedLastModified,
        actualLastModified: stats.mtimeMs,
      })
    }

    const data = await readFile(filePath)

    return {
      path: filePath,
      name: request.name?.trim() || basename(filePath),
      mediaType: request.mediaType?.trim() || 'application/octet-stream',
      size: stats.size,
      lastModified: stats.mtimeMs,
      data: new Uint8Array(data),
    }
  }

  getDevelopmentWorkspaceRoot(): string | null {
    return this.systemDomainService.getDevelopmentWorkspaceRoot()
  }

  rescanProjectDiscovery(sessionId: string): Promise<SystemProjectRescanResult> {
    return this.systemDomainService.rescanProjectDiscovery(sessionId)
  }

  deleteSession(sessionId: string): Promise<void> {
    return this.systemDomainService.deleteSession(sessionId)
  }

  refreshShellEnvironment(): Promise<SystemShellEnvironmentRefreshResult> {
    return this.systemDomainService.refreshShellEnvironment()
  }

  installTool(request: SystemToolInstallRequest): Promise<SystemToolInstallResult> {
    // 工具安装走 system domain，便于统一记录命令、日志和失败原因。
    return this.systemDomainService.installSystemTool(request)
  }

  addWorkspaceRoot(request: SystemWorkspaceRootMutationRequest): SystemOverview {
    // mutation 后立即返回最新 overview，renderer 不需要再发一次刷新请求。
    this.systemDomainService.addWorkspaceRoot(request.sessionId, request.path)
    return this.systemDomainService.getOverview(request.sessionId)
  }

  removeWorkspaceRoot(request: SystemWorkspaceRootMutationRequest): SystemOverview {
    // 删除 root 后 active root 可能变化，统一从 domain 取最新 overview。
    this.systemDomainService.removeWorkspaceRoot(request.sessionId, request.path)
    return this.systemDomainService.getOverview(request.sessionId)
  }

  setActiveWorkspaceRoot(request: SystemWorkspaceRootMutationRequest): SystemOverview {
    // active root 决定后续工具/Workbench 默认操作的项目。
    this.systemDomainService.setActiveWorkspaceRoot(request.sessionId, request.path)
    return this.systemDomainService.getOverview(request.sessionId)
  }

  async getWorkspaceGitSummary(sessionId: string): Promise<SystemWorkspaceGitSummary> {
    // Git 相关逻辑下沉到 workspaceGitService，SystemService 保持薄门面。
    return this.workspaceGitService.getWorkspaceGitSummary(sessionId)
  }

  async getWorkspaceGitSummaryAtPath(
    request: SystemWorkspaceGitSummaryAtPathRequest
  ): Promise<SystemWorkspaceGitSummary> {
    return this.workspaceGitService.getWorkspaceGitSummaryAtPath(request.sessionId, request.rootPath)
  }

  async getWorkspaceGitSummaries(sessionId: string): Promise<SystemWorkspaceGitSummariesResult> {
    return this.workspaceGitService.getWorkspaceGitSummaries(sessionId)
  }

  async getWorkspaceGitDiff(
    request: SystemWorkspaceGitDiffRequest
  ): Promise<SystemWorkspaceGitDiffResult> {
    return this.workspaceGitService.getWorkspaceGitDiff(request)
  }

  async getWorkspaceGitLog(
    request: SystemWorkspaceGitLogRequest
  ): Promise<SystemWorkspaceGitLogResult> {
    return this.workspaceGitService.getWorkspaceGitLog(request)
  }

  async commitWorkspaceGitChanges(
    sessionId: string,
    locale: AppLocale = 'zh-CN',
    message?: string,
    paths?: readonly string[]
  ): Promise<SystemWorkspaceGitCommitResult> {
    return this.workspaceGitService.commitWorkspaceGitChanges(sessionId, locale, message, paths)
  }

  async getWorkspaceGitCommitMessage(
    request: SystemWorkspaceGitCommitMessageRequest
  ): Promise<SystemWorkspaceGitCommitMessageResult> {
    return this.workspaceGitService.getWorkspaceGitCommitMessage(request)
  }

  async performWorkspaceGitFileAction(
    request: SystemWorkspaceGitFileActionRequest
  ): Promise<SystemWorkspaceGitFileActionResult> {
    return this.workspaceGitService.performWorkspaceGitFileAction(request)
  }

  async switchWorkspaceGitBranch(
    sessionId: string,
    branch: string,
    createBranch = false,
    locale: AppLocale = 'zh-CN'
  ): Promise<SystemWorkspaceGitSwitchBranchResult> {
    return this.workspaceGitService.switchWorkspaceGitBranch(
      sessionId,
      branch,
      createBranch,
      locale
    )
  }

  async createWorkspaceGitBranch(
    sessionId: string,
    branch: string
  ): Promise<SystemWorkspaceGitCreateBranchResult> {
    return this.workspaceGitService.createWorkspaceGitBranch(sessionId, branch)
  }

  async performWorkspaceGitAction(
    sessionId: string,
    action: WorkspaceGitRemoteAction
  ): Promise<SystemWorkspaceGitActionResult> {
    return this.workspaceGitService.performWorkspaceGitAction(sessionId, action)
  }

  async getBrowserWorkspaceArtifacts(
    sessionId: string,
    kind?: BrowserWorkspaceArtifactKind,
    limit = 80
  ): Promise<BrowserWorkspaceArtifactsOverview> {
    return this.browserService.getBrowserWorkspaceArtifacts(sessionId, kind, limit)
  }

  async getBrowserRecipeSkeletonPreview(
    sessionId: string,
    path: string
  ): Promise<BrowserRecipeSkeletonPreview> {
    return this.browserService.getBrowserRecipeSkeletonPreview(sessionId, path)
  }
}

export { SystemService }
