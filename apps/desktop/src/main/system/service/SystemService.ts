import { readFile, stat, writeFile } from 'node:fs/promises'
import { basename } from 'node:path'

import type { ElectronBrowserRuntime } from '@velaros-ai/browser-runtime'
import { Log } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import {
  type AppLocale,
  type BrowserPageNavigationResult,
  type BrowserPageWindowState,
  type BrowserRecipeSkeletonPreview,
  type BrowserScreenshotArtifact,
  type BrowserUserScriptManageRequest,
  type BrowserUserScriptMutationResult,
  type BrowserViewportResult,
  type BrowserWorkspaceArtifactKind,
  type BrowserWorkspaceArtifactsOverview,
  type SystemBackgroundTaskQueryOptions,
  type SystemBackgroundTaskRecord,
  type SystemBackgroundTasksChangedEvent,
  type SystemBackgroundTaskTerminateRequest,
  type SystemBackgroundTaskTerminateResult,
  type SystemBrowserPageNavigationRequest,
  type SystemBrowserPagePresentationRequest,
  type SystemBrowserPageRuntimeRequest,
  type SystemBrowserSaveRecipeStepRequest,
  type SystemBrowserSaveRecipeStepResult,
  type SystemBrowserScreenshotRequest,
  type SystemBrowserSiteRequest,
  type SystemBrowserViewportRequest,
  type SystemCaptureWorkspaceCheckpointRequest,
  type SystemCaptureWorkspaceCheckpointResult,
  type SystemDefaultEditorOption,
  type SystemDeleteWorkspaceCheckpointRequest,
  type SystemDiffWorkspaceCheckpointRequest,
  type SystemDiffWorkspaceCheckpointResult,
  type SystemExternalBrowserPageLaunchRequest,
  type SystemFileChangePreviewResult,
  type SystemFileChangeRequest,
  type SystemLocalAttachmentFileRequest,
  type SystemLocalAttachmentFileResult,
  type SystemLocalAttachmentFileWriteRequest,
  type SystemLocalAttachmentFileWriteResult,
  type SystemOpenPathResult,
  type SystemOverview,
  type SystemPathActionRequest,
  type SystemProjectRescanResult,
  type SystemRestoreFileChangeResult,
  type SystemRestoreWorkspaceCheckpointRequest,
  type SystemRestoreWorkspaceCheckpointResult,
  type SystemRevealPathResult,
  type SystemRollbackFileChangeResult,
  type SystemSessionBackgroundTasksTerminateRequest,
  type SystemSessionBackgroundTasksTerminateResult,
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
  type SystemWorkspaceGitFileAtCommitRequest,
  type SystemWorkspaceGitFileAtCommitResult,
  type SystemWorkspaceGitInitializeRepositoryResult,
  type SystemWorkspaceGitLineStatsSnapshot,
  type SystemWorkspaceGitLogRequest,
  type SystemWorkspaceGitLogResult,
  type SystemWorkspaceGitSummariesResult,
  type SystemWorkspaceGitSummary,
  type SystemWorkspaceGitSummaryAtPathRequest,
  type SystemWorkspaceGitSwitchBranchResult,
  type SystemWorkspaceRootMutationRequest,
  type WorkspaceGitRemoteAction,
  type WorkspaceGitRemoteActionOptions,
  type WorkspaceReadFileResult,
} from '@velaros-ai/core/types'
import type { AgentModelResolver } from '@velaros-ai/model-runtime'

import type { ConfigService } from '../../config/Service'
import type { VelarHookRuntime } from '../../hooks/VelarHookRuntime'
import type { WorkspaceCollaborationCoordinator } from '../../workspace/collaboration'
import { type WorkspaceDomainService, type WorkspaceRootService } from '../../workspace/domain'
import { type SystemDomainService } from '../domain/Service'

import { SystemBrowserService } from './SystemBrowserService'
import { WorkspaceGitService } from './WorkspaceGit'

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
  private readonly workspaceGitService: WorkspaceGitService

  constructor(
    /** 系统领域门面，提供项目发现、进程、端口、日志、shell 等能力。 */
    private readonly systemDomainService: SystemDomainService,
    /** session 到工作区 root/browser site 的上下文管理。 */
    private readonly workspaceRootService: WorkspaceRootService,
    /** 文件变更预览、回滚和恢复来自 workspace domain。 */
    private readonly workspaceDomainService: WorkspaceDomainService,
    browserRuntime: ElectronBrowserRuntime,
    configService: ConfigService,
    modelResolver: AgentModelResolver,
    workspaceCollaborationCoordinator?: WorkspaceCollaborationCoordinator,
    private readonly velarHookRuntime?: VelarHookRuntime
  ) {
    this.browserService = new SystemBrowserService(
      systemDomainService,
      workspaceRootService,
      browserRuntime
    )
    this.workspaceGitService = new WorkspaceGitService(
      systemDomainService,
      workspaceRootService,
      workspaceDomainService,
      configService,
      modelResolver,
      workspaceCollaborationCoordinator
    )
  }

  public getOverview(sessionId: string): SystemOverview {
    // overview 是 renderer 侧系统状态面板的主数据源。
    return this.systemDomainService.getOverview(sessionId)
  }

  public listDefaultEditors(): Promise<SystemDefaultEditorOption[]> {
    return this.systemDomainService.listDefaultEditors()
  }

  public attachBrowserPage(
    request: SystemBrowserPagePresentationRequest
  ): Promise<BrowserPageWindowState> {
    return this.browserService.attachBrowserPage(request)
  }

  public launchExternalBrowserPage(
    request: SystemExternalBrowserPageLaunchRequest
  ): Promise<BrowserPageWindowState> {
    return this.browserService.launchExternalBrowserPage(request)
  }

  public detachBrowserPage(
    request: SystemBrowserPageRuntimeRequest
  ): Promise<BrowserPageWindowState> {
    return this.browserService.detachBrowserPage(request)
  }

  public navigateBrowserPage(
    request: SystemBrowserPageNavigationRequest
  ): Promise<BrowserPageNavigationResult> {
    return this.browserService.navigateBrowserPage(request)
  }

  public setBrowserViewport(request: SystemBrowserViewportRequest): Promise<BrowserViewportResult> {
    return this.browserService.setBrowserViewport(request)
  }

  public enterBrowserSite(request: SystemBrowserSiteRequest): SystemOverview {
    return this.browserService.enterBrowserSite(request)
  }

  public async captureBrowserPageScreenshot(
    request: SystemBrowserScreenshotRequest
  ): Promise<BrowserScreenshotArtifact> {
    return this.browserService.captureBrowserPageScreenshot(request)
  }

  public async leaveBrowserSite(sessionId: string): Promise<SystemOverview> {
    return this.browserService.leaveBrowserSite(sessionId)
  }

  public openPath(request: SystemPathActionRequest): Promise<SystemOpenPathResult> {
    // 路径类操作必须包在 session context 中，SystemDomain 才知道当前工作区边界。
    return this.workspaceRootService.runWithSessionContext(request.sessionId, async () =>
      this.systemDomainService.openPath(request.path, { editor: request.editor })
    )
  }

  public revealPath(request: SystemPathActionRequest): Promise<SystemRevealPathResult> {
    // reveal 与 open 类似，但语义是让 Finder/Explorer 定位文件。
    return this.workspaceRootService.runWithSessionContext(request.sessionId, async () =>
      this.systemDomainService.revealPath(request.path)
    )
  }

  public getFileChangePreview(
    request: SystemFileChangeRequest
  ): Promise<SystemFileChangePreviewResult> {
    // 文件变更快照属于 workspace domain；SystemService 只负责按 session 包上下文。
    return this.workspaceRootService.runWithSessionContext(request.sessionId, () =>
      this.workspaceDomainService.getFileChangePreview(request.changeId, request.path)
    )
  }

  public rollbackFileChange(
    request: SystemFileChangeRequest
  ): Promise<SystemRollbackFileChangeResult> {
    // rollback 把某个 file change 恢复到修改前状态。
    return this.workspaceRootService.runWithSessionContext(request.sessionId, () =>
      this.workspaceDomainService.rollbackFileChange(request.changeId, request.path)
    )
  }

  public restoreFileChange(
    request: SystemFileChangeRequest
  ): Promise<SystemRestoreFileChangeResult> {
    // restore 是 rollback 的反向操作，用于重新应用之前撤回的改动。
    return this.workspaceRootService.runWithSessionContext(request.sessionId, () =>
      this.workspaceDomainService.restoreFileChange(request.changeId, request.path)
    )
  }

  public captureWorkspaceCheckpoint(
    request: SystemCaptureWorkspaceCheckpointRequest
  ): Promise<SystemCaptureWorkspaceCheckpointResult> {
    // 线性回退的工作区快照属于 workspace domain；这里只负责按 session 包上下文。
    return this.workspaceRootService.runWithSessionContext(request.sessionId, () =>
      this.workspaceDomainService.captureWorkspaceCheckpoint({
        sessionId: request.sessionId,
        checkpointId: request.checkpointId,
        label: request.label,
        rootPath: request.rootPath,
      })
    )
  }

  public restoreWorkspaceCheckpoint(
    request: SystemRestoreWorkspaceCheckpointRequest
  ): Promise<SystemRestoreWorkspaceCheckpointResult> {
    return this.workspaceRootService.runWithSessionContext(request.sessionId, () =>
      this.workspaceDomainService.restoreWorkspaceCheckpoint(request.snapshot)
    )
  }

  public diffWorkspaceCheckpoint(
    request: SystemDiffWorkspaceCheckpointRequest
  ): Promise<SystemDiffWorkspaceCheckpointResult> {
    return this.workspaceRootService.runWithSessionContext(request.sessionId, () =>
      this.workspaceDomainService.diffWorkspaceCheckpoint({
        before: request.before,
        after: request.after,
      })
    )
  }

  public deleteWorkspaceCheckpoint(request: SystemDeleteWorkspaceCheckpointRequest): Promise<void> {
    return this.workspaceRootService.runWithSessionContext(request.sessionId, () =>
      this.workspaceDomainService.deleteWorkspaceCheckpoint({
        sessionId: request.sessionId,
        checkpointId: request.checkpointId,
        snapshot: request.snapshot,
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
    return this.systemDomainService.getDevelopmentWorkspaceRoot()
  }

  public rescanProjectDiscovery(sessionId: string): Promise<SystemProjectRescanResult> {
    return this.systemDomainService.rescanProjectDiscovery(sessionId)
  }

  public async deleteSession(sessionId: string): Promise<void> {
    await this.systemDomainService.deleteSession(sessionId)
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
      Log.tag('SystemService').warn('Velar hook event recording failed', AppError.from(error))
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
  ): SystemBackgroundTaskTerminateResult {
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
          const result = this.systemDomainService.terminateBackgroundTask({
            taskId: task.id,
            force: true,
          })
          if (result.terminated) {
            terminated += 1
            progressed = true
          }
        } catch (error) {
          Log.tag('SystemService').warn('Failed to terminate task after account lock', {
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

  public addWorkspaceRoot(request: SystemWorkspaceRootMutationRequest): SystemOverview {
    // mutation 后立即返回最新 overview，renderer 不需要再发一次刷新请求。
    this.systemDomainService.addWorkspaceRoot(request.sessionId, request.path, {
      activate: request.activate,
    })
    return this.systemDomainService.getOverview(request.sessionId)
  }

  public removeWorkspaceRoot(request: SystemWorkspaceRootMutationRequest): SystemOverview {
    // 删除 root 后 active root 可能变化，统一从 domain 取最新 overview。
    this.systemDomainService.removeWorkspaceRoot(request.sessionId, request.path)
    return this.systemDomainService.getOverview(request.sessionId)
  }

  public setActiveWorkspaceRoot(request: SystemWorkspaceRootMutationRequest): SystemOverview {
    // active root 决定后续工具/Workbench 默认操作的项目。
    this.systemDomainService.setActiveWorkspaceRoot(
      request.sessionId,
      request.path,
      request.scope ?? 'project'
    )
    return this.systemDomainService.getOverview(request.sessionId)
  }

  public async setSystemWorkspaceActive(sessionId: string): Promise<SystemOverview> {
    if (this.workspaceRootService.isBrowserModeActive(sessionId)) {
      await this.browserService.leaveBrowserSite(sessionId)
    }
    this.systemDomainService.setSystemWorkspaceActive(sessionId)
    return this.systemDomainService.getOverview(sessionId)
  }

  public async getWorkspaceGitSummary(sessionId: string): Promise<SystemWorkspaceGitSummary> {
    // Git 相关逻辑下沉到 workspaceGitService，SystemService 保持薄门面。
    return this.workspaceGitService.getWorkspaceGitSummary(sessionId)
  }

  public async getWorkspaceGitSummaryAtPath(
    request: SystemWorkspaceGitSummaryAtPathRequest
  ): Promise<SystemWorkspaceGitSummary> {
    return this.workspaceGitService.getWorkspaceGitSummaryAtPath(
      request.sessionId,
      request.rootPath
    )
  }

  public async getWorkspaceGitSummaries(
    sessionId: string
  ): Promise<SystemWorkspaceGitSummariesResult> {
    return this.workspaceGitService.getWorkspaceGitSummaries(sessionId)
  }

  public async getWorkspaceGitLineStats(
    sessionId: string
  ): Promise<SystemWorkspaceGitLineStatsSnapshot> {
    return this.workspaceGitService.getWorkspaceGitLineStats(sessionId)
  }

  public async getWorkspaceGitDiff(
    request: SystemWorkspaceGitDiffRequest
  ): Promise<SystemWorkspaceGitDiffResult> {
    return this.workspaceGitService.getWorkspaceGitDiff(request)
  }

  public async getWorkspaceGitFileAtCommit(
    request: SystemWorkspaceGitFileAtCommitRequest
  ): Promise<SystemWorkspaceGitFileAtCommitResult> {
    return this.workspaceGitService.getWorkspaceGitFileAtCommit(request)
  }

  public async getWorkspaceGitLog(
    request: SystemWorkspaceGitLogRequest
  ): Promise<SystemWorkspaceGitLogResult> {
    return this.workspaceGitService.getWorkspaceGitLog(request)
  }

  public async commitWorkspaceGitChanges(
    sessionId: string,
    locale: AppLocale = 'zh-CN',
    message?: string,
    paths?: readonly string[]
  ): Promise<SystemWorkspaceGitCommitResult> {
    return this.workspaceGitService.commitWorkspaceGitChanges(sessionId, locale, message, paths)
  }

  public async getWorkspaceGitCommitMessage(
    request: SystemWorkspaceGitCommitMessageRequest
  ): Promise<SystemWorkspaceGitCommitMessageResult> {
    return this.workspaceGitService.getWorkspaceGitCommitMessage(request)
  }

  public async performWorkspaceGitFileAction(
    request: SystemWorkspaceGitFileActionRequest
  ): Promise<SystemWorkspaceGitFileActionResult> {
    return this.workspaceGitService.performWorkspaceGitFileAction(request)
  }

  public async initializeWorkspaceGitRepository(
    sessionId: string
  ): Promise<SystemWorkspaceGitInitializeRepositoryResult> {
    return this.workspaceGitService.initializeWorkspaceGitRepository(sessionId)
  }

  public async switchWorkspaceGitBranch(
    sessionId: string,
    branch: string,
    createBranch = false,
    startPoint?: string,
    locale: AppLocale = 'zh-CN'
  ): Promise<SystemWorkspaceGitSwitchBranchResult> {
    return this.workspaceGitService.switchWorkspaceGitBranch(
      sessionId,
      branch,
      createBranch,
      startPoint,
      locale
    )
  }

  public async createWorkspaceGitBranch(
    sessionId: string,
    branch: string
  ): Promise<SystemWorkspaceGitCreateBranchResult> {
    return this.workspaceGitService.createWorkspaceGitBranch(sessionId, branch)
  }

  public async performWorkspaceGitAction(
    sessionId: string,
    action: WorkspaceGitRemoteAction,
    options: WorkspaceGitRemoteActionOptions = {}
  ): Promise<SystemWorkspaceGitActionResult> {
    return this.workspaceGitService.performWorkspaceGitAction(sessionId, action, options)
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

  public async readBrowserWorkspaceFile(
    sessionId: string,
    path: string,
    maxChars?: number
  ): Promise<WorkspaceReadFileResult> {
    return this.browserService.readBrowserWorkspaceFile(sessionId, path, maxChars)
  }

  public async saveBrowserRecipeStepFromSelection(
    request: SystemBrowserSaveRecipeStepRequest
  ): Promise<SystemBrowserSaveRecipeStepResult> {
    return this.browserService.saveRecipeStepFromSelection(request)
  }
}

export { SystemService }
