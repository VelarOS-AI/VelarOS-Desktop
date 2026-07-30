import type {
  BrowserSaveRecipeStepRequest, BrowserSaveRecipeStepResult, } from '@velaros-ai/browser/core'
import type {
  BrowserPageNavigationResult, BrowserPageWindowState, BrowserRecipeSkeletonPreview, BrowserScreenshotArtifact, BrowserUserScriptMutationResult, BrowserViewportResult, BrowserWorkspaceArtifactsOverview, } from '@velaros-ai/browser/core'
import { isBlank, isString, isTrue, Log } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import type { CliConnectorCatalog } from '@velaros-ai/core/types'
import type { SystemBackgroundTaskQueryOptions, SystemBackgroundTaskRecord, SystemBackgroundTaskTerminateRequest, SystemBackgroundTaskTerminateResult, SystemOpenPathResult, SystemOverview, SystemRevealPathResult, SystemShellEnvironmentRefreshResult, SystemToolInstallRequest, SystemToolInstallResult } from '@velaros-ai/system-tools'
import type { SystemProjectRescanResult } from '@velaros-ai/system-tools'
import type { WorkspaceReadFileResult } from '@velaros-ai/workspace'

import type { MicrophonePermissionStatus, ScreenRecordingPermissionStatus, SystemBrowserPageNavigationRequest, SystemBrowserPagePresentationRequest, SystemBrowserPageRuntimeRequest, SystemBrowserRecipeSkeletonPreviewRequest, SystemBrowserScreenshotRequest, SystemBrowserSiteRequest, SystemBrowserUserScriptsRequest, SystemBrowserViewportRequest, SystemBrowserWorkspaceArtifactsRequest, SystemBrowserWorkspaceFileRequest, SystemDefaultEditorOption, SystemExternalBrowserPageLaunchRequest, SystemFileChangePreviewResult, SystemFileChangeRequest, SystemLocalAttachmentFileRequest, SystemLocalAttachmentFileResult, SystemLocalAttachmentFileWriteRequest, SystemLocalAttachmentFileWriteResult, SystemLocalSpeechTranscriptionRequest, SystemLocalSpeechTranscriptionResult, SystemNotificationPermissionStatus, SystemPathActionRequest, SystemRelaunchAppRequest, SystemRestoreFileChangeResult, SystemRollbackFileChangeResult, SystemSessionBackgroundTasksTerminateRequest, SystemSessionBackgroundTasksTerminateResult, SystemSessionRequest, SystemWindowScreenshotResult, SystemWorkspaceGitActionRequest, SystemWorkspaceGitActionResult, SystemWorkspaceGitCommitMessageRequest, SystemWorkspaceGitCommitMessageResult, SystemWorkspaceGitCommitRequest, SystemWorkspaceGitCommitResult, SystemWorkspaceGitCreateBranchRequest, SystemWorkspaceGitCreateBranchResult, SystemWorkspaceGitDiffRequest, SystemWorkspaceGitDiffResult, SystemWorkspaceGitFileActionRequest, SystemWorkspaceGitFileActionResult, SystemWorkspaceGitFileAtCommitRequest, SystemWorkspaceGitFileAtCommitResult, SystemWorkspaceGitInitializeRepositoryResult, SystemWorkspaceGitLineStatsSnapshot, SystemWorkspaceGitLogRequest, SystemWorkspaceGitLogResult, SystemWorkspaceGitSummariesResult, SystemWorkspaceGitSummary, SystemWorkspaceGitSummaryAtPathRequest, SystemWorkspaceGitSwitchBranchRequest, SystemWorkspaceGitSwitchBranchResult, SystemWorkspaceRootMutationRequest } from '@velaros/ipc'
import type {
  SystemCaptureWorkspaceCheckpointRequest, SystemCaptureWorkspaceCheckpointResult, SystemDeleteWorkspaceCheckpointRequest, SystemDiffWorkspaceCheckpointRequest, SystemDiffWorkspaceCheckpointResult, SystemRestoreWorkspaceCheckpointRequest, SystemRestoreWorkspaceCheckpointResult, } from '@velaros/ipc'
import type { AppResourcePluginCatalog } from '@velaros/ipc'
import { IpcChannel } from '@velaros/ipc'

import { isAppResourcePluginId } from '@shared/constants/appResourcePlugins'

import { getCliConnectorService } from '../agent/connectors/cli'
import type { ConfigService } from '../config/Service'
import { IpcEndpoint } from '../ipc/Base'
import { typedIpc } from '../ipc/TypedIpc'
import type { ModCapabilityBrokerPorts } from '../kernel/ModCapabilityBroker'
import { invokeModCapability } from '../kernel/ModCapabilityBroker'
import type { DesktopModService } from '../kernel/ModService'
import type { AppResourcePluginInstaller } from '../resources/AppResourcePluginInstaller'
import type { AppResourcePluginService } from '../resources/AppResourcePluginService'
import type { WhisperTranscriptionService } from '../storage/speech/WhisperTranscriptionService'

import type { SystemService } from './service/SystemService'
import {
  captureSenderWindow,
  createProjectDirectory,
  getAccessibilityPermissionStatus,
  getMicrophonePermissionStatus,
  getScreenRecordingPermissionStatus,
  normalizeSystemBrowserScreenshotRequest,
  openMicrophoneSettings,
  pickDirectory,
  relaunchDevelopmentApp,
  requestAccessibilityPermission,
  requestMicrophonePermission,
  requestScreenRecordingPermission,
  requestSystemNotificationPermission,
  withResolvedSystemSession,
} from './IpcHelpers'

class SystemIpc extends IpcEndpoint {
  constructor(
    private readonly systemService: SystemService,
    private readonly appResourcePluginService: AppResourcePluginService,
    private readonly appResourcePluginInstaller: AppResourcePluginInstaller,
    private readonly configService: ConfigService,
    private readonly whisperTranscriptionService: WhisperTranscriptionService,
    private readonly modService: DesktopModService,
    private readonly modCapabilityBroker: ModCapabilityBrokerPorts
  ) {
    super()
  }

  private readonly cliConnectorService = getCliConnectorService()

  protected registerHandlers(): void {
    this.registerAppResourcePluginIpc()
    this.registerModIpc()
    this.registerCliConnectorIpc()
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
    const log = Log.tag('SystemIpc')
    this.handleResult(IpcChannel.System_ListMods, () => this.modService.getOverview())
    this.handleResult(IpcChannel.System_SetModEnabled, (_event, request) => {
      if (!isString(request?.id) || isBlank(request.id)) {
        throw new AppError('VALIDATION', 'Mod id is required')
      }
      return this.modService.setEnabled(request.id, isTrue(request.enabled))
    })
    this.handleResult(IpcChannel.System_InstallModFromDirectory, async (_event, request) => {
      const directory =
        isString(request?.directory) && !isBlank(request.directory)
          ? request.directory
          : await pickDirectory(log)
      if (!directory) {
        throw new AppError('VALIDATION', 'Mod install directory selection cancelled')
      }
      const result = await this.modService.installFromDirectory(directory)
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
    // 壳 UI 贡献的 `invoke-capability` 出口（蓝图 10.4）：判定链整条在
    // `invokeModCapability` 里，本处只做 IPC 边界的形状校验——把判定拆到两处，
    // 「默认 deny」就会有两个版本。
    this.handleResult(IpcChannel.System_InvokeModCapability, (_event, request) => {
      if (!isString(request?.capabilityId) || !isString(request.operation)) {
        throw new AppError('VALIDATION', 'Mod capability invocation requires capabilityId/operation')
      }
      return invokeModCapability(request, this.modCapabilityBroker)
    })
  }

  /**
   * 外部 CLI 连接器：列目录 + 引导安装。
   *
   * 列目录同步秒回（基于探针缓存）：首次或 refresh 时后台逐个探测，
   * 每探完一个经 System_CliConnectorsChanged 推送。install 同理走后台推送。
   */
  private registerCliConnectorIpc(): void {
    this.cliConnectorService.subscribe(() => this.broadcastCliConnectorsChanged())

    this.handleResult(IpcChannel.System_ListCliConnectors, (_event, request): CliConnectorCatalog =>
      this.cliConnectorService.getCatalog({ refresh: request?.refresh })
    )

    this.handleResult(IpcChannel.System_InstallCliConnector, (_event, request) => {
      const id = request?.id
      if (!isString(id) || isBlank(id)) {
        throw new AppError('VALIDATION', `未知 CLI 连接器：${String(id)}`)
      }

      // 后台执行；进度与结果随 subscribe 推送。
      void this.cliConnectorService.installConnector(id)
      return this.cliConnectorService.buildCatalog()
    })
  }

  private broadcastCliConnectorsChanged(): void {
    typedIpc.renderer.broadcast(
      IpcChannel.System_CliConnectorsChanged,
      this.cliConnectorService.buildCatalog()
    )
  }

  private registerBackgroundTaskPushEvents(): void {
    this.systemService.subscribeBackgroundTaskChanges((payload) => {
      typedIpc.renderer.broadcast(IpcChannel.System_BackgroundTasksChanged, payload)
    })
  }

  private registerOverviewIpc(): void {
    this.handleResult(
      IpcChannel.System_GetOverview,
      (event, request?: SystemSessionRequest): SystemOverview =>
        this.systemService.getOverview(withResolvedSystemSession(event, request).sessionId)
    )

    this.handleResult(
      IpcChannel.System_ListDefaultEditors,
      (): Promise<SystemDefaultEditorOption[]> => this.systemService.listDefaultEditors()
    )

    this.handleResult(IpcChannel.System_ListAppResourcePlugins, (): AppResourcePluginCatalog =>
      this.appResourcePluginService.listCatalog()
    )

    this.handleResult(
      IpcChannel.System_RescanProjectDiscovery,
      (event, request?: LooseOptional<SystemSessionRequest>): Promise<SystemProjectRescanResult> =>
        this.systemService.rescanProjectDiscovery(
          withResolvedSystemSession(event, request || undefined).sessionId
        )
    )

    this.handleResult(
      IpcChannel.System_DeleteSession,
      (event, request?: SystemSessionRequest): Promise<void> =>
        this.systemService.deleteSession(withResolvedSystemSession(event, request).sessionId)
    )

    this.handleResult(
      IpcChannel.System_ListBackgroundTasks,
      (
        event,
        request?: SystemBackgroundTaskQueryOptions
      ): Promise<SystemBackgroundTaskRecord[]> => {
        const normalized = request?.sessionIds?.length
          ? request
          : withResolvedSystemSession(event, request || undefined)
        return this.systemService.listBackgroundTasks(normalized)
      }
    )

    this.handleResult(
      IpcChannel.System_ListAllBackgroundTasks,
      (
        _event,
        request?: { onlyRunning?: boolean; limit?: number }
      ): Promise<SystemBackgroundTaskRecord[]> =>
        // 不绑定会话，列出全部受管后台任务，供「任务」面板做全局视图。
        this.systemService.listBackgroundTasks({
          onlyRunning: request?.onlyRunning,
          limit: request?.limit,
        })
    )

    this.handleResult(
      IpcChannel.System_TerminateBackgroundTask,
      (event, request: SystemBackgroundTaskTerminateRequest): SystemBackgroundTaskTerminateResult =>
        this.systemService.terminateBackgroundTask(withResolvedSystemSession(event, request))
    )

    this.handleResult(
      IpcChannel.System_TerminateSessionBackgroundTasks,
      (
        event,
        request?: SystemSessionBackgroundTasksTerminateRequest
      ): Promise<SystemSessionBackgroundTasksTerminateResult> =>
        this.systemService.terminateSessionBackgroundTasks(
          withResolvedSystemSession(event, request)
        )
    )

    this.handleResult(
      IpcChannel.System_RefreshShellEnvironment,
      (): Promise<SystemShellEnvironmentRefreshResult> =>
        this.systemService.refreshShellEnvironment()
    )

    this.handleResult(
      IpcChannel.System_InstallTool,
      (_event, request: SystemToolInstallRequest): Promise<SystemToolInstallResult> =>
        this.systemService.installTool(request)
    )
  }

  private registerBrowserIpc(): void {
    this.handleResult(
      IpcChannel.System_GetBrowserWorkspaceArtifacts,
      async (
        event,
        request?: SystemBrowserWorkspaceArtifactsRequest
      ): Promise<BrowserWorkspaceArtifactsOverview> => {
        const normalized = withResolvedSystemSession<SystemBrowserWorkspaceArtifactsRequest>(
          event,
          request
        )
        return this.systemService.getBrowserWorkspaceArtifacts(
          normalized.sessionId,
          normalized.kind,
          normalized.limit
        )
      }
    )

    this.handleResult(
      IpcChannel.System_ManageBrowserUserScripts,
      (
        event,
        request: SystemBrowserUserScriptsRequest
      ): Promise<BrowserUserScriptMutationResult> => {
        const normalized = withResolvedSystemSession(event, request)
        return this.systemService.manageBrowserUserScripts(normalized.sessionId, normalized.request)
      }
    )

    this.handleResult(
      IpcChannel.System_ReadBrowserWorkspaceFile,
      (event, request: SystemBrowserWorkspaceFileRequest): Promise<WorkspaceReadFileResult> => {
        const normalized = withResolvedSystemSession(event, request)
        return this.systemService.readBrowserWorkspaceFile(
          normalized.sessionId,
          normalized.path,
          normalized.maxChars
        )
      }
    )

    this.handleResult(
      IpcChannel.System_GetBrowserRecipeSkeletonPreview,
      (
        event,
        request: SystemBrowserRecipeSkeletonPreviewRequest
      ): Promise<BrowserRecipeSkeletonPreview> => {
        const normalized = withResolvedSystemSession(event, request)
        return this.systemService.getBrowserRecipeSkeletonPreview(
          normalized.sessionId,
          normalized.path
        )
      }
    )

    this.handleResult(
      IpcChannel.System_SaveBrowserRecipeStepFromSelection,
      (event, request: BrowserSaveRecipeStepRequest): Promise<BrowserSaveRecipeStepResult> =>
        this.systemService.saveBrowserRecipeStepFromSelection(
          withResolvedSystemSession(event, request)
        )
    )

    this.handleResult(
      IpcChannel.System_AttachBrowserPage,
      (event, request: SystemBrowserPagePresentationRequest): Promise<BrowserPageWindowState> =>
        this.systemService.attachBrowserPage(withResolvedSystemSession(event, request))
    )

    this.handleResult(
      IpcChannel.System_LaunchExternalBrowserPage,
      (event, request?: SystemExternalBrowserPageLaunchRequest): Promise<BrowserPageWindowState> =>
        this.systemService.launchExternalBrowserPage(withResolvedSystemSession(event, request))
    )

    this.handleResult(
      IpcChannel.System_DetachBrowserPage,
      (event, request?: SystemBrowserPageRuntimeRequest): Promise<BrowserPageWindowState> =>
        this.systemService.detachBrowserPage(withResolvedSystemSession(event, request))
    )

    this.handleResult(
      IpcChannel.System_NavigateBrowserPage,
      (event, request: SystemBrowserPageNavigationRequest): Promise<BrowserPageNavigationResult> =>
        this.systemService.navigateBrowserPage(withResolvedSystemSession(event, request))
    )

    this.handleResult(
      IpcChannel.System_SetBrowserViewport,
      (event, request: SystemBrowserViewportRequest): Promise<BrowserViewportResult> =>
        this.systemService.setBrowserViewport(withResolvedSystemSession(event, request))
    )

    this.handleResult(
      IpcChannel.System_EnterBrowserSite,
      (event, request: SystemBrowserSiteRequest): SystemOverview =>
        this.systemService.enterBrowserSite(withResolvedSystemSession(event, request))
    )

    this.handleResult(
      IpcChannel.System_CaptureBrowserPageScreenshot,
      (event, request?: SystemBrowserScreenshotRequest): Promise<BrowserScreenshotArtifact> =>
        this.systemService.captureBrowserPageScreenshot(
          normalizeSystemBrowserScreenshotRequest(event, request)
        )
    )

    this.handleResult(
      IpcChannel.System_LeaveBrowserSite,
      (event, request?: SystemSessionRequest): Promise<SystemOverview> =>
        this.systemService.leaveBrowserSite(withResolvedSystemSession(event, request).sessionId)
    )
  }

  private registerFileIpc(): void {
    this.handleResult(
      IpcChannel.System_OpenPath,
      (event, request: SystemPathActionRequest): Promise<SystemOpenPathResult> =>
        this.systemService.openPath(withResolvedSystemSession(event, request))
    )

    this.handleResult(
      IpcChannel.System_RevealPath,
      (event, request: SystemPathActionRequest): Promise<SystemRevealPathResult> =>
        this.systemService.revealPath(withResolvedSystemSession(event, request))
    )

    this.handleResult(
      IpcChannel.System_ReadLocalAttachmentFile,
      (
        event,
        request: SystemLocalAttachmentFileRequest
      ): Promise<SystemLocalAttachmentFileResult> =>
        this.systemService.readLocalAttachmentFile(withResolvedSystemSession(event, request))
    )

    this.handleResult(
      IpcChannel.System_WriteLocalAttachmentFile,
      (
        event,
        request: SystemLocalAttachmentFileWriteRequest
      ): Promise<SystemLocalAttachmentFileWriteResult> =>
        this.systemService.writeLocalAttachmentFile(withResolvedSystemSession(event, request))
    )

    this.handleResult(
      IpcChannel.System_GetFileChangePreview,
      (event, request: SystemFileChangeRequest): Promise<SystemFileChangePreviewResult> =>
        this.systemService.getFileChangePreview(withResolvedSystemSession(event, request))
    )

    this.handleResult(
      IpcChannel.System_RollbackFileChange,
      (event, request: SystemFileChangeRequest): Promise<SystemRollbackFileChangeResult> =>
        this.systemService.rollbackFileChange(withResolvedSystemSession(event, request))
    )

    this.handleResult(
      IpcChannel.System_RestoreFileChange,
      (event, request: SystemFileChangeRequest): Promise<SystemRestoreFileChangeResult> =>
        this.systemService.restoreFileChange(withResolvedSystemSession(event, request))
    )

    this.handleResult(
      IpcChannel.System_CaptureWorkspaceCheckpoint,
      (
        event,
        request: SystemCaptureWorkspaceCheckpointRequest
      ): Promise<SystemCaptureWorkspaceCheckpointResult> =>
        this.systemService.captureWorkspaceCheckpoint(withResolvedSystemSession(event, request))
    )

    this.handleResult(
      IpcChannel.System_RestoreWorkspaceCheckpoint,
      (
        event,
        request: SystemRestoreWorkspaceCheckpointRequest
      ): Promise<SystemRestoreWorkspaceCheckpointResult> =>
        this.systemService.restoreWorkspaceCheckpoint(withResolvedSystemSession(event, request))
    )

    this.handleResult(
      IpcChannel.System_DiffWorkspaceCheckpoint,
      (
        event,
        request: SystemDiffWorkspaceCheckpointRequest
      ): Promise<SystemDiffWorkspaceCheckpointResult> =>
        this.systemService.diffWorkspaceCheckpoint(withResolvedSystemSession(event, request))
    )

    this.handleResult(
      IpcChannel.System_DeleteWorkspaceCheckpoint,
      (event, request: SystemDeleteWorkspaceCheckpointRequest): Promise<void> =>
        this.systemService.deleteWorkspaceCheckpoint(withResolvedSystemSession(event, request))
    )
  }

  private registerAppIpc(): void {
    const log = Log.tag('SystemAppIpc')

    this.handleResult(IpcChannel.System_GetDevelopmentWorkspaceRoot, (): Nullable<string> =>
      this.systemService.getDevelopmentWorkspaceRoot()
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
      IpcChannel.System_CreateProjectDirectory,
      (_event, request: { name: string }): Promise<string> => createProjectDirectory(request.name)
    )
  }

  private registerWorkspaceIpc(): void {
    this.handleResult(
      IpcChannel.System_AddWorkspaceRoot,
      (event, request: SystemWorkspaceRootMutationRequest): SystemOverview =>
        this.systemService.addWorkspaceRoot(withResolvedSystemSession(event, request))
    )

    this.handleResult(
      IpcChannel.System_RemoveWorkspaceRoot,
      (event, request: SystemWorkspaceRootMutationRequest): SystemOverview =>
        this.systemService.removeWorkspaceRoot(withResolvedSystemSession(event, request))
    )

    this.handleResult(
      IpcChannel.System_SetActiveWorkspaceRoot,
      (event, request: SystemWorkspaceRootMutationRequest): SystemOverview =>
        this.systemService.setActiveWorkspaceRoot(withResolvedSystemSession(event, request))
    )

    this.handleResult(
      IpcChannel.System_SetSystemWorkspaceActive,
      (event, request?: SystemSessionRequest): Promise<SystemOverview> =>
        this.systemService.setSystemWorkspaceActive(
          withResolvedSystemSession(event, request).sessionId
        )
    )
  }

  private registerGitIpc(): void {
    this.handleResult(
      IpcChannel.System_GetWorkspaceGitSummary,
      (event, request?: SystemSessionRequest): Promise<SystemWorkspaceGitSummary> =>
        this.systemService.getWorkspaceGitSummary(
          withResolvedSystemSession(event, request).sessionId
        )
    )

    this.handleResult(
      IpcChannel.System_GetWorkspaceGitSummaryAtPath,
      (
        event,
        request: SystemWorkspaceGitSummaryAtPathRequest
      ): Promise<SystemWorkspaceGitSummary> => {
        const { rootPath, ...normalized } = withResolvedSystemSession(event, request)
        return this.systemService.getWorkspaceGitSummaryAtPath({
          ...normalized,
          rootPath: rootPath || '',
        })
      }
    )

    this.handleResult(
      IpcChannel.System_GetWorkspaceGitSummaries,
      (event, request?: SystemSessionRequest): Promise<SystemWorkspaceGitSummariesResult> =>
        this.systemService.getWorkspaceGitSummaries(
          withResolvedSystemSession(event, request).sessionId
        )
    )

    this.handleResult(
      IpcChannel.System_GetWorkspaceGitLineStats,
      (event, request?: SystemSessionRequest): Promise<SystemWorkspaceGitLineStatsSnapshot> =>
        this.systemService.getWorkspaceGitLineStats(
          withResolvedSystemSession(event, request).sessionId
        )
    )

    this.handleResult(
      IpcChannel.System_GetWorkspaceGitDiff,
      (event, request: SystemWorkspaceGitDiffRequest): Promise<SystemWorkspaceGitDiffResult> =>
        this.systemService.getWorkspaceGitDiff(withResolvedSystemSession(event, request))
    )

    this.handleResult(
      IpcChannel.System_GetWorkspaceGitFileAtCommit,
      (
        event,
        request: SystemWorkspaceGitFileAtCommitRequest
      ): Promise<SystemWorkspaceGitFileAtCommitResult> =>
        this.systemService.getWorkspaceGitFileAtCommit(withResolvedSystemSession(event, request))
    )

    this.handleResult(
      IpcChannel.System_GetWorkspaceGitLog,
      (event, request: SystemWorkspaceGitLogRequest): Promise<SystemWorkspaceGitLogResult> =>
        this.systemService.getWorkspaceGitLog(withResolvedSystemSession(event, request))
    )

    this.handleResult(
      IpcChannel.System_GenerateWorkspaceGitCommitMessage,
      (
        event,
        request: SystemWorkspaceGitCommitMessageRequest
      ): Promise<SystemWorkspaceGitCommitMessageResult> =>
        this.systemService.getWorkspaceGitCommitMessage(withResolvedSystemSession(event, request))
    )

    this.handleResult(
      IpcChannel.System_CommitWorkspaceGitChanges,
      async (
        event,
        request?: SystemWorkspaceGitCommitRequest
      ): Promise<SystemWorkspaceGitCommitResult> => {
        const normalized = withResolvedSystemSession<SystemWorkspaceGitCommitRequest>(
          event,
          request
        )
        return this.systemService.commitWorkspaceGitChanges(
          normalized.sessionId,
          normalized.locale,
          normalized.message,
          normalized.paths
        )
      }
    )

    this.handleResult(
      IpcChannel.System_PerformWorkspaceGitFileAction,
      (
        event,
        request: SystemWorkspaceGitFileActionRequest
      ): Promise<SystemWorkspaceGitFileActionResult> =>
        this.systemService.performWorkspaceGitFileAction(withResolvedSystemSession(event, request))
    )

    this.handleResult(
      IpcChannel.System_InitializeWorkspaceGitRepository,
      (
        event,
        request?: SystemSessionRequest
      ): Promise<SystemWorkspaceGitInitializeRepositoryResult> =>
        this.systemService.initializeWorkspaceGitRepository(
          withResolvedSystemSession(event, request).sessionId
        )
    )

    this.handleResult(
      IpcChannel.System_SwitchWorkspaceGitBranch,
      async (
        event,
        request: SystemWorkspaceGitSwitchBranchRequest
      ): Promise<SystemWorkspaceGitSwitchBranchResult> => {
        const normalized = withResolvedSystemSession(event, request)
        return this.systemService.switchWorkspaceGitBranch(
          normalized.sessionId,
          normalized.branch,
          normalized.create,
          normalized.startPoint,
          normalized.locale
        )
      }
    )

    this.handleResult(
      IpcChannel.System_CreateWorkspaceGitBranch,
      async (
        event,
        request: SystemWorkspaceGitCreateBranchRequest
      ): Promise<SystemWorkspaceGitCreateBranchResult> => {
        const normalized = withResolvedSystemSession(event, request)
        return this.systemService.createWorkspaceGitBranch(normalized.sessionId, normalized.branch)
      }
    )

    this.handleResult(
      IpcChannel.System_PerformWorkspaceGitAction,
      async (
        event,
        request: SystemWorkspaceGitActionRequest
      ): Promise<SystemWorkspaceGitActionResult> => {
        const normalized = withResolvedSystemSession(event, request)
        return this.systemService.performWorkspaceGitAction(
          normalized.sessionId,
          normalized.action,
          {
            githubToken: normalized.githubToken,
            privateKeyPath: normalized.privateKeyPath,
            sshKeyPath: normalized.sshKeyPath,
          }
        )
      }
    )
  }
}

export { SystemIpc, SystemIpc as SystemIpcAdapter }
