import { IpcChannel } from '@shared/constants/ipc'
import type {
  BrowserPageNavigationResult,
  BrowserPageWindowState,
  BrowserRecipeSkeletonPreview,
  BrowserScreenshotArtifact,
  BrowserWorkspaceArtifactsOverview,
  SystemBrowserPageNavigationRequest,
  SystemBrowserPagePresentationRequest,
  SystemBrowserRecipeSkeletonPreviewRequest,
  SystemBrowserScreenshotRequest,
  SystemBrowserSiteRequest,
  SystemBrowserWorkspaceArtifactsRequest,
  SystemDefaultEditorOption,
  SystemFileChangePreviewResult,
  SystemFileChangeRequest,
  SystemLocalAttachmentFileRequest,
  SystemLocalAttachmentFileResult,
  SystemOpenPathResult,
  SystemOverview,
  SystemPathActionRequest,
  SystemProjectRescanResult,
  SystemRelaunchAppRequest,
  SystemRestoreFileChangeResult,
  SystemRevealPathResult,
  SystemRollbackFileChangeResult,
  SystemSessionRequest,
  SystemShellEnvironmentRefreshResult,
  SystemToolInstallRequest,
  SystemToolInstallResult,
  SystemWindowScreenshotResult,
  SystemWorkspaceGitActionRequest,
  SystemWorkspaceGitActionResult,
  SystemWorkspaceGitCommitMessageRequest,
  SystemWorkspaceGitCommitMessageResult,
  SystemWorkspaceGitCommitRequest,
  SystemWorkspaceGitCommitResult,
  SystemWorkspaceGitCreateBranchRequest,
  SystemWorkspaceGitCreateBranchResult,
  SystemWorkspaceGitDiffRequest,
  SystemWorkspaceGitDiffResult,
  SystemWorkspaceGitFileActionRequest,
  SystemWorkspaceGitFileActionResult,
  SystemWorkspaceGitLogRequest,
  SystemWorkspaceGitLogResult,
  SystemWorkspaceGitSummariesResult,
  SystemWorkspaceGitSummary,
  SystemWorkspaceGitSummaryAtPathRequest,
  SystemWorkspaceGitSwitchBranchRequest,
  SystemWorkspaceGitSwitchBranchResult,
  SystemWorkspaceRootMutationRequest,
} from '@shared/types'

import { IpcEndpoint } from '../ipc/Base'
import type { RegisterIpcResult } from '../ipc/Registrar'

import type { SystemService } from './service/SystemService'
import {
  captureSenderWindow,
  normalizeSystemBrowserScreenshotRequest,
  openMicrophoneSettings,
  pickDirectory,
  relaunchDevelopmentApp,
  withResolvedSystemSession,
} from './IpcHelpers'

class SystemIpc extends IpcEndpoint {
  constructor(private readonly systemService: SystemService) {
    super()
  }

  protected registerHandlers(): void {
    const register: RegisterIpcResult = (channel, handler) => {
      this.handleResult(channel, handler)
    }

    registerOverviewIpc(register, this.systemService)
    registerBrowserIpc(register, this.systemService)
    registerFileIpc(register, this.systemService)
    registerAppIpc(register, this.systemService)
    registerWorkspaceIpc(register, this.systemService)
    registerGitIpc(register, this.systemService)
  }
}

function registerOverviewIpc(register: RegisterIpcResult, systemService: SystemService): void {
  register(
    IpcChannel.System_GetOverview,
    (event, request?: SystemSessionRequest): SystemOverview =>
      systemService.getOverview(withResolvedSystemSession(event, request).sessionId)
  )

  register(
    IpcChannel.System_ListDefaultEditors,
    (): Promise<SystemDefaultEditorOption[]> => systemService.listDefaultEditors()
  )

  register(
    IpcChannel.System_RescanProjectDiscovery,
    (event, request?: SystemSessionRequest): Promise<SystemProjectRescanResult> =>
      systemService.rescanProjectDiscovery(withResolvedSystemSession(event, request).sessionId)
  )

  register(
    IpcChannel.System_DeleteSession,
    (event, request?: SystemSessionRequest): Promise<void> =>
      systemService.deleteSession(withResolvedSystemSession(event, request).sessionId)
  )

  register(
    IpcChannel.System_RefreshShellEnvironment,
    (): Promise<SystemShellEnvironmentRefreshResult> => systemService.refreshShellEnvironment()
  )

  register(
    IpcChannel.System_InstallTool,
    (_event, request: SystemToolInstallRequest): Promise<SystemToolInstallResult> =>
      systemService.installTool(request)
  )
}

function registerBrowserIpc(register: RegisterIpcResult, systemService: SystemService): void {
  register(
    IpcChannel.System_GetBrowserWorkspaceArtifacts,
    async (
      event,
      request?: SystemBrowserWorkspaceArtifactsRequest
    ): Promise<BrowserWorkspaceArtifactsOverview> => {
      const normalized = withResolvedSystemSession<SystemBrowserWorkspaceArtifactsRequest>(
        event,
        request
      )
      return systemService.getBrowserWorkspaceArtifacts(
        normalized.sessionId,
        normalized.kind,
        normalized.limit
      )
    }
  )

  register(
    IpcChannel.System_GetBrowserRecipeSkeletonPreview,
    (
      event,
      request: SystemBrowserRecipeSkeletonPreviewRequest
    ): Promise<BrowserRecipeSkeletonPreview> => {
      const normalized = withResolvedSystemSession(event, request)
      return systemService.getBrowserRecipeSkeletonPreview(normalized.sessionId, normalized.path)
    }
  )

  register(
    IpcChannel.System_AttachBrowserPage,
    (event, request: SystemBrowserPagePresentationRequest): Promise<BrowserPageWindowState> =>
      systemService.attachBrowserPage(withResolvedSystemSession(event, request))
  )

  register(
    IpcChannel.System_DetachBrowserPage,
    (event, request?: SystemSessionRequest): Promise<BrowserPageWindowState> =>
      systemService.detachBrowserPage(withResolvedSystemSession(event, request).sessionId)
  )

  register(
    IpcChannel.System_NavigateBrowserPage,
    (event, request: SystemBrowserPageNavigationRequest): Promise<BrowserPageNavigationResult> =>
      systemService.navigateBrowserPage(withResolvedSystemSession(event, request))
  )

  register(
    IpcChannel.System_EnterBrowserSite,
    (event, request: SystemBrowserSiteRequest): SystemOverview =>
      systemService.enterBrowserSite(withResolvedSystemSession(event, request))
  )

  register(
    IpcChannel.System_CaptureBrowserPageScreenshot,
    (event, request?: SystemBrowserScreenshotRequest): Promise<BrowserScreenshotArtifact> =>
      systemService.captureBrowserPageScreenshot(
        normalizeSystemBrowserScreenshotRequest(event, request)
      )
  )

  register(
    IpcChannel.System_LeaveBrowserSite,
    (event, request?: SystemSessionRequest): Promise<SystemOverview> =>
      systemService.leaveBrowserSite(withResolvedSystemSession(event, request).sessionId)
  )
}

function registerFileIpc(register: RegisterIpcResult, systemService: SystemService): void {
  register(
    IpcChannel.System_OpenPath,
    (event, request: SystemPathActionRequest): Promise<SystemOpenPathResult> =>
      systemService.openPath(withResolvedSystemSession(event, request))
  )

  register(
    IpcChannel.System_RevealPath,
    (event, request: SystemPathActionRequest): Promise<SystemRevealPathResult> =>
      systemService.revealPath(withResolvedSystemSession(event, request))
  )

  register(
    IpcChannel.System_ReadLocalAttachmentFile,
    (event, request: SystemLocalAttachmentFileRequest): Promise<SystemLocalAttachmentFileResult> =>
      systemService.readLocalAttachmentFile(withResolvedSystemSession(event, request))
  )

  register(
    IpcChannel.System_GetFileChangePreview,
    (event, request: SystemFileChangeRequest): Promise<SystemFileChangePreviewResult> =>
      systemService.getFileChangePreview(withResolvedSystemSession(event, request))
  )

  register(
    IpcChannel.System_RollbackFileChange,
    (event, request: SystemFileChangeRequest): Promise<SystemRollbackFileChangeResult> =>
      systemService.rollbackFileChange(withResolvedSystemSession(event, request))
  )

  register(
    IpcChannel.System_RestoreFileChange,
    (event, request: SystemFileChangeRequest): Promise<SystemRestoreFileChangeResult> =>
      systemService.restoreFileChange(withResolvedSystemSession(event, request))
  )
}

function registerAppIpc(register: RegisterIpcResult, systemService: SystemService): void {
  const log = Log.tag('SystemAppIpc')

  register(IpcChannel.System_GetDevelopmentWorkspaceRoot, (): string | null =>
    systemService.getDevelopmentWorkspaceRoot()
  )

  register(
    IpcChannel.System_CaptureWindow,
    (event): Promise<SystemWindowScreenshotResult> => captureSenderWindow(event)
  )

  register(
    IpcChannel.System_RelaunchApp,
    (_event, request?: SystemRelaunchAppRequest): Promise<void> =>
      relaunchDevelopmentApp(log, request)
  )

  register(IpcChannel.System_OpenMicrophoneSettings, (): Promise<void> => openMicrophoneSettings())

  register(IpcChannel.System_PickDirectory, (): Promise<string | null> => pickDirectory(log))
}

function registerWorkspaceIpc(register: RegisterIpcResult, systemService: SystemService): void {
  register(
    IpcChannel.System_AddWorkspaceRoot,
    (event, request: SystemWorkspaceRootMutationRequest): SystemOverview =>
      systemService.addWorkspaceRoot(withResolvedSystemSession(event, request))
  )

  register(
    IpcChannel.System_RemoveWorkspaceRoot,
    (event, request: SystemWorkspaceRootMutationRequest): SystemOverview =>
      systemService.removeWorkspaceRoot(withResolvedSystemSession(event, request))
  )

  register(
    IpcChannel.System_SetActiveWorkspaceRoot,
    (event, request: SystemWorkspaceRootMutationRequest): SystemOverview =>
      systemService.setActiveWorkspaceRoot(withResolvedSystemSession(event, request))
  )
}

function registerGitIpc(register: RegisterIpcResult, systemService: SystemService): void {
  register(
    IpcChannel.System_GetWorkspaceGitSummary,
    (event, request?: SystemSessionRequest): Promise<SystemWorkspaceGitSummary> =>
      systemService.getWorkspaceGitSummary(withResolvedSystemSession(event, request).sessionId)
  )

  register(
    IpcChannel.System_GetWorkspaceGitSummaryAtPath,
    (
      event,
      request: SystemWorkspaceGitSummaryAtPathRequest
    ): Promise<SystemWorkspaceGitSummary> => {
      const { rootPath, ...normalized } = withResolvedSystemSession(event, request)
      return systemService.getWorkspaceGitSummaryAtPath({
        ...normalized,
        rootPath: rootPath || '',
      })
    }
  )

  register(
    IpcChannel.System_GetWorkspaceGitSummaries,
    (event, request?: SystemSessionRequest): Promise<SystemWorkspaceGitSummariesResult> =>
      systemService.getWorkspaceGitSummaries(withResolvedSystemSession(event, request).sessionId)
  )

  register(
    IpcChannel.System_GetWorkspaceGitDiff,
    (event, request: SystemWorkspaceGitDiffRequest): Promise<SystemWorkspaceGitDiffResult> =>
      systemService.getWorkspaceGitDiff(withResolvedSystemSession(event, request))
  )

  register(
    IpcChannel.System_GetWorkspaceGitLog,
    (event, request: SystemWorkspaceGitLogRequest): Promise<SystemWorkspaceGitLogResult> =>
      systemService.getWorkspaceGitLog(withResolvedSystemSession(event, request))
  )

  register(
    IpcChannel.System_GenerateWorkspaceGitCommitMessage,
    (
      event,
      request: SystemWorkspaceGitCommitMessageRequest
    ): Promise<SystemWorkspaceGitCommitMessageResult> =>
      systemService.getWorkspaceGitCommitMessage(withResolvedSystemSession(event, request))
  )

  register(
    IpcChannel.System_CommitWorkspaceGitChanges,
    async (
      event,
      request?: SystemWorkspaceGitCommitRequest
    ): Promise<SystemWorkspaceGitCommitResult> => {
      const normalized = withResolvedSystemSession<SystemWorkspaceGitCommitRequest>(event, request)
      return systemService.commitWorkspaceGitChanges(
        normalized.sessionId,
        normalized.locale,
        normalized.message,
        normalized.paths
      )
    }
  )

  register(
    IpcChannel.System_PerformWorkspaceGitFileAction,
    (
      event,
      request: SystemWorkspaceGitFileActionRequest
    ): Promise<SystemWorkspaceGitFileActionResult> =>
      systemService.performWorkspaceGitFileAction(withResolvedSystemSession(event, request))
  )

  register(
    IpcChannel.System_SwitchWorkspaceGitBranch,
    async (
      event,
      request: SystemWorkspaceGitSwitchBranchRequest
    ): Promise<SystemWorkspaceGitSwitchBranchResult> => {
      const normalized = withResolvedSystemSession(event, request)
      return systemService.switchWorkspaceGitBranch(
        normalized.sessionId,
        normalized.branch,
        normalized.create,
        normalized.locale
      )
    }
  )

  register(
    IpcChannel.System_CreateWorkspaceGitBranch,
    async (
      event,
      request: SystemWorkspaceGitCreateBranchRequest
    ): Promise<SystemWorkspaceGitCreateBranchResult> => {
      const normalized = withResolvedSystemSession(event, request)
      return systemService.createWorkspaceGitBranch(normalized.sessionId, normalized.branch)
    }
  )

  register(
    IpcChannel.System_PerformWorkspaceGitAction,
    async (
      event,
      request: SystemWorkspaceGitActionRequest
    ): Promise<SystemWorkspaceGitActionResult> => {
      const normalized = withResolvedSystemSession(event, request)
      return systemService.performWorkspaceGitAction(normalized.sessionId, normalized.action)
    }
  )
}

export { SystemIpc, SystemIpc as SystemIpcAdapter }
