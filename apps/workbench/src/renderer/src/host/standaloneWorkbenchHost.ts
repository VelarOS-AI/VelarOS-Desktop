import { AppError, Result } from '@velaros/core'
import type { Result as ResultType } from '@velaros/core/result'
import { installWorkbenchHost, type WorkbenchHost } from '@velaros/workbench/host'

/**
 * 独立 Workbench 应用的宿主适配器（占位实现）。
 *
 * Desktop 用 `installDesktopWorkbenchHost` 把 Workbench 产品端口接到 renderer IPC；独立应用在拿到
 * kernel 协议客户端之前，用这个 stub 满足 `WorkbenchHost` 契约，让产品壳可以装配并渲染。所有 Kernel
 * 调用都返回「尚未连接」错误，所有事件订阅都是 no-op；后续批次用 kernel-protocol 客户端替换本文件即可。
 */
const StandaloneKernelNotConnectedMessage =
  'Standalone Workbench kernel is not connected yet (Phase 3 stub host).'

function notConnected<T>(): Promise<ResultType<T>> {
  return Promise.resolve(Result.fail(new AppError('UNKNOWN', StandaloneKernelNotConnectedMessage)))
}

function notConnectedSync<T>(): ResultType<T> {
  return Result.fail(new AppError('UNKNOWN', StandaloneKernelNotConnectedMessage))
}

function noopUnsubscribe(): void {}

const standaloneWorkbenchHost: WorkbenchHost = {
  kernel: {
    project: {
      listWorkbenchDirectory: () => notConnected(),
      readWorkbenchFile: () => notConnected(),
      indexWorkbenchProject: () => notConnected(),
      startWorkbenchProjectAiIndex: () => notConnected(),
      getWorkbenchProjectAiIndexStatus: () => notConnected(),
      getWorkbenchProjectAiRules: () => notConnected(),
      getWorkbenchCodeGraph: () => notConnected(),
      saveWorkbenchFile: () => notConnected(),
      saveWorkbenchFileSync: () => notConnectedSync(),
      listWorkbenchLocalHistory: () => notConnected(),
      readWorkbenchLocalHistorySnapshot: () => notConnected(),
      createWorkbenchEntry: () => notConnected(),
      renameWorkbenchEntry: () => notConnected(),
      moveWorkbenchEntry: () => notConnected(),
      deleteWorkbenchEntry: () => notConnected(),
      restoreDeletedWorkbenchEntry: () => notConnected(),
      searchWorkbenchEntries: () => notConnected(),
      searchWorkbenchContent: () => notConnected(),
      getWorkbenchLanguageServiceDefinition: () => notConnected(),
      getWorkbenchLanguageServiceCompletions: () => notConnected(),
      getWorkbenchLanguageServiceDiagnostics: () => notConnected(),
      getWorkbenchLanguageServiceRename: () => notConnected(),
      getWorkbenchLanguageServiceHover: () => notConnected(),
      getWorkbenchLanguageServiceReferences: () => notConnected(),
      getWorkbenchLanguageServiceSignatureHelp: () => notConnected(),
      getWorkbenchLanguageServiceFormat: () => notConnected(),
      getWorkbenchLanguageServiceDocumentSymbols: () => notConnected(),
      getWorkbenchLanguageServiceDocumentHighlights: () => notConnected(),
      getWorkbenchLanguageServiceInlayHints: () => notConnected(),
      runWorkbenchCommand: () => notConnected(),
      onWorkbenchRunCommandOutput: () => noopUnsubscribe,
      startWorkbenchTerminalSession: () => notConnected(),
      writeWorkbenchTerminalInput: () => notConnected(),
      stopWorkbenchTerminalSession: () => notConnected(),
      reportWorkbenchAgentWorkspaceSignals: () => notConnected(),
      getWorkbenchInlineCompletion: () => notConnected(),
      onWorkbenchTerminalOutput: () => noopUnsubscribe,
      onWorkbenchProjectAiIndexStatusChanged: () => noopUnsubscribe,
      onWorkbenchEditorCommand: () => noopUnsubscribe,
      acknowledgeWorkbenchEditorCommand: () => notConnected(),
      listWorkbenchLanguageGrammars: () => notConnected(),
      installWorkbenchLanguageGrammar: () => notConnected(),
      onWorkbenchLanguageGrammarsChanged: () => noopUnsubscribe,
    },
    sessions: {
      listFlaggedTasksByRoot: () => notConnected(),
      getFlaggedTaskDetail: () => notConnected(),
      acceptFlaggedTasks: () => notConnected(),
      dismissFlaggedTask: () => notConnected(),
      onFlaggedTaskChanged: () => noopUnsubscribe,
      loadOlderMessages: () => notConnected(),
      onHookSendTask: () => noopUnsubscribe,
      readLocalAttachmentFile: () => notConnected(),
      writeLocalAttachmentFile: () => notConnected(),
    },
    settings: {
      listProviderModels: () => notConnected(),
    },
    workspace: {
      openPath: () => notConnected(),
      getFileChangePreview: () => notConnected(),
      rollbackFileChange: () => notConnected(),
      restoreFileChange: () => notConnected(),
      pickDirectory: () => notConnected(),
      addWorkspaceRoot: () => notConnected(),
      setActiveWorkspaceRoot: () => notConnected(),
      getWorkspaceGitDiff: () => notConnected(),
      getWorkspaceGitFileAtCommit: () => notConnected(),
      getWorkspaceGitLog: () => notConnected(),
      generateWorkspaceGitCommitMessage: () => notConnected(),
      commitWorkspaceGitChanges: () => notConnected(),
      performWorkspaceGitFileAction: () => notConnected(),
      initializeWorkspaceGitRepository: () => notConnected(),
      switchWorkspaceGitBranch: () => notConnected(),
      createWorkspaceGitBranch: () => notConnected(),
      performWorkspaceGitAction: () => notConnected(),
    },
  },
  shell: {
    getLightOpenFiles: (): Promise<string[]> => Promise.resolve([]),
    openChatWindow: (): Promise<void> => Promise.resolve(),
    openSettingsWindow: (): Promise<void> => Promise.resolve(),
    openWorkbenchWindow: (): Promise<void> => Promise.resolve(),
    openFileHistoryWindow: (): Promise<void> => Promise.resolve(),
    onLightOpenFile: () => noopUnsubscribe,
  },
}

/** 独立 Workbench 应用入口在渲染前调用，安装占位宿主适配器。 */
export function installStandaloneWorkbenchHost(): void {
  installWorkbenchHost(standaloneWorkbenchHost)
}

export { standaloneWorkbenchHost }
