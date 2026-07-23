import { BrowserWindow, type IpcMainInvokeEvent } from 'electron'

import type {
  WorkbenchCreateEntryRequest,
  WorkbenchDeleteEntryRequest,
  WorkbenchDeleteEntryResult,
  WorkbenchEditorCommandResult,
  WorkbenchEntryMutationResult,
  WorkbenchGetCodeGraphRequest,
  WorkbenchGetCodeGraphResult,
  WorkbenchIndexProjectRequest,
  WorkbenchIndexProjectResult,
  WorkbenchInlineCompletionRequest,
  WorkbenchInlineCompletionResult,
  WorkbenchLanguageServiceCompletionResult,
  WorkbenchLanguageServiceDefinitionResult,
  WorkbenchLanguageServiceDiagnosticsResult,
  WorkbenchLanguageServiceDocumentHighlightsResult,
  WorkbenchLanguageServiceDocumentSymbolsResult,
  WorkbenchLanguageServiceFormatResult,
  WorkbenchLanguageServiceHoverQueryResult,
  WorkbenchLanguageServiceInlayHintsRequest,
  WorkbenchLanguageServiceInlayHintsResult,
  WorkbenchLanguageServicePositionRequest,
  WorkbenchLanguageServiceReferencesResult,
  WorkbenchLanguageServiceRenameRequest,
  WorkbenchLanguageServiceRenameResult,
  WorkbenchLanguageServiceRequest,
  WorkbenchLanguageServiceResolveResult,
  WorkbenchLanguageServiceSignatureHelpQueryResult,
  WorkbenchListDirectoryRequest,
  WorkbenchListDirectoryResult,
  WorkbenchListLocalHistoryRequest,
  WorkbenchListLocalHistoryResult,
  WorkbenchMoveEntryRequest,
  WorkbenchMoveEntryResult,
  WorkbenchProjectAiIndexStatus,
  WorkbenchProjectAiIndexStatusRequest,
  WorkbenchProjectAiRulesRequest,
  WorkbenchProjectAiRulesResult,
  WorkbenchReadFileRequest,
  WorkbenchReadFileResult,
  WorkbenchReadLocalHistorySnapshotRequest,
  WorkbenchReadLocalHistorySnapshotResult,
  WorkbenchRenameEntryRequest,
  WorkbenchReportAgentWorkspaceSignalsRequest,
  WorkbenchRestoreDeletedEntryRequest,
  WorkbenchRestoreDeletedEntryResult,
  WorkbenchRunCommandOutputEvent,
  WorkbenchRunCommandRequest,
  WorkbenchRunCommandResult,
  WorkbenchSaveFileRequest,
  WorkbenchSaveFileResult,
  WorkbenchSearchContentRequest,
  WorkbenchSearchContentResult,
  WorkbenchSearchEntriesRequest,
  WorkbenchSearchEntriesResult,
  WorkbenchStartProjectAiIndexRequest,
  WorkbenchStartProjectAiIndexResult,
  WorkbenchTerminalInputRequest,
  WorkbenchTerminalOutputEvent,
  WorkbenchTerminalStartRequest,
  WorkbenchTerminalStartResult,
  WorkbenchTerminalStopRequest,
} from '@velaros/core/types'
import type {
  WorkbenchInstallLanguageGrammarRequest,
  WorkbenchLanguageGrammarCatalog,
} from '@velaros/ipc'
import { IpcChannel } from '@velaros/ipc'

import { IpcEndpoint } from '../ipc/Base'
import { typedIpc } from '../ipc/TypedIpc'
import { languageGrammarInstaller } from '../resources/LanguageGrammarInstaller'

import { workbenchEditorCommandBridge } from './workbench/EditorCommandBridge'
import type { WorkbenchService } from './workbench/Service'

/**
 * Workbench IPC 适配器。
 *
 * 注册工作台文件树、文件读写、项目索引、命令运行和交互式终端通道。
 * 流式输出通过 event.sender.send 反向推送给 renderer。
 */
class WorkbenchIpc extends IpcEndpoint {
  constructor(private readonly workbenchService: WorkbenchService) {
    super()
  }

  /** 注册 Workbench_* IPC channel。 */
  protected registerHandlers(): void {
    this.workbenchService.addProjectAiIndexStatusListener((status) => {
      const event = {
        kind: 'velaros.workbenchProjectAiIndexStatusChanged' as const,
        status,
      }
      for (const window of BrowserWindow.getAllWindows()) {
        if (!window.isDestroyed()) {
          typedIpc.renderer.send(
            window.webContents,
            IpcChannel.Workbench_ProjectAiIndexStatusChanged,
            event
          )
        }
      }
    })

    // ─── 文件树和文件内容 ────────────────────────────────────────────────
    this.handleResult(
      IpcChannel.Workbench_ListDirectory,
      (_event, request: WorkbenchListDirectoryRequest): Promise<WorkbenchListDirectoryResult> =>
        this.workbenchService.listDirectory(request)
    )

    this.handleResult(
      IpcChannel.Workbench_ReadFile,
      (_event, request: WorkbenchReadFileRequest): Promise<WorkbenchReadFileResult> =>
        this.workbenchService.readFile(request)
    )

    this.handleResult(
      IpcChannel.Workbench_IndexProject,
      (_event, request: WorkbenchIndexProjectRequest): Promise<WorkbenchIndexProjectResult> =>
        this.workbenchService.indexProject(request)
    )

    this.handleResult(
      IpcChannel.Workbench_StartProjectAiIndex,
      (
        _event,
        request: WorkbenchStartProjectAiIndexRequest
      ): Promise<WorkbenchStartProjectAiIndexResult> =>
        this.workbenchService.startProjectAiIndex(request)
    )

    this.handleResult(
      IpcChannel.Workbench_GetProjectAiIndexStatus,
      (
        _event,
        request: WorkbenchProjectAiIndexStatusRequest
      ): Promise<WorkbenchProjectAiIndexStatus> =>
        this.workbenchService.getProjectAiIndexStatus(request)
    )

    this.handleResult(
      IpcChannel.Workbench_GetProjectAiRules,
      (_event, request: WorkbenchProjectAiRulesRequest): Promise<WorkbenchProjectAiRulesResult> =>
        this.workbenchService.getProjectAiRules(request)
    )

    this.handleResult(
      IpcChannel.Workbench_GetCodeGraph,
      (_event, request: WorkbenchGetCodeGraphRequest): Promise<WorkbenchGetCodeGraphResult> =>
        this.workbenchService.getCodeGraph(request)
    )

    // ─── 文件/目录变更 ──────────────────────────────────────────────────
    this.handleResult(
      IpcChannel.Workbench_SaveFile,
      (_event, request: WorkbenchSaveFileRequest): Promise<WorkbenchSaveFileResult> =>
        this.workbenchService.saveFile(request)
    )

    this.handleSyncResult(
      IpcChannel.Workbench_SaveFileSync,
      (_event, request: WorkbenchSaveFileRequest): WorkbenchSaveFileResult =>
        this.workbenchService.saveFileSync(request)
    )

    this.handleResult(
      IpcChannel.Workbench_ListLocalHistory,
      (
        _event,
        request: WorkbenchListLocalHistoryRequest
      ): Promise<WorkbenchListLocalHistoryResult> =>
        Promise.resolve(this.workbenchService.listLocalHistory(request))
    )

    this.handleResult(
      IpcChannel.Workbench_ReadLocalHistorySnapshot,
      (
        _event,
        request: WorkbenchReadLocalHistorySnapshotRequest
      ): Promise<WorkbenchReadLocalHistorySnapshotResult> =>
        Promise.resolve(this.workbenchService.readLocalHistorySnapshot(request))
    )

    this.registerLanguageGrammarIpc()

    this.handleResult(
      IpcChannel.Workbench_CreateEntry,
      (_event, request: WorkbenchCreateEntryRequest): Promise<WorkbenchEntryMutationResult> =>
        this.workbenchService.createEntry(request)
    )

    this.handleResult(
      IpcChannel.Workbench_RenameEntry,
      (_event, request: WorkbenchRenameEntryRequest): Promise<WorkbenchEntryMutationResult> =>
        this.workbenchService.renameEntry(request)
    )

    this.handleResult(
      IpcChannel.Workbench_MoveEntry,
      (_event, request: WorkbenchMoveEntryRequest): Promise<WorkbenchMoveEntryResult> =>
        this.workbenchService.moveEntry(request)
    )

    this.handleResult(
      IpcChannel.Workbench_DeleteEntry,
      (_event, request: WorkbenchDeleteEntryRequest): Promise<WorkbenchDeleteEntryResult> =>
        this.workbenchService.deleteEntry(request)
    )

    this.handleResult(
      IpcChannel.Workbench_AcknowledgeEditorCommand,
      (event, result: WorkbenchEditorCommandResult): Promise<void> => {
        workbenchEditorCommandBridge.acknowledge(result, event.sender.id)
        return Promise.resolve()
      }
    )

    this.handleResult(
      IpcChannel.Workbench_RestoreDeletedEntry,
      (
        _event,
        request: WorkbenchRestoreDeletedEntryRequest
      ): Promise<WorkbenchRestoreDeletedEntryResult> =>
        this.workbenchService.restoreDeletedEntry(request)
    )

    this.handleResult(
      IpcChannel.Workbench_SearchEntries,
      (_event, request: WorkbenchSearchEntriesRequest): Promise<WorkbenchSearchEntriesResult> =>
        this.workbenchService.searchEntries(request)
    )

    this.handleResult(
      IpcChannel.Workbench_SearchContent,
      (_event, request: WorkbenchSearchContentRequest): Promise<WorkbenchSearchContentResult> =>
        this.workbenchService.searchContent(request)
    )

    this.handleResult(
      IpcChannel.Workbench_ResolveLanguageService,
      (
        _event,
        request: WorkbenchLanguageServiceRequest
      ): Promise<WorkbenchLanguageServiceResolveResult> =>
        this.workbenchService.resolveLanguageService(request)
    )

    this.handleResult(
      IpcChannel.Workbench_GetLanguageServiceDefinition,
      (
        _event,
        request: WorkbenchLanguageServicePositionRequest
      ): Promise<WorkbenchLanguageServiceDefinitionResult> =>
        this.workbenchService.getLanguageServiceDefinition(request)
    )

    this.handleResult(
      IpcChannel.Workbench_GetLanguageServiceCompletions,
      (
        _event,
        request: WorkbenchLanguageServicePositionRequest
      ): Promise<WorkbenchLanguageServiceCompletionResult> =>
        this.workbenchService.getLanguageServiceCompletions(request)
    )

    this.handleResult(
      IpcChannel.Workbench_GetLanguageServiceDiagnostics,
      (
        _event,
        request: WorkbenchLanguageServiceRequest
      ): Promise<WorkbenchLanguageServiceDiagnosticsResult> =>
        this.workbenchService.getLanguageServiceDiagnostics(request)
    )

    this.handleResult(
      IpcChannel.Workbench_GetLanguageServiceRename,
      (
        _event,
        request: WorkbenchLanguageServiceRenameRequest
      ): Promise<WorkbenchLanguageServiceRenameResult> =>
        this.workbenchService.getLanguageServiceRename(request)
    )

    this.handleResult(
      IpcChannel.Workbench_GetLanguageServiceHover,
      (
        _event,
        request: WorkbenchLanguageServicePositionRequest
      ): Promise<WorkbenchLanguageServiceHoverQueryResult> =>
        this.workbenchService.getLanguageServiceHover(request)
    )

    this.handleResult(
      IpcChannel.Workbench_GetLanguageServiceReferences,
      (
        _event,
        request: WorkbenchLanguageServicePositionRequest
      ): Promise<WorkbenchLanguageServiceReferencesResult> =>
        this.workbenchService.getLanguageServiceReferences(request)
    )

    this.handleResult(
      IpcChannel.Workbench_GetLanguageServiceSignatureHelp,
      (
        _event,
        request: WorkbenchLanguageServicePositionRequest
      ): Promise<WorkbenchLanguageServiceSignatureHelpQueryResult> =>
        this.workbenchService.getLanguageServiceSignatureHelp(request)
    )

    this.handleResult(
      IpcChannel.Workbench_GetLanguageServiceFormat,
      (
        _event,
        request: WorkbenchLanguageServiceRequest
      ): Promise<WorkbenchLanguageServiceFormatResult> =>
        this.workbenchService.getLanguageServiceFormat(request)
    )

    this.handleResult(
      IpcChannel.Workbench_GetLanguageServiceDocumentSymbols,
      (
        _event,
        request: WorkbenchLanguageServiceRequest
      ): Promise<WorkbenchLanguageServiceDocumentSymbolsResult> =>
        this.workbenchService.getLanguageServiceDocumentSymbols(request)
    )

    this.handleResult(
      IpcChannel.Workbench_GetLanguageServiceDocumentHighlights,
      (
        _event,
        request: WorkbenchLanguageServicePositionRequest
      ): Promise<WorkbenchLanguageServiceDocumentHighlightsResult> =>
        this.workbenchService.getLanguageServiceDocumentHighlights(request)
    )

    this.handleResult(
      IpcChannel.Workbench_GetLanguageServiceInlayHints,
      (
        _event,
        request: WorkbenchLanguageServiceInlayHintsRequest
      ): Promise<WorkbenchLanguageServiceInlayHintsResult> =>
        this.workbenchService.getLanguageServiceInlayHints(request)
    )

    // ─── 命令运行 ────────────────────────────────────────────────────────
    this.handleResult(
      IpcChannel.Workbench_RunCommand,
      (
        event: IpcMainInvokeEvent,
        request: WorkbenchRunCommandRequest
      ): Promise<WorkbenchRunCommandResult> =>
        this.workbenchService.runCommand(request, (outputEvent: WorkbenchRunCommandOutputEvent) => {
          if (!event.sender.isDestroyed()) {
            // 命令 stdout/stderr 分片通过单独事件推给发起方窗口。
            typedIpc.renderer.send(event.sender, IpcChannel.Workbench_RunCommandOutput, outputEvent)
          }
        })
    )

    // ─── 交互式终端 ─────────────────────────────────────────────────────
    this.handleResult(
      IpcChannel.Workbench_StartTerminalSession,
      (
        event: IpcMainInvokeEvent,
        request: WorkbenchTerminalStartRequest
      ): Promise<WorkbenchTerminalStartResult> =>
        this.workbenchService.startTerminalSession(
          request,
          (outputEvent: WorkbenchTerminalOutputEvent) => {
            if (!event.sender.isDestroyed()) {
              // 终端输出是持续流，必须检查 sender 是否已销毁。
              typedIpc.renderer.send(event.sender, IpcChannel.Workbench_TerminalOutput, outputEvent)
            }
          }
        )
    )

    this.handleResult(
      IpcChannel.Workbench_WriteTerminalInput,
      (_event, request: WorkbenchTerminalInputRequest): void =>
        this.workbenchService.writeTerminalInput(request)
    )

    this.handleResult(
      IpcChannel.Workbench_StopTerminalSession,
      (_event, request: WorkbenchTerminalStopRequest): void =>
        this.workbenchService.stopTerminalSession(request)
    )

    this.handleResult(
      IpcChannel.Workbench_ReportAgentWorkspaceSignals,
      (_event, request: WorkbenchReportAgentWorkspaceSignalsRequest): Promise<void> =>
        Promise.resolve(this.workbenchService.reportAgentWorkspaceSignals(request))
    )

    this.handleResult(
      IpcChannel.Workbench_GetInlineCompletion,
      (
        _event,
        request: WorkbenchInlineCompletionRequest
      ): Promise<WorkbenchInlineCompletionResult> =>
        this.workbenchService.getInlineCompletion(request)
    )
  }

  /**
   * 语法插件（按需下载的 CodeMirror 语法）下载链路。
   *
   * install 为长任务：请求立即返回带 downloading 状态的 catalog，
   * 进度和完成态通过 Workbench_LanguageGrammarsChanged 推送。
   */
  private registerLanguageGrammarIpc(): void {
    languageGrammarInstaller.subscribe(() => {
      void this.broadcastLanguageGrammarsChanged()
    })

    this.handleResult(
      IpcChannel.Workbench_ListLanguageGrammars,
      (): Promise<WorkbenchLanguageGrammarCatalog> => languageGrammarInstaller.listCatalog()
    )

    this.handleResult(
      IpcChannel.Workbench_InstallLanguageGrammar,
      async (
        _event,
        request: WorkbenchInstallLanguageGrammarRequest
      ): Promise<WorkbenchLanguageGrammarCatalog> => {
        // 后台执行；失败落在 installer 的 failed 状态并随事件推送。
        void languageGrammarInstaller.install(request.id)
        return languageGrammarInstaller.listCatalog()
      }
    )
  }

  private async broadcastLanguageGrammarsChanged(): Promise<void> {
    const payload = await languageGrammarInstaller.listCatalog()
    for (const window of BrowserWindow.getAllWindows()) {
      if (window.isDestroyed() || window.webContents.isDestroyed()) continue
      typedIpc.renderer.send(
        window.webContents,
        IpcChannel.Workbench_LanguageGrammarsChanged,
        payload
      )
    }
  }
}

export { WorkbenchIpc, WorkbenchIpc as WorkbenchIpcAdapter }
