import { readFile, stat, writeFile } from 'node:fs/promises'
import { basename } from 'node:path'

import { DesktopBrowserService } from '@mods/browser/main/DesktopBrowserService'
import type { WorkspaceCollaborationCoordinator } from '@mods/project/main/collaboration'
import { type WorkspaceDomainService, type WorkspaceRootService } from '@mods/project/main/domain'
import type { ProjectDiscoveryService } from '@mods/project/main/project/ProjectDiscovery'
import { ProjectGitService } from '@mods/project/main/project/ProjectGitService'
import { type SystemDomainService } from '@mods/system/main/domain/Service'
import type { AppLocale } from '@velaros-ai/agent/protocol'
import type {
  BrowserSaveRecipeStepRequest,
  BrowserSaveRecipeStepResult,
} from '@velaros-ai/browser/core'
import type {
  BrowserPageNavigationResult,
  BrowserPageWindowState,
  BrowserRecipeDryRunSummary,
  BrowserRecipeSkeletonPreview,
  BrowserScreenshotArtifact,
  BrowserUserScriptManageRequest,
  BrowserUserScriptMutationResult,
  BrowserViewportResult,
  BrowserWorkspaceArtifactKind,
  BrowserWorkspaceArtifactsOverview,
} from '@velaros-ai/browser/core'
import type { ElectronBrowserRuntime } from '@velaros-ai/browser/runtime'
import { Log } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import type { AgentModelResolver } from '@velaros-ai/model'
import type { ProjectGitRemoteAction, ProjectReadFileResult } from '@velaros-ai/project'
import type {
  SystemBackgroundTaskQueryOptions,
  SystemBackgroundTaskRecord,
  SystemBackgroundTaskTerminateRequest,
  SystemBackgroundTaskTerminateResult,
  SystemOpenPathResult,
  SystemRevealPathResult,
  SystemShellEnvironmentRefreshResult,
  SystemToolInstallRequest,
  SystemToolInstallResult,
} from '@velaros-ai/system'

import type { DesktopProjectRescanResult, DesktopSpaceOverview } from '@velaros/ipc'
import type {
  DesktopBrowserPageLaunchRequest,
  DesktopBrowserPageNavigationRequest,
  DesktopBrowserPagePresentationRequest,
  DesktopBrowserPageRuntimeRequest,
  DesktopBrowserScreenshotRequest,
  DesktopBrowserSiteRequest,
  DesktopBrowserViewportRequest,
  DesktopProjectFileChangePreviewResult,
  DesktopProjectFileChangeRequest,
  DesktopProjectFileRestoreResult,
  DesktopProjectFileRollbackResult,
  DesktopProjectGitCommitMessageRequest,
  DesktopProjectGitCommitMessageResult,
  DesktopProjectGitCommitResult,
  DesktopProjectGitCreateBranchResult,
  DesktopProjectGitDiffRequest,
  DesktopProjectGitDiffResult,
  DesktopProjectGitFileActionRequest,
  DesktopProjectGitFileActionResult,
  DesktopProjectGitFileAtCommitRequest,
  DesktopProjectGitFileAtCommitResult,
  DesktopProjectGitInitializeRepositoryResult,
  DesktopProjectGitLineStatsSnapshot,
  DesktopProjectGitLogRequest,
  DesktopProjectGitLogResult,
  DesktopProjectGitRemoteActionResult,
  DesktopProjectGitSummariesResult,
  DesktopProjectGitSummary,
  DesktopProjectGitSummaryAtPathRequest,
  DesktopProjectGitSwitchBranchResult,
  DesktopProjectRootMutationRequest,
  ProjectGitRemoteActionOptions,
  SystemBackgroundTasksChangedEvent,
  SystemLocalAttachmentFileRequest,
  SystemLocalAttachmentFileResult,
  SystemLocalAttachmentFileWriteRequest,
  SystemLocalAttachmentFileWriteResult,
  SystemPathActionRequest,
  SystemSessionBackgroundTasksTerminateRequest,
  SystemSessionBackgroundTasksTerminateResult,
} from '@velaros/ipc'
import type {
  DesktopProjectCheckpointCaptureRequest,
  DesktopProjectCheckpointCaptureResult,
  DesktopProjectCheckpointDeleteRequest,
  DesktopProjectCheckpointDiffRequest,
  DesktopProjectCheckpointDiffResult,
  DesktopProjectCheckpointPathRestoreRequest,
  DesktopProjectCheckpointPathRestoreResult,
  DesktopProjectCheckpointRestoreRequest,
  DesktopProjectCheckpointRestoreResult,
  DesktopProjectRunChangesCaptureRequest,
  DesktopProjectRunChangesCaptureResult,
} from '@velaros/ipc'

import type { ConfigService } from '../config/Service'
import type { VelarHookRuntime } from '../hooks/VelarHookRuntime'

import type { DesktopSpaceSessions } from './DesktopSpaceSessions'

const MaxLocalAttachmentRestoreBytes = 100 * 1024 * 1024
const LocalAttachmentMtimeToleranceMs = 1000

/**
 * Desktop 壳的空间组合服务。
 *
 * 只负责编排 System、Browser 与 Project 的应用服务，不把跨空间能力重新塞回任何领域包。
 */
class DesktopSpaceService {
  /** 浏览器窗口/页面/截图/recipe artifact 相关能力。 */
  private readonly browserService: DesktopBrowserService
  /** 工作区 Git 摘要、diff、commit、branch 和 remote action。 */
  private readonly projectGitService: ProjectGitService

  constructor(
    /** 系统领域门面，提供进程、端口、shell 与宿主能力。 */
    private readonly systemDomainService: SystemDomainService,
    /** session 到工作区 root/browser site 的上下文管理。 */
    private readonly workspaceRootService: WorkspaceRootService,
    /** 文件变更预览、回滚和恢复来自 workspace domain。 */
    private readonly workspaceDomainService: WorkspaceDomainService,
    private readonly projectDiscoveryService: ProjectDiscoveryService,
    private readonly desktopSpaceSessions: DesktopSpaceSessions,
    browserRuntime: ElectronBrowserRuntime,
    configService: ConfigService,
    modelResolver: AgentModelResolver,
    workspaceCollaborationCoordinator?: WorkspaceCollaborationCoordinator,
    private readonly velarHookRuntime?: VelarHookRuntime
  ) {
    this.browserService = new DesktopBrowserService(
      desktopSpaceSessions,
      workspaceRootService,
      browserRuntime
    )
    this.projectGitService = new ProjectGitService(
      workspaceRootService,
      workspaceDomainService,
      configService,
      modelResolver,
      workspaceCollaborationCoordinator
    )
  }

  public getOverview(sessionId: string): DesktopSpaceOverview {
    return this.desktopSpaceSessions.getOverview(sessionId)
  }

  public attachBrowserPage(
    request: DesktopBrowserPagePresentationRequest
  ): Promise<BrowserPageWindowState> {
    return this.browserService.attachBrowserPage(request)
  }

  public launchExternalBrowserPage(
    request: DesktopBrowserPageLaunchRequest
  ): Promise<BrowserPageWindowState> {
    return this.browserService.launchExternalBrowserPage(request)
  }

  public detachBrowserPage(
    request: DesktopBrowserPageRuntimeRequest
  ): Promise<BrowserPageWindowState> {
    return this.browserService.detachBrowserPage(request)
  }

  public navigateBrowserPage(
    request: DesktopBrowserPageNavigationRequest
  ): Promise<BrowserPageNavigationResult> {
    return this.browserService.navigateBrowserPage(request)
  }

  public setBrowserViewport(
    request: DesktopBrowserViewportRequest
  ): Promise<BrowserViewportResult> {
    return this.browserService.setBrowserViewport(request)
  }

  public enterBrowserSite(request: DesktopBrowserSiteRequest): DesktopSpaceOverview {
    return this.browserService.enterBrowserSite(request)
  }

  public async captureBrowserPageScreenshot(
    request: DesktopBrowserScreenshotRequest
  ): Promise<BrowserScreenshotArtifact> {
    return this.browserService.captureBrowserPageScreenshot(request)
  }

  public async leaveBrowserSite(sessionId: string): Promise<DesktopSpaceOverview> {
    return this.browserService.leaveBrowserSite(sessionId)
  }

  public openPath(request: SystemPathActionRequest): Promise<SystemOpenPathResult> {
    // 路径类操作必须包在 session context 中，SystemDomain 才知道当前工作区边界。
    return this.workspaceRootService.runWithSessionContext(request.sessionId, async () =>
      this.systemDomainService.openPath(request.path)
    )
  }

  public revealPath(request: SystemPathActionRequest): Promise<SystemRevealPathResult> {
    // reveal 与 open 类似，但语义是让 Finder/Explorer 定位文件。
    return this.workspaceRootService.runWithSessionContext(request.sessionId, async () =>
      this.systemDomainService.revealPath(request.path)
    )
  }

  public getFileChangePreview(
    request: DesktopProjectFileChangeRequest
  ): Promise<DesktopProjectFileChangePreviewResult> {
    // 文件变更快照属于 workspace domain；DesktopSpaceService 只负责按 session 包上下文。
    return this.workspaceRootService.runWithSessionContext(request.sessionId, () =>
      this.workspaceDomainService.getFileChangePreview(request.changeId, request.path)
    )
  }

  public rollbackFileChange(
    request: DesktopProjectFileChangeRequest
  ): Promise<DesktopProjectFileRollbackResult> {
    // rollback 把某个 file change 恢复到修改前状态。
    return this.workspaceRootService.runWithSessionContext(request.sessionId, () =>
      this.workspaceDomainService.rollbackFileChange(request.changeId, request.path)
    )
  }

  public restoreFileChange(
    request: DesktopProjectFileChangeRequest
  ): Promise<DesktopProjectFileRestoreResult> {
    // restore 是 rollback 的反向操作，用于重新应用之前撤回的改动。
    return this.workspaceRootService.runWithSessionContext(request.sessionId, () =>
      this.workspaceDomainService.restoreFileChange(request.changeId, request.path)
    )
  }

  public captureProjectCheckpoint(
    request: DesktopProjectCheckpointCaptureRequest
  ): Promise<DesktopProjectCheckpointCaptureResult> {
    // 线性回退的工作区快照属于 workspace domain；这里只负责按 session 包上下文。
    return this.workspaceRootService.runWithSessionContext(request.sessionId, () =>
      this.workspaceDomainService.captureProjectCheckpoint({
        sessionId: request.sessionId,
        checkpointId: request.checkpointId,
        label: request.label,
        rootPath: request.rootPath,
        openRun: request.openRun,
      })
    )
  }

  public restoreProjectCheckpoint(
    request: DesktopProjectCheckpointRestoreRequest
  ): Promise<DesktopProjectCheckpointRestoreResult> {
    return this.workspaceRootService.runWithSessionContext(request.sessionId, () =>
      this.workspaceDomainService.restoreProjectCheckpoint(request.snapshot)
    )
  }

  public diffProjectCheckpoint(
    request: DesktopProjectCheckpointDiffRequest
  ): Promise<DesktopProjectCheckpointDiffResult> {
    return this.workspaceRootService.runWithSessionContext(request.sessionId, () =>
      this.workspaceDomainService.diffProjectCheckpoint({
        before: request.before,
        after: request.after,
      })
    )
  }

  public deleteProjectCheckpoint(request: DesktopProjectCheckpointDeleteRequest): Promise<void> {
    return this.workspaceRootService.runWithSessionContext(request.sessionId, () =>
      this.workspaceDomainService.deleteProjectCheckpoint({
        sessionId: request.sessionId,
        checkpointId: request.checkpointId,
        snapshot: request.snapshot,
      })
    )
  }

  public captureProjectRunChanges(
    request: DesktopProjectRunChangesCaptureRequest
  ): Promise<DesktopProjectRunChangesCaptureResult> {
    return this.workspaceRootService.runWithSessionContext(request.sessionId, () =>
      this.workspaceDomainService.captureProjectRunChanges({
        sessionId: request.sessionId,
        checkpointId: request.checkpointId,
        before: request.before,
      })
    )
  }

  public restoreProjectCheckpointPaths(
    request: DesktopProjectCheckpointPathRestoreRequest
  ): Promise<DesktopProjectCheckpointPathRestoreResult> {
    return this.workspaceRootService.runWithSessionContext(request.sessionId, () =>
      this.workspaceDomainService.restoreProjectCheckpointPaths({
        sessionId: request.sessionId,
        paths: request.paths,
      })
    )
  }

  public async readLocalAttachmentFile(
    request: SystemLocalAttachmentFileRequest
  ): Promise<SystemLocalAttachmentFileResult> {
    const filePath = request.path.trim()

    if (!filePath) {
      throw new AppError('VALIDATION', '附件文件路径不能为空。')
    }

    const stats = await stat(filePath).catch((error: any) => {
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

  public async writeLocalAttachmentFile(
    request: SystemLocalAttachmentFileWriteRequest
  ): Promise<SystemLocalAttachmentFileWriteResult> {
    const filePath = request.path.trim()

    if (!filePath) {
      throw new AppError('VALIDATION', '附件文件路径不能为空。')
    }

    const stats = await stat(filePath).catch((error: any) => {
      throw new AppError('NOT_FOUND', '找不到目标文件。', error, { path: filePath })
    })

    if (!stats.isFile()) {
      throw new AppError('VALIDATION', '附件路径必须指向文件。', undefined, { path: filePath })
    }

    if (Number.isFinite(request.expectedSize) && request.expectedSize !== stats.size) {
      throw new AppError('VALIDATION', '文件大小已变化，无法保存。', undefined, {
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
      throw new AppError('VALIDATION', '文件修改时间已变化，无法保存。', undefined, {
        path: filePath,
        expectedLastModified: request.expectedLastModified,
        actualLastModified: stats.mtimeMs,
      })
    }

    await writeFile(filePath, request.content, 'utf8')
    const nextStats = await stat(filePath)

    return {
      path: filePath,
      size: nextStats.size,
      lastModified: nextStats.mtimeMs,
    }
  }

  public getDevelopmentWorkspaceRoot(): Nullable<string> {
    return this.desktopSpaceSessions.getDevelopmentWorkspaceRoot()
  }

  public rescanProjectDiscovery(sessionId: string): Promise<DesktopProjectRescanResult> {
    return this.projectDiscoveryService.rescan(sessionId)
  }

  public async deleteSession(sessionId: string): Promise<void> {
    await this.desktopSpaceSessions.deleteSession(sessionId)
    this.recordHookEvent('session.deleted', sessionId, {
      source: 'system-service',
    })
  }

  private recordHookEvent(
    kind: Parameters<VelarHookRuntime['recordEvent']>[0]['kind'],
    sessionId: string,
    payload: Record<string, unknown>
  ): void {
    if (!this.velarHookRuntime) return

    try {
      this.velarHookRuntime.recordEvent({
        kind,
        source: 'velar',
        sessionId,
        payload,
      })
    } catch (error) {
      Log.tag('DesktopSpaceService').warn('Velar hook event recording failed', AppError.from(error))
    }
  }

  public listBackgroundTasks(
    request: SystemBackgroundTaskQueryOptions = {}
  ): Promise<SystemBackgroundTaskRecord[]> {
    return this.systemDomainService.listBackgroundTasks(request)
  }

  public subscribeBackgroundTaskChanges(
    listener: (event: SystemBackgroundTasksChangedEvent) => void
  ): () => void {
    return this.systemDomainService.subscribeBackgroundTaskChanges(listener)
  }

  public terminateBackgroundTask(
    request: SystemBackgroundTaskTerminateRequest
  ): Promise<SystemBackgroundTaskTerminateResult> {
    return this.systemDomainService.terminateBackgroundTask(request)
  }

  /** Authentication lock: terminate every managed process before returning to sign-in. */
  public async terminateAllBackgroundTasks(): Promise<number> {
    let terminated = 0
    for (let pass = 0; pass < 100; pass += 1) {
      const tasks = await this.systemDomainService.listBackgroundTasks({
        onlyRunning: true,
        limit: 100,
      })
      if (tasks.length === 0) break
      let progressed = false
      for (const task of tasks) {
        try {
          const result = await this.systemDomainService.terminateBackgroundTask({
            taskId: task.id,
            force: true,
          })
          if (result.terminated) {
            terminated += 1
            progressed = true
          }
        } catch (error) {
          Log.tag('DesktopSpaceService').warn('Failed to terminate task after account lock', {
            taskId: task.id,
            error: AppError.from(error),
          })
        }
      }
      if (!progressed) break
    }
    return terminated
  }

  public terminateSessionBackgroundTasks(
    request: SystemSessionBackgroundTasksTerminateRequest
  ): Promise<SystemSessionBackgroundTasksTerminateResult> {
    return this.systemDomainService.terminateSessionBackgroundTasks(request)
  }

  public refreshShellEnvironment(): Promise<SystemShellEnvironmentRefreshResult> {
    return this.systemDomainService.refreshShellEnvironment()
  }

  public installTool(request: SystemToolInstallRequest): Promise<SystemToolInstallResult> {
    // 工具安装走 system domain，便于统一记录命令、日志和失败原因。
    return this.systemDomainService.installSystemTool(request)
  }

  public addProjectRoot(request: DesktopProjectRootMutationRequest): DesktopSpaceOverview {
    // mutation 后立即返回最新 overview，renderer 不需要再发一次刷新请求。
    this.desktopSpaceSessions.addProjectRoot(request.sessionId, request.path, {
      activate: request.activate,
    })
    return this.desktopSpaceSessions.getOverview(request.sessionId)
  }

  public removeProjectRoot(request: DesktopProjectRootMutationRequest): DesktopSpaceOverview {
    // 删除 root 后 active root 可能变化，统一从 domain 取最新 overview。
    this.desktopSpaceSessions.removeProjectRoot(request.sessionId, request.path)
    return this.desktopSpaceSessions.getOverview(request.sessionId)
  }

  public setActiveProjectRoot(request: DesktopProjectRootMutationRequest): DesktopSpaceOverview {
    // active root 决定后续项目工具默认操作的项目。
    this.desktopSpaceSessions.setActiveProjectRoot(
      request.sessionId,
      request.path,
      request.scope ?? 'project'
    )
    return this.desktopSpaceSessions.getOverview(request.sessionId)
  }

  public async setSystemWorkspaceActive(sessionId: string): Promise<DesktopSpaceOverview> {
    if (this.workspaceRootService.isBrowserModeActive(sessionId)) {
      await this.browserService.leaveBrowserSite(sessionId)
    }
    this.desktopSpaceSessions.setSystemWorkspaceActive(sessionId)
    return this.desktopSpaceSessions.getOverview(sessionId)
  }

  public async getProjectGitSummary(sessionId: string): Promise<DesktopProjectGitSummary> {
    // Git 相关逻辑下沉到 projectGitService，DesktopSpaceService 保持薄门面。
    return this.projectGitService.getProjectGitSummary(sessionId)
  }

  public async getProjectGitSummaryAtPath(
    request: DesktopProjectGitSummaryAtPathRequest
  ): Promise<DesktopProjectGitSummary> {
    return this.projectGitService.getProjectGitSummaryAtPath(request.sessionId, request.rootPath)
  }

  public async getProjectGitSummaries(
    sessionId: string
  ): Promise<DesktopProjectGitSummariesResult> {
    return this.projectGitService.getProjectGitSummaries(sessionId)
  }

  public async getProjectGitLineStats(
    sessionId: string
  ): Promise<DesktopProjectGitLineStatsSnapshot> {
    return this.projectGitService.getProjectGitLineStats(sessionId)
  }

  public async getProjectGitDiff(
    request: DesktopProjectGitDiffRequest
  ): Promise<DesktopProjectGitDiffResult> {
    return this.projectGitService.getProjectGitDiff(request)
  }

  public async getProjectGitFileAtCommit(
    request: DesktopProjectGitFileAtCommitRequest
  ): Promise<DesktopProjectGitFileAtCommitResult> {
    return this.projectGitService.getProjectGitFileAtCommit(request)
  }

  public async getProjectGitLog(
    request: DesktopProjectGitLogRequest
  ): Promise<DesktopProjectGitLogResult> {
    return this.projectGitService.getProjectGitLog(request)
  }

  public async commitProjectGitChanges(
    sessionId: string,
    locale: AppLocale = 'zh-CN',
    message?: string,
    paths?: readonly string[]
  ): Promise<DesktopProjectGitCommitResult> {
    return this.projectGitService.commitProjectGitChanges(sessionId, locale, message, paths)
  }

  public async getProjectGitCommitMessage(
    request: DesktopProjectGitCommitMessageRequest
  ): Promise<DesktopProjectGitCommitMessageResult> {
    return this.projectGitService.getProjectGitCommitMessage(request)
  }

  public async performProjectGitFileAction(
    request: DesktopProjectGitFileActionRequest
  ): Promise<DesktopProjectGitFileActionResult> {
    return this.projectGitService.performProjectGitFileAction(request)
  }

  public async initializeProjectGitRepository(
    sessionId: string
  ): Promise<DesktopProjectGitInitializeRepositoryResult> {
    return this.projectGitService.initializeProjectGitRepository(sessionId)
  }

  public async switchProjectGitBranch(
    sessionId: string,
    branch: string,
    createBranch = false,
    startPoint?: string,
    locale: AppLocale = 'zh-CN'
  ): Promise<DesktopProjectGitSwitchBranchResult> {
    return this.projectGitService.switchProjectGitBranch(
      sessionId,
      branch,
      createBranch,
      startPoint,
      locale
    )
  }

  public async createProjectGitBranch(
    sessionId: string,
    branch: string
  ): Promise<DesktopProjectGitCreateBranchResult> {
    return this.projectGitService.createProjectGitBranch(sessionId, branch)
  }

  public async performProjectGitRemoteAction(
    sessionId: string,
    action: ProjectGitRemoteAction,
    options: ProjectGitRemoteActionOptions = {}
  ): Promise<DesktopProjectGitRemoteActionResult> {
    return this.projectGitService.performProjectGitRemoteAction(sessionId, action, options)
  }

  public async getBrowserWorkspaceArtifacts(
    sessionId: string,
    kind?: BrowserWorkspaceArtifactKind,
    limit = 80
  ): Promise<BrowserWorkspaceArtifactsOverview> {
    return this.browserService.getBrowserWorkspaceArtifacts(sessionId, kind, limit)
  }

  public manageBrowserUserScripts(
    sessionId: string,
    request: BrowserUserScriptManageRequest
  ): Promise<BrowserUserScriptMutationResult> {
    return this.browserService.manageUserScripts(sessionId, request)
  }

  public async getBrowserRecipeSkeletonPreview(
    sessionId: string,
    path: string
  ): Promise<BrowserRecipeSkeletonPreview> {
    return this.browserService.getBrowserRecipeSkeletonPreview(sessionId, path)
  }

  /** 干跑一份 recipe skeleton（制品面板按钮直调，不经模型提示词）。 */
  public dryRunBrowserRecipe(sessionId: string, path: string): Promise<BrowserRecipeDryRunSummary> {
    return this.browserService.dryRunRecipe(sessionId, path)
  }

  public async readBrowserWorkspaceFile(
    sessionId: string,
    path: string,
    maxChars?: number
  ): Promise<ProjectReadFileResult> {
    return this.browserService.readBrowserWorkspaceFile(sessionId, path, maxChars)
  }

  public async saveBrowserRecipeStepFromSelection(
    request: BrowserSaveRecipeStepRequest
  ): Promise<BrowserSaveRecipeStepResult> {
    return this.browserService.saveRecipeStepFromSelection(request)
  }
}

export { DesktopSpaceService }
