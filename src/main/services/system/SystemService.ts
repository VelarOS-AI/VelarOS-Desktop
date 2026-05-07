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

class SystemService {
  private readonly browserService: SystemBrowserService
  private readonly workspaceGitService: SystemWorkspaceGitService

  constructor(
    private readonly systemDomainService: SystemDomainService,
    private readonly workspaceRootService: WorkspaceRootService,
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
    return this.workspaceRootService.runWithSessionContext(request.sessionId, async () =>
      this.systemDomainService.openPath(request.path)
    )
  }

  revealPath(request: SystemPathActionRequest): Promise<SystemRevealPathResult> {
    return this.workspaceRootService.runWithSessionContext(request.sessionId, async () =>
      this.systemDomainService.revealPath(request.path)
    )
  }

  getFileChangePreview(request: SystemFileChangeRequest): Promise<SystemFileChangePreviewResult> {
    return this.workspaceRootService.runWithSessionContext(request.sessionId, () =>
      this.workspaceDomainService.getFileChangePreview(request.changeId)
    )
  }

  rollbackFileChange(request: SystemFileChangeRequest): Promise<SystemRollbackFileChangeResult> {
    return this.workspaceRootService.runWithSessionContext(request.sessionId, () =>
      this.workspaceDomainService.rollbackFileChange(request.changeId)
    )
  }

  restoreFileChange(request: SystemFileChangeRequest): Promise<SystemRestoreFileChangeResult> {
    return this.workspaceRootService.runWithSessionContext(request.sessionId, () =>
      this.workspaceDomainService.restoreFileChange(request.changeId)
    )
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
    return this.systemDomainService.installSystemTool(request)
  }

  addWorkspaceRoot(request: SystemWorkspaceRootMutationRequest): SystemOverview {
    this.systemDomainService.addWorkspaceRoot(request.sessionId, request.path)
    return this.systemDomainService.getOverview(request.sessionId)
  }

  removeWorkspaceRoot(request: SystemWorkspaceRootMutationRequest): SystemOverview {
    this.systemDomainService.removeWorkspaceRoot(request.sessionId, request.path)
    return this.systemDomainService.getOverview(request.sessionId)
  }

  setActiveWorkspaceRoot(request: SystemWorkspaceRootMutationRequest): SystemOverview {
    this.systemDomainService.setActiveWorkspaceRoot(request.sessionId, request.path)
    return this.systemDomainService.getOverview(request.sessionId)
  }

  async getWorkspaceGitSummary(sessionId: string): Promise<SystemWorkspaceGitSummary> {
    return this.workspaceGitService.getWorkspaceGitSummary(sessionId)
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
