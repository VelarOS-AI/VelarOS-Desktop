/**
 * shared/ipc-contracts.ts — 统一 IPC 通道类型契约
 *
 * 规范各 IPC 通道的 Request / Response 类型映射，
 * 供主进程 IPC 适配器层（src/main/ipc/）和渲染进程调用侧双向引用，
 * 防止两侧类型不一致导致的运行时序列化错误。
 *
 * 使用方式：
 *   主进程适配器 import 对应类型做参数校验；
 *   渲染进程 invoke 调用侧 import 对应类型做返回值断言。
 */

import type { IpcChannel } from './constants/ipc'
import type {
  // Chat
  ChatAbortRequest,
  ChatSendRequest,
  ChatStreamSnapshotRequest,
  ChatLoadSessionWorkspacePayloadRequest,
  ChatPersistSessionWorkspacePayloadsRequest,
  ExecutionProvideInputRequest,
  ExecutionResolveConfirmationRequest,
  // Config
  // Memory
  MemoryCreateFromChatQaBackgroundResult,
  MemoryCreateFromChatQaInput,
  MemoryDeleteAfterCheckpointInput,
  MemoryDeleteAfterCheckpointResult,
  MemoryListOptions,
  MemoryReindexOptions,
  MemorySearchOptions,
  MemoryUpsertInput,
  MemoryRecord,
  MemorySearchResult,
  MemoryDiagnostics,
  MemoryReindexResult,
  MemoryCreateFromChatQaResult,
  MemoryOptimizeResult,
  // Knowledge
  KnowledgeDiagnostics,
  KnowledgeReindexOptions,
  KnowledgeReindexResult,
  KnowledgeWorkspaceSyncOptions,
  KnowledgeWorkspaceSyncResult,
  // Model
  ChatProviderId,
  ListProviderModelsRequest,
  ValidateProviderRuntimeRequest,
  ProviderModelCatalog,
  // Tool
  ToolOverview,
  // Workbench
  WorkbenchListDirectoryRequest,
  WorkbenchListDirectoryResult,
  WorkbenchReadFileRequest,
  WorkbenchReadFileResult,
  WorkbenchIndexProjectRequest,
  WorkbenchIndexProjectResult,
  WorkbenchSaveFileRequest,
  WorkbenchSaveFileResult,
  WorkbenchCreateEntryRequest,
  WorkbenchRenameEntryRequest,
  WorkbenchMoveEntryRequest,
  WorkbenchDeleteEntryRequest,
  WorkbenchEntryMutationResult,
  WorkbenchMoveEntryResult,
  WorkbenchDeleteEntryResult,
  WorkbenchSearchEntriesRequest,
  WorkbenchSearchEntriesResult,
  WorkbenchRunCommandRequest,
  WorkbenchRunCommandResult,
  WorkbenchTerminalInputRequest,
  WorkbenchTerminalStartRequest,
  WorkbenchTerminalStartResult,
  WorkbenchTerminalStopRequest,
  WorkbenchReportAgentWorkspaceSignalsRequest,
  SystemLocalAttachmentFileRequest,
  SystemLocalAttachmentFileResult,
  SystemWorkspaceGitDiffRequest,
  SystemWorkspaceGitDiffResult,
  SystemWorkspaceGitCommitMessageRequest,
  SystemWorkspaceGitCommitMessageResult,
  SystemWorkspaceGitFileActionRequest,
  SystemWorkspaceGitFileActionResult,
  SystemWorkspaceGitLogRequest,
  SystemWorkspaceGitLogResult,
} from './types'

// ─── IPC 通道请求/响应类型映射 ───────────────────────────────────────────────
// 格式：IpcContract<请求参数类型, 响应数据类型>
// 此处为文档性声明，不会产生运行时代码。

export interface IpcContract<Req, Res> {
  request: Req
  response: Res
}

export type IpcContracts = {
  // Chat
  [IpcChannel.Chat_Send]: IpcContract<ChatSendRequest, void>
  [IpcChannel.Chat_Abort]: IpcContract<ChatAbortRequest, void>
  [IpcChannel.Chat_GetStreamSnapshots]: IpcContract<ChatStreamSnapshotRequest | undefined, unknown>
  [IpcChannel.Chat_PersistSessionWorkspacePayloads]: IpcContract<
    ChatPersistSessionWorkspacePayloadsRequest,
    void
  >
  [IpcChannel.Chat_LoadSessionWorkspacePayloads]: IpcContract<
    ChatLoadSessionWorkspacePayloadRequest,
    unknown
  >

  // Execution
  [IpcChannel.Execution_ProvideInput]: IpcContract<ExecutionProvideInputRequest, void>
  [IpcChannel.Execution_ResolveConfirmation]: IpcContract<ExecutionResolveConfirmationRequest, void>

  // Config
  [IpcChannel.Config_Get]: IpcContract<string, unknown>
  [IpcChannel.Config_Set]: IpcContract<[key: string, value: unknown], void>

  // Memory
  [IpcChannel.Memory_Upsert]: IpcContract<MemoryUpsertInput, MemoryRecord>
  [IpcChannel.Memory_CreateFromChatQa]: IpcContract<
    MemoryCreateFromChatQaInput,
    MemoryCreateFromChatQaResult
  >
  [IpcChannel.Memory_CreateFromChatQaBackground]: IpcContract<
    MemoryCreateFromChatQaInput,
    MemoryCreateFromChatQaBackgroundResult
  >
  [IpcChannel.Memory_DeleteAfterCheckpoint]: IpcContract<
    MemoryDeleteAfterCheckpointInput,
    MemoryDeleteAfterCheckpointResult
  >
  [IpcChannel.Memory_Get]: IpcContract<string, MemoryRecord>
  [IpcChannel.Memory_List]: IpcContract<MemoryListOptions | undefined, MemoryRecord[]>
  [IpcChannel.Memory_Search]: IpcContract<
    [query: string, options?: MemorySearchOptions],
    MemorySearchResult[]
  >
  [IpcChannel.Memory_SetArchived]: IpcContract<[id: string, archived: boolean], MemoryRecord>
  [IpcChannel.Memory_Delete]: IpcContract<string, void>
  [IpcChannel.Memory_GetDiagnostics]: IpcContract<void, MemoryDiagnostics>
  [IpcChannel.Memory_Reindex]: IpcContract<MemoryReindexOptions | undefined, MemoryReindexResult>
  [IpcChannel.Memory_Optimize]: IpcContract<void, MemoryOptimizeResult>

  // Knowledge
  [IpcChannel.Knowledge_GetDiagnostics]: IpcContract<void, KnowledgeDiagnostics>
  [IpcChannel.Knowledge_Reindex]: IpcContract<
    KnowledgeReindexOptions | undefined,
    KnowledgeReindexResult
  >
  [IpcChannel.Knowledge_SyncWorkspace]: IpcContract<
    [workspaceRoot: string, options?: KnowledgeWorkspaceSyncOptions],
    KnowledgeWorkspaceSyncResult
  >

  // Model
  [IpcChannel.Model_ListProviderModels]: IpcContract<
    ListProviderModelsRequest | ChatProviderId,
    ProviderModelCatalog
  >
  [IpcChannel.Model_ValidateProviderRuntime]: IpcContract<
    ValidateProviderRuntimeRequest,
    { ok: boolean; message: string | null }
  >

  // Tool
  [IpcChannel.Tool_GetOverview]: IpcContract<void, ToolOverview>

  // Workbench
  [IpcChannel.Workbench_ListDirectory]: IpcContract<
    WorkbenchListDirectoryRequest,
    WorkbenchListDirectoryResult
  >
  [IpcChannel.Workbench_ReadFile]: IpcContract<WorkbenchReadFileRequest, WorkbenchReadFileResult>
  [IpcChannel.Workbench_IndexProject]: IpcContract<
    WorkbenchIndexProjectRequest,
    WorkbenchIndexProjectResult
  >
  [IpcChannel.Workbench_SaveFile]: IpcContract<WorkbenchSaveFileRequest, WorkbenchSaveFileResult>
  [IpcChannel.Workbench_SaveFileSync]: IpcContract<
    WorkbenchSaveFileRequest,
    WorkbenchSaveFileResult
  >
  [IpcChannel.Workbench_CreateEntry]: IpcContract<
    WorkbenchCreateEntryRequest,
    WorkbenchEntryMutationResult
  >
  [IpcChannel.Workbench_RenameEntry]: IpcContract<
    WorkbenchRenameEntryRequest,
    WorkbenchEntryMutationResult
  >
  [IpcChannel.Workbench_MoveEntry]: IpcContract<WorkbenchMoveEntryRequest, WorkbenchMoveEntryResult>
  [IpcChannel.Workbench_DeleteEntry]: IpcContract<
    WorkbenchDeleteEntryRequest,
    WorkbenchDeleteEntryResult
  >
  [IpcChannel.Workbench_SearchEntries]: IpcContract<
    WorkbenchSearchEntriesRequest,
    WorkbenchSearchEntriesResult
  >
  [IpcChannel.Workbench_RunCommand]: IpcContract<
    WorkbenchRunCommandRequest,
    WorkbenchRunCommandResult
  >
  [IpcChannel.Workbench_StartTerminalSession]: IpcContract<
    WorkbenchTerminalStartRequest,
    WorkbenchTerminalStartResult
  >
  [IpcChannel.Workbench_WriteTerminalInput]: IpcContract<WorkbenchTerminalInputRequest, void>
  [IpcChannel.Workbench_StopTerminalSession]: IpcContract<WorkbenchTerminalStopRequest, void>
  [IpcChannel.Workbench_ReportAgentWorkspaceSignals]: IpcContract<
    WorkbenchReportAgentWorkspaceSignalsRequest,
    void
  >
  [IpcChannel.System_ReadLocalAttachmentFile]: IpcContract<
    SystemLocalAttachmentFileRequest,
    SystemLocalAttachmentFileResult
  >
  [IpcChannel.System_GetWorkspaceGitDiff]: IpcContract<
    SystemWorkspaceGitDiffRequest,
    SystemWorkspaceGitDiffResult
  >
  [IpcChannel.System_GetWorkspaceGitLog]: IpcContract<
    SystemWorkspaceGitLogRequest,
    SystemWorkspaceGitLogResult
  >
  [IpcChannel.System_GenerateWorkspaceGitCommitMessage]: IpcContract<
    SystemWorkspaceGitCommitMessageRequest,
    SystemWorkspaceGitCommitMessageResult
  >
  [IpcChannel.System_PerformWorkspaceGitFileAction]: IpcContract<
    SystemWorkspaceGitFileActionRequest,
    SystemWorkspaceGitFileActionResult
  >
}
