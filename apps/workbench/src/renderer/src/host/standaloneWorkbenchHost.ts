import { AppError, Result } from '@velaros/core'
import type { Result as ResultType } from '@velaros/core/result'
import { installWorkbenchHost, type WorkbenchHost } from '@velaros/workbench/host'

import type { WorkbenchFsCallResult } from '../../../shared/workbenchFs'

/**
 * 独立 Workbench 应用的宿主适配器（逐动词实装中）。
 *
 * Desktop 用 `installDesktopWorkbenchHost` 把 Workbench 产品端口接到 renderer IPC；独立应用
 * 逐动词把端口接到自建 main 服务（当前已实装：目录列表 / 读文件，经
 * `window.velarosWorkbenchFs` 桥）。其余 Kernel 调用仍返回「尚未连接」错误、事件订阅为
 * no-op；kernel 依赖动词（AI 补全 / chat / flagged tasks）待 kernel-protocol 客户端接入。
 */
const StandaloneKernelNotConnectedMessage =
  'Standalone Workbench kernel is not connected yet (Phase 3 stub host).'

function notConnected<T>(): Promise<ResultType<T>> {
  return Promise.resolve(Result.fail(new AppError('UNKNOWN', StandaloneKernelNotConnectedMessage)))
}

/** main 侧错误信封 → 产品端口 Result：跨进程边界的一次性升格点。 */
function toHostResult<T>(envelope: WorkbenchFsCallResult<T>): ResultType<T> {
  return envelope.ok ? Result.ok(envelope.value) : Result.fail(new AppError('UNKNOWN', envelope.message))
}

function notConnectedSync<T>(): ResultType<T> {
  return Result.fail(new AppError('UNKNOWN', StandaloneKernelNotConnectedMessage))
}

function noopUnsubscribe(): void {}

const standaloneWorkbenchHost: WorkbenchHost = {
  kernel: {
    project: {
      listWorkbenchDirectory: async (request) =>
        toHostResult(await window.velarosWorkbenchFs.listDirectory(request)),
      readWorkbenchFile: async (request) =>
        toHostResult(await window.velarosWorkbenchFs.readFile(request)),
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
    openChatWindow: (): Promise<void> => Promise.resolve(),
    openSettingsWindow: (): Promise<void> => Promise.resolve(),
  },
}

/** 独立 Workbench 应用入口在渲染前调用，安装占位宿主适配器。 */
export function installStandaloneWorkbenchHost(): void {
  installWorkbenchHost(standaloneWorkbenchHost)
}

export { standaloneWorkbenchHost }
