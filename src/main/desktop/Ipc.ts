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
  BrowserUserScriptMutationResult,
  BrowserViewportResult,
  BrowserWorkspaceArtifactsOverview,
} from '@velaros-ai/browser/core'
import { isArray, isBlank, isString, isTrue, Log } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import type { ProjectReadFileResult } from '@velaros-ai/project'
import type {
  SystemBackgroundTaskRecord,
  SystemBackgroundTaskTerminateRequest,
  SystemBackgroundTaskTerminateResult,
  SystemOpenPathResult,
  SystemRevealPathResult,
  SystemShellEnvironmentRefreshResult,
  SystemToolInstallRequest,
  SystemToolInstallResult,
} from '@velaros-ai/system'

import type {
  DesktopBackgroundTaskQueryOptions,
  DesktopProjectRescanResult,
  DesktopSpaceOverview,
} from '@velaros/ipc'
import type {
  DesktopBrowserPageLaunchRequest,
  DesktopBrowserPageNavigationRequest,
  DesktopBrowserPagePresentationRequest,
  DesktopBrowserPageRuntimeRequest,
  DesktopBrowserRecipeSkeletonPreviewRequest,
  DesktopBrowserScreenshotRequest,
  DesktopBrowserSiteRequest,
  DesktopBrowserUserScriptsRequest,
  DesktopBrowserViewportRequest,
  DesktopBrowserWorkspaceArtifactsRequest,
  DesktopBrowserWorkspaceFileRequest,
  DesktopProjectFileChangePreviewResult,
  DesktopProjectFileChangeRequest,
  DesktopProjectFileRestoreResult,
  DesktopProjectFileRollbackResult,
  DesktopProjectGitCommitMessageRequest,
  DesktopProjectGitCommitMessageResult,
  DesktopProjectGitCommitRequest,
  DesktopProjectGitCommitResult,
  DesktopProjectGitCreateBranchRequest,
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
  DesktopProjectGitRemoteActionRequest,
  DesktopProjectGitRemoteActionResult,
  DesktopProjectGitSummariesResult,
  DesktopProjectGitSummary,
  DesktopProjectGitSummaryAtPathRequest,
  DesktopProjectGitSwitchBranchRequest,
  DesktopProjectGitSwitchBranchResult,
  DesktopProjectRootMutationRequest,
  DesktopSessionRequest,
  MicrophonePermissionStatus,
  ScreenRecordingPermissionStatus,
  SystemLocalAttachmentFileRequest,
  SystemLocalAttachmentFileResult,
  SystemLocalAttachmentFileWriteRequest,
  SystemLocalAttachmentFileWriteResult,
  SystemLocalSpeechTranscriptionRequest,
  SystemLocalSpeechTranscriptionResult,
  SystemNotificationPermissionStatus,
  SystemPathActionRequest,
  SystemRelaunchAppRequest,
  SystemSessionBackgroundTasksTerminateRequest,
  SystemSessionBackgroundTasksTerminateResult,
  SystemWindowScreenshotResult,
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
import type { AppResourcePluginCatalog } from '@velaros/ipc'
import { IpcChannel } from '@velaros/ipc'

import { isAppResourcePluginId } from '@shared/constants/appResourcePlugins'
import { userFacingError } from '@shared/errors/UserFacingError'

import type { ConfigService } from '../config/Service'
import { IpcEndpoint } from '../ipc/Base'
import { typedIpc } from '../ipc/TypedIpc'
import type { ModCapabilityBrokerPorts } from '../kernel/ModCapabilityBroker'
import { invokeModCapability } from '../kernel/ModCapabilityBroker'
import type { DesktopModService } from '../kernel/ModService'
import type { OfficialModMarketClient } from '../kernel/OfficialModMarketClient'
import type { AppResourcePluginInstaller } from '../resources/AppResourcePluginInstaller'
import type { AppResourcePluginService } from '../resources/AppResourcePluginService'
import type { WhisperTranscriptionService } from '../storage/speech/WhisperTranscriptionService'

import type { DesktopSpaceService } from './DesktopSpaceService'
import {
  captureSenderWindow,
  createProjectDirectory,
  getAccessibilityPermissionStatus,
  getMicrophonePermissionStatus,
  getScreenRecordingPermissionStatus,
  normalizeDesktopBrowserScreenshotRequest,
  openMicrophoneSettings,
  pickDirectory,
  pickVelarModArchive,
  relaunchDevelopmentApp,
  requestAccessibilityPermission,
  requestMicrophonePermission,
  requestScreenRecordingPermission,
  requestSystemNotificationPermission,
  withResolvedDesktopSession,
} from './IpcHelpers'

class DesktopIpc extends IpcEndpoint {
  constructor(
    private readonly desktopSpaceService: DesktopSpaceService,
    private readonly appResourcePluginService: AppResourcePluginService,
    private readonly appResourcePluginInstaller: AppResourcePluginInstaller,
    private readonly configService: ConfigService,
    private readonly whisperTranscriptionService: WhisperTranscriptionService,
    private readonly modService: DesktopModService,
    private readonly officialModMarketClient: OfficialModMarketClient,
    private readonly modCapabilityBroker: ModCapabilityBrokerPorts
  ) {
    super()
  }

  protected registerHandlers(): void {
    this.registerAppResourcePluginIpc()
    this.registerModIpc()
    this.registerBackgroundTaskPushEvents()
    this.registerOverviewIpc()
    this.registerBrowserIpc()
    this.registerFileIpc()
    this.registerAppIpc()
    this.registerWorkspaceIpc()
    this.registerGitIpc()
  }

  /**
   * 资源插件安装/启停链路。
   *
   * install 为长任务：请求立即返回带 downloading 状态的 catalog，
   * 后续进度和完成态通过 System_AppResourcePluginsChanged 推送。
   */
  private registerAppResourcePluginIpc(): void {
    this.appResourcePluginInstaller.subscribe(() => this.broadcastAppResourcePluginsChanged())

    this.handleResult(IpcChannel.System_InstallAppResourcePlugin, (_event, request) => {
      if (!isAppResourcePluginId(request?.id)) {
        throw new AppError('VALIDATION', `未知资源插件：${String(request?.id)}`)
      }

      // 后台执行；失败会落在 installer 的 failed 状态并随事件推送。
      void this.appResourcePluginInstaller.install(request.id)
      return this.appResourcePluginService.listCatalog()
    })

    this.handleResult(IpcChannel.System_SetAppResourcePluginEnabled, (_event, request) => {
      if (!isAppResourcePluginId(request?.id)) {
        throw new AppError('VALIDATION', `未知资源插件：${String(request?.id)}`)
      }

      // 启停副作用链单源：AppResourcePluginService.setEnabled（config 落盘 → runtime 停用集
      // → 运行时重同步 → 全窗口广播），hook plugin_op 走同一方法，两面状态不分叉。
      return this.appResourcePluginService.setEnabled(request.id, isTrue(request.enabled))
    })
  }

  private broadcastAppResourcePluginsChanged(catalog?: AppResourcePluginCatalog): void {
    typedIpc.renderer.broadcast(
      IpcChannel.System_AppResourcePluginsChanged,
      catalog ?? this.appResourcePluginService.listCatalog()
    )
  }

  /**
   * mod 注册表链路（设置页开发者视图）。
   *
   * 列表把两级注册机合成一份视图：本地 pack 清单 × Agent 领域轴装载结果。
   * 清单读不动时不报错，返回带 degradedReason 的降级视图，页面照常渲染随包 mod。
   */
  private registerModIpc(): void {
    const log = Log.tag('DesktopIpc')
    this.handleResult(IpcChannel.System_ListMods, () => this.modService.getOverview())
    this.handleResult(IpcChannel.System_ListOfficialModMarket, () =>
      this.officialModMarketClient.listCatalog()
    )
    this.handleResult(IpcChannel.System_DownloadOfficialMod, (_event, request) => {
      if (!isString(request?.id) || isBlank(request.id)) {
        throw new AppError('VALIDATION', 'Mod id is required')
      }
      return this.officialModMarketClient.downloadAndScan(request.id)
    })
    this.handleResult(IpcChannel.System_SetModEnabled, (_event, request) => {
      if (!isString(request?.id) || isBlank(request.id)) {
        throw new AppError('VALIDATION', 'Mod id is required')
      }
      return this.modService.setEnabled(request.id, isTrue(request.enabled))
    })
    this.handleResult(IpcChannel.System_ScanModArchive, async (_event, request) => {
      const archivePath =
        isString(request?.path) && !isBlank(request.path)
          ? request.path
          : await pickVelarModArchive(log)
      if (!archivePath)
        throw userFacingError('VALIDATION', '已取消选择 Mod 安装包', {
          key: 'errors.mod.archivePickCancelled',
        })
      return this.modService.scanArchive(archivePath)
    })
    this.handleResult(IpcChannel.System_InstallScannedModArchive, async (_event, request) => {
      if (!isString(request?.scanId) || isBlank(request.scanId)) {
        throw new AppError('VALIDATION', 'Mod scan id is required')
      }
      if (!isString(request.digest) || isBlank(request.digest)) {
        throw new AppError('VALIDATION', 'Mod archive digest is required')
      }
      if (!isArray(request.grantedPermissions) || !request.grantedPermissions.every(isString)) {
        throw new AppError('VALIDATION', 'Granted Mod permissions must be a string array')
      }
      const result = await this.modService.installScannedArchive({
        scanId: request.scanId,
        digest: request.digest,
        trustConfirmed: isTrue(request.trustConfirmed),
        grantedPermissions: request.grantedPermissions,
        enable: request.enable !== false,
      })
      return { packId: result.pack.id, reloadRequired: result.reloadRequired }
    })
    this.handleResult(IpcChannel.System_UninstallMod, async (_event, request) => {
      if (!isString(request?.id) || isBlank(request.id)) {
        throw new AppError('VALIDATION', 'Mod id is required')
      }
      // 两段式卸载第二段（§3.7）：clearData 显式为真才删产物，默认保留。
      return this.modService.uninstall(request.id, { clearData: isTrue(request.clearData) })
    })
    this.handleResult(IpcChannel.System_RollbackMod, async (_event, request) => {
      if (!isString(request?.id) || isBlank(request.id)) {
        throw new AppError('VALIDATION', 'Mod id is required')
      }
      const result = await this.modService.rollback(request.id)
      return { packId: result.pack.id, reloadRequired: result.reloadRequired }
    })
    // Ring 0 授权的常规**撤销**面。导入时的初始授权只存在于上面的扫描票据事务中；这里仍不提供
    // 一个脱离 manifest/摘要/安装动作的通用 grant 口。
    this.handleResult(IpcChannel.System_RevokeModPermission, (_event, request) => {
      if (!isString(request?.modId) || isBlank(request.modId)) {
        throw new AppError('VALIDATION', 'Mod id is required')
      }
      if (!isString(request.permission) || isBlank(request.permission)) {
        throw new AppError('VALIDATION', 'Permission is required')
      }
      return this.modService.revokeModPermission(request.modId, request.permission)
    })
    // 壳 UI 贡献的 `invoke-capability` 出口（蓝图 10.4）：判定链整条在
    // `invokeModCapability` 里，本处只做 IPC 边界的形状校验——把判定拆到两处，
    // 「默认 deny」就会有两个版本。
    this.handleResult(IpcChannel.System_InvokeModCapability, (_event, request) => {
      if (!isString(request?.capabilityId) || !isString(request.operation)) {
        throw new AppError(
          'VALIDATION',
          'Mod capability invocation requires capabilityId/operation'
        )
      }
      return invokeModCapability(request, this.modCapabilityBroker)
    })
  }

  private registerBackgroundTaskPushEvents(): void {
    this.desktopSpaceService.subscribeBackgroundTaskChanges((payload) => {
      typedIpc.renderer.broadcast(IpcChannel.System_BackgroundTasksChanged, payload)
    })
  }

  private registerOverviewIpc(): void {
    this.handleResult(
      IpcChannel.Desktop_GetSpaceOverview,
      (event, request?: DesktopSessionRequest): DesktopSpaceOverview =>
        this.desktopSpaceService.getOverview(withResolvedDesktopSession(event, request).sessionId)
    )

    this.handleResult(IpcChannel.System_ListAppResourcePlugins, (): AppResourcePluginCatalog =>
      this.appResourcePluginService.listCatalog()
    )

    this.handleResult(
      IpcChannel.Project_RescanDiscovery,
      (
        event,
        request?: LooseOptional<DesktopSessionRequest>
      ): Promise<DesktopProjectRescanResult> =>
        this.desktopSpaceService.rescanProjectDiscovery(
          withResolvedDesktopSession(event, request || undefined).sessionId
        )
    )

    this.handleResult(
      IpcChannel.System_DeleteSession,
      (event, request?: DesktopSessionRequest): Promise<void> =>
        this.desktopSpaceService.deleteSession(withResolvedDesktopSession(event, request).sessionId)
    )

    this.handleResult(
      IpcChannel.System_ListBackgroundTasks,
      (
        event,
        request?: DesktopBackgroundTaskQueryOptions
      ): Promise<SystemBackgroundTaskRecord[]> => {
        const normalized = request?.sessionIds?.length
          ? request
          : withResolvedDesktopSession(event, request || undefined)
        return this.desktopSpaceService.listBackgroundTasks(normalized)
      }
    )

    this.handleResult(
      IpcChannel.System_ListAllBackgroundTasks,
      (
        _event,
        request?: Omit<DesktopBackgroundTaskQueryOptions, 'sessionId' | 'sessionIds'>
      ): Promise<SystemBackgroundTaskRecord[]> =>
        // 不绑定会话，列出全部受管后台任务，供「任务」面板做全局视图。
        this.desktopSpaceService.listBackgroundTasks(request)
    )

    this.handleResult(
      IpcChannel.System_TerminateBackgroundTask,
      (
        event,
        request: SystemBackgroundTaskTerminateRequest
      ): Promise<SystemBackgroundTaskTerminateResult> =>
        this.desktopSpaceService.terminateBackgroundTask(withResolvedDesktopSession(event, request))
    )

    this.handleResult(
      IpcChannel.System_TerminateSessionBackgroundTasks,
      (
        event,
        request?: SystemSessionBackgroundTasksTerminateRequest
      ): Promise<SystemSessionBackgroundTasksTerminateResult> =>
        this.desktopSpaceService.terminateSessionBackgroundTasks(
          withResolvedDesktopSession(event, request)
        )
    )

    this.handleResult(
      IpcChannel.System_RefreshShellEnvironment,
      (): Promise<SystemShellEnvironmentRefreshResult> =>
        this.desktopSpaceService.refreshShellEnvironment()
    )

    this.handleResult(
      IpcChannel.System_InstallTool,
      (_event, request: SystemToolInstallRequest): Promise<SystemToolInstallResult> =>
        this.desktopSpaceService.installTool(request)
    )
  }

  private registerBrowserIpc(): void {
    this.handleResult(
      IpcChannel.Browser_GetWorkspaceArtifacts,
      async (
        event,
        request?: DesktopBrowserWorkspaceArtifactsRequest
      ): Promise<BrowserWorkspaceArtifactsOverview> => {
        const normalized = withResolvedDesktopSession<DesktopBrowserWorkspaceArtifactsRequest>(
          event,
          request
        )
        return this.desktopSpaceService.getBrowserWorkspaceArtifacts(
          normalized.sessionId,
          normalized.kind,
          normalized.limit
        )
      }
    )

    this.handleResult(
      IpcChannel.Browser_ManageUserScripts,
      (
        event,
        request: DesktopBrowserUserScriptsRequest
      ): Promise<BrowserUserScriptMutationResult> => {
        const normalized = withResolvedDesktopSession(event, request)
        return this.desktopSpaceService.manageBrowserUserScripts(
          normalized.sessionId,
          normalized.request
        )
      }
    )

    this.handleResult(
      IpcChannel.Browser_ReadWorkspaceFile,
      (event, request: DesktopBrowserWorkspaceFileRequest): Promise<ProjectReadFileResult> => {
        const normalized = withResolvedDesktopSession(event, request)
        return this.desktopSpaceService.readBrowserWorkspaceFile(
          normalized.sessionId,
          normalized.path,
          normalized.maxChars
        )
      }
    )

    this.handleResult(
      IpcChannel.Browser_GetRecipeSkeletonPreview,
      (
        event,
        request: DesktopBrowserRecipeSkeletonPreviewRequest
      ): Promise<BrowserRecipeSkeletonPreview> => {
        const normalized = withResolvedDesktopSession(event, request)
        return this.desktopSpaceService.getBrowserRecipeSkeletonPreview(
          normalized.sessionId,
          normalized.path
        )
      }
    )

    this.handleResult(
      IpcChannel.Browser_DryRunRecipe,
      (
        event,
        request: DesktopBrowserRecipeSkeletonPreviewRequest
      ): Promise<BrowserRecipeDryRunSummary> => {
        const normalized = withResolvedDesktopSession(event, request)
        return this.desktopSpaceService.dryRunBrowserRecipe(normalized.sessionId, normalized.path)
      }
    )

    this.handleResult(
      IpcChannel.Browser_SaveRecipeStepFromSelection,
      (event, request: BrowserSaveRecipeStepRequest): Promise<BrowserSaveRecipeStepResult> =>
        this.desktopSpaceService.saveBrowserRecipeStepFromSelection(
          withResolvedDesktopSession(event, request)
        )
    )

    this.handleResult(
      IpcChannel.Browser_AttachPage,
      (event, request: DesktopBrowserPagePresentationRequest): Promise<BrowserPageWindowState> =>
        this.desktopSpaceService.attachBrowserPage(withResolvedDesktopSession(event, request))
    )

    this.handleResult(
      IpcChannel.Browser_LaunchExternalPage,
      (event, request?: DesktopBrowserPageLaunchRequest): Promise<BrowserPageWindowState> =>
        this.desktopSpaceService.launchExternalBrowserPage(
          withResolvedDesktopSession(event, request)
        )
    )

    this.handleResult(
      IpcChannel.Browser_DetachPage,
      (event, request?: DesktopBrowserPageRuntimeRequest): Promise<BrowserPageWindowState> =>
        this.desktopSpaceService.detachBrowserPage(withResolvedDesktopSession(event, request))
    )

    this.handleResult(
      IpcChannel.Browser_NavigatePage,
      (event, request: DesktopBrowserPageNavigationRequest): Promise<BrowserPageNavigationResult> =>
        this.desktopSpaceService.navigateBrowserPage(withResolvedDesktopSession(event, request))
    )

    this.handleResult(
      IpcChannel.Browser_SetViewport,
      (event, request: DesktopBrowserViewportRequest): Promise<BrowserViewportResult> =>
        this.desktopSpaceService.setBrowserViewport(withResolvedDesktopSession(event, request))
    )

    this.handleResult(
      IpcChannel.Browser_EnterSite,
      (event, request: DesktopBrowserSiteRequest): DesktopSpaceOverview =>
        this.desktopSpaceService.enterBrowserSite(withResolvedDesktopSession(event, request))
    )

    this.handleResult(
      IpcChannel.Browser_CapturePageScreenshot,
      (event, request?: DesktopBrowserScreenshotRequest): Promise<BrowserScreenshotArtifact> =>
        this.desktopSpaceService.captureBrowserPageScreenshot(
          normalizeDesktopBrowserScreenshotRequest(event, request)
        )
    )

    this.handleResult(
      IpcChannel.Browser_LeaveSite,
      (event, request?: DesktopSessionRequest): Promise<DesktopSpaceOverview> =>
        this.desktopSpaceService.leaveBrowserSite(
          withResolvedDesktopSession(event, request).sessionId
        )
    )
  }

  private registerFileIpc(): void {
    this.handleResult(
      IpcChannel.System_OpenPath,
      (event, request: SystemPathActionRequest): Promise<SystemOpenPathResult> =>
        this.desktopSpaceService.openPath(withResolvedDesktopSession(event, request))
    )

    this.handleResult(
      IpcChannel.System_RevealPath,
      (event, request: SystemPathActionRequest): Promise<SystemRevealPathResult> =>
        this.desktopSpaceService.revealPath(withResolvedDesktopSession(event, request))
    )

    this.handleResult(
      IpcChannel.System_ReadLocalAttachmentFile,
      (
        event,
        request: SystemLocalAttachmentFileRequest
      ): Promise<SystemLocalAttachmentFileResult> =>
        this.desktopSpaceService.readLocalAttachmentFile(withResolvedDesktopSession(event, request))
    )

    this.handleResult(
      IpcChannel.System_WriteLocalAttachmentFile,
      (
        event,
        request: SystemLocalAttachmentFileWriteRequest
      ): Promise<SystemLocalAttachmentFileWriteResult> =>
        this.desktopSpaceService.writeLocalAttachmentFile(
          withResolvedDesktopSession(event, request)
        )
    )

    this.handleResult(
      IpcChannel.Project_GetFileChangePreview,
      (
        event,
        request: DesktopProjectFileChangeRequest
      ): Promise<DesktopProjectFileChangePreviewResult> =>
        this.desktopSpaceService.getFileChangePreview(withResolvedDesktopSession(event, request))
    )

    this.handleResult(
      IpcChannel.Project_RollbackFileChange,
      (
        event,
        request: DesktopProjectFileChangeRequest
      ): Promise<DesktopProjectFileRollbackResult> =>
        this.desktopSpaceService.rollbackFileChange(withResolvedDesktopSession(event, request))
    )

    this.handleResult(
      IpcChannel.Project_RestoreFileChange,
      (event, request: DesktopProjectFileChangeRequest): Promise<DesktopProjectFileRestoreResult> =>
        this.desktopSpaceService.restoreFileChange(withResolvedDesktopSession(event, request))
    )

    this.handleResult(
      IpcChannel.Project_CaptureCheckpoint,
      (
        event,
        request: DesktopProjectCheckpointCaptureRequest
      ): Promise<DesktopProjectCheckpointCaptureResult> =>
        this.desktopSpaceService.captureProjectCheckpoint(
          withResolvedDesktopSession(event, request)
        )
    )

    this.handleResult(
      IpcChannel.Project_RestoreCheckpoint,
      (
        event,
        request: DesktopProjectCheckpointRestoreRequest
      ): Promise<DesktopProjectCheckpointRestoreResult> =>
        this.desktopSpaceService.restoreProjectCheckpoint(
          withResolvedDesktopSession(event, request)
        )
    )

    this.handleResult(
      IpcChannel.Project_DiffCheckpoint,
      (
        event,
        request: DesktopProjectCheckpointDiffRequest
      ): Promise<DesktopProjectCheckpointDiffResult> =>
        this.desktopSpaceService.diffProjectCheckpoint(withResolvedDesktopSession(event, request))
    )

    this.handleResult(
      IpcChannel.Project_DeleteCheckpoint,
      (event, request: DesktopProjectCheckpointDeleteRequest): Promise<void> =>
        this.desktopSpaceService.deleteProjectCheckpoint(withResolvedDesktopSession(event, request))
    )

    this.handleResult(
      IpcChannel.Project_CaptureRunChanges,
      (
        event,
        request: DesktopProjectRunChangesCaptureRequest
      ): Promise<DesktopProjectRunChangesCaptureResult> =>
        this.desktopSpaceService.captureProjectRunChanges(
          withResolvedDesktopSession(event, request)
        )
    )

    this.handleResult(
      IpcChannel.Project_RestoreCheckpointPaths,
      (
        event,
        request: DesktopProjectCheckpointPathRestoreRequest
      ): Promise<DesktopProjectCheckpointPathRestoreResult> =>
        this.desktopSpaceService.restoreProjectCheckpointPaths(
          withResolvedDesktopSession(event, request)
        )
    )
  }

  private registerAppIpc(): void {
    const log = Log.tag('SystemAppIpc')

    this.handleResult(IpcChannel.Development_GetWorkspaceRoot, (): Nullable<string> =>
      this.desktopSpaceService.getDevelopmentWorkspaceRoot()
    )

    this.handleResult(
      IpcChannel.System_CaptureWindow,
      (event): Promise<SystemWindowScreenshotResult> => captureSenderWindow(event)
    )

    this.handleResult(
      IpcChannel.System_RelaunchApp,
      (_event, request?: LooseOptional<SystemRelaunchAppRequest>): Promise<void> =>
        relaunchDevelopmentApp(log, request || undefined)
    )

    this.handleResult(IpcChannel.System_OpenMicrophoneSettings, (): Promise<void> =>
      openMicrophoneSettings()
    )

    this.handleResult(
      IpcChannel.System_GetMicrophonePermissionStatus,
      (): MicrophonePermissionStatus => getMicrophonePermissionStatus()
    )

    this.handleResult(
      IpcChannel.System_RequestMicrophonePermission,
      (): Promise<MicrophonePermissionStatus> => requestMicrophonePermission()
    )

    this.handleResult(
      IpcChannel.System_TranscribeLocalSpeech,
      (
        _event,
        request: SystemLocalSpeechTranscriptionRequest
      ): Promise<SystemLocalSpeechTranscriptionResult> =>
        this.whisperTranscriptionService.transcribe(request)
    )

    this.handleResult(
      IpcChannel.System_RequestNotificationPermission,
      (): Promise<SystemNotificationPermissionStatus> =>
        requestSystemNotificationPermission(
          this.configService.systemConfig.advancedRuntime.systemNotificationsPermissionStatus
        )
    )

    this.handleResult(
      IpcChannel.System_GetScreenRecordingPermissionStatus,
      (): ScreenRecordingPermissionStatus => getScreenRecordingPermissionStatus()
    )

    this.handleResult(
      IpcChannel.System_RequestScreenRecordingPermission,
      (): Promise<ScreenRecordingPermissionStatus> => requestScreenRecordingPermission()
    )

    this.handleResult(IpcChannel.System_GetAccessibilityPermissionStatus, (): boolean =>
      getAccessibilityPermissionStatus()
    )

    this.handleResult(IpcChannel.System_RequestAccessibilityPermission, (): Promise<boolean> =>
      requestAccessibilityPermission()
    )

    this.handleResult(IpcChannel.System_PickDirectory, (): Promise<Nullable<string>> =>
      pickDirectory(log)
    )

    this.handleResult(
      IpcChannel.Project_CreateDirectory,
      (_event, request: { name: string }): Promise<string> => createProjectDirectory(request.name)
    )
  }

  private registerWorkspaceIpc(): void {
    this.handleResult(
      IpcChannel.Project_AddRoot,
      (event, request: DesktopProjectRootMutationRequest): DesktopSpaceOverview =>
        this.desktopSpaceService.addProjectRoot(withResolvedDesktopSession(event, request))
    )

    this.handleResult(
      IpcChannel.Project_RemoveRoot,
      (event, request: DesktopProjectRootMutationRequest): DesktopSpaceOverview =>
        this.desktopSpaceService.removeProjectRoot(withResolvedDesktopSession(event, request))
    )

    this.handleResult(
      IpcChannel.Project_SetActiveRoot,
      (event, request: DesktopProjectRootMutationRequest): DesktopSpaceOverview =>
        this.desktopSpaceService.setActiveProjectRoot(withResolvedDesktopSession(event, request))
    )

    this.handleResult(
      IpcChannel.System_SetSystemWorkspaceActive,
      (event, request?: DesktopSessionRequest): Promise<DesktopSpaceOverview> =>
        this.desktopSpaceService.setSystemWorkspaceActive(
          withResolvedDesktopSession(event, request).sessionId
        )
    )
  }

  private registerGitIpc(): void {
    this.handleResult(
      IpcChannel.Project_GetGitSummary,
      (event, request?: DesktopSessionRequest): Promise<DesktopProjectGitSummary> =>
        this.desktopSpaceService.getProjectGitSummary(
          withResolvedDesktopSession(event, request).sessionId
        )
    )

    this.handleResult(
      IpcChannel.Project_GetGitSummaryAtPath,
      (
        event,
        request: DesktopProjectGitSummaryAtPathRequest
      ): Promise<DesktopProjectGitSummary> => {
        const { rootPath, ...normalized } = withResolvedDesktopSession(event, request)
        return this.desktopSpaceService.getProjectGitSummaryAtPath({
          ...normalized,
          rootPath: rootPath || '',
        })
      }
    )

    this.handleResult(
      IpcChannel.Project_GetGitSummaries,
      (event, request?: DesktopSessionRequest): Promise<DesktopProjectGitSummariesResult> =>
        this.desktopSpaceService.getProjectGitSummaries(
          withResolvedDesktopSession(event, request).sessionId
        )
    )

    this.handleResult(
      IpcChannel.Project_GetGitLineStats,
      (event, request?: DesktopSessionRequest): Promise<DesktopProjectGitLineStatsSnapshot> =>
        this.desktopSpaceService.getProjectGitLineStats(
          withResolvedDesktopSession(event, request).sessionId
        )
    )

    this.handleResult(
      IpcChannel.Project_GetGitDiff,
      (event, request: DesktopProjectGitDiffRequest): Promise<DesktopProjectGitDiffResult> =>
        this.desktopSpaceService.getProjectGitDiff(withResolvedDesktopSession(event, request))
    )

    this.handleResult(
      IpcChannel.Project_GetGitFileAtCommit,
      (
        event,
        request: DesktopProjectGitFileAtCommitRequest
      ): Promise<DesktopProjectGitFileAtCommitResult> =>
        this.desktopSpaceService.getProjectGitFileAtCommit(
          withResolvedDesktopSession(event, request)
        )
    )

    this.handleResult(
      IpcChannel.Project_GetGitLog,
      (event, request: DesktopProjectGitLogRequest): Promise<DesktopProjectGitLogResult> =>
        this.desktopSpaceService.getProjectGitLog(withResolvedDesktopSession(event, request))
    )

    this.handleResult(
      IpcChannel.Project_GenerateGitCommitMessage,
      (
        event,
        request: DesktopProjectGitCommitMessageRequest
      ): Promise<DesktopProjectGitCommitMessageResult> =>
        this.desktopSpaceService.getProjectGitCommitMessage(
          withResolvedDesktopSession(event, request)
        )
    )

    this.handleResult(
      IpcChannel.Project_CommitGitChanges,
      async (
        event,
        request?: DesktopProjectGitCommitRequest
      ): Promise<DesktopProjectGitCommitResult> => {
        const normalized = withResolvedDesktopSession<DesktopProjectGitCommitRequest>(
          event,
          request
        )
        return this.desktopSpaceService.commitProjectGitChanges(
          normalized.sessionId,
          normalized.locale,
          normalized.message,
          normalized.paths
        )
      }
    )

    this.handleResult(
      IpcChannel.Project_PerformGitFileAction,
      (
        event,
        request: DesktopProjectGitFileActionRequest
      ): Promise<DesktopProjectGitFileActionResult> =>
        this.desktopSpaceService.performProjectGitFileAction(
          withResolvedDesktopSession(event, request)
        )
    )

    this.handleResult(
      IpcChannel.Project_InitializeGitRepository,
      (
        event,
        request?: DesktopSessionRequest
      ): Promise<DesktopProjectGitInitializeRepositoryResult> =>
        this.desktopSpaceService.initializeProjectGitRepository(
          withResolvedDesktopSession(event, request).sessionId
        )
    )

    this.handleResult(
      IpcChannel.Project_SwitchGitBranch,
      async (
        event,
        request: DesktopProjectGitSwitchBranchRequest
      ): Promise<DesktopProjectGitSwitchBranchResult> => {
        const normalized = withResolvedDesktopSession(event, request)
        return this.desktopSpaceService.switchProjectGitBranch(
          normalized.sessionId,
          normalized.branch,
          normalized.create,
          normalized.startPoint,
          normalized.locale
        )
      }
    )

    this.handleResult(
      IpcChannel.Project_CreateGitBranch,
      async (
        event,
        request: DesktopProjectGitCreateBranchRequest
      ): Promise<DesktopProjectGitCreateBranchResult> => {
        const normalized = withResolvedDesktopSession(event, request)
        return this.desktopSpaceService.createProjectGitBranch(
          normalized.sessionId,
          normalized.branch
        )
      }
    )

    this.handleResult(
      IpcChannel.Project_PerformGitRemoteAction,
      async (
        event,
        request: DesktopProjectGitRemoteActionRequest
      ): Promise<DesktopProjectGitRemoteActionResult> => {
        const normalized = withResolvedDesktopSession(event, request)
        return this.desktopSpaceService.performProjectGitRemoteAction(
          normalized.sessionId,
          normalized.action,
          {
            githubToken: normalized.githubToken,
            privateKeyPath: normalized.privateKeyPath,
          }
        )
      }
    )
  }
}

export { DesktopIpc }
