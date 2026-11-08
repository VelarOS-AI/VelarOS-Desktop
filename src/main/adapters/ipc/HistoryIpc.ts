import { IpcChannel } from '@velaros/ipc'

import type { HistoryServiceApi } from '../../application/services/HistoryService'
import type { SessionSearchServiceApi } from '../../application/services/SessionSearchService'
import type { ChatFolderRegistryStoreApi } from '../../application/state/ChatFolderRegistryStore'
import type { ChatPayloadStoreApi } from '../../application/state/ChatPayloadStore'
import type { ChatStateStoreApi } from '../../application/state/ChatStateStore'

import { type IpcAdapter, IpcEndpoint } from './IpcEndpoint'

/** 历史查询与持久化服务的 IPC 注入。 */
interface HistoryIpcOptions {
  service: HistoryServiceApi
  state: Pick<ChatStateStoreApi, 'loadOlderMessages' | 'loadWorkerThreadDetail'>
  folders: Pick<ChatFolderRegistryStoreApi, 'load'>
  payloads: Pick<ChatPayloadStoreApi, 'loadSessionPayloads'>
  search: SessionSearchServiceApi
}

/** 历史查询 IPC 的注册与释放由应用统一管理。 */
class HistoryIpc extends IpcEndpoint implements IpcAdapter {
  constructor(private readonly options: HistoryIpcOptions) {
    super()
  }

  protected registerHandlers(): void {
    this.handleResult(IpcChannel.Chat_SaveSessionState, (_event, request) =>
      this.options.service.saveSession(request)
    )
    this.handleSyncResult(IpcChannel.Chat_SaveSessionStateSync, (_event, request) =>
      this.options.service.saveSessionSync(request)
    )
    this.handleResult(IpcChannel.Chat_DeleteSessionState, (_event, request) =>
      this.options.service.deleteSession(request.sessionId)
    )
    this.handleResult(IpcChannel.Chat_PersistSessionWorkspacePayloads, (_event, request) =>
      this.options.service.savePayloads(request.sessions)
    )
    this.handleSyncResult(IpcChannel.Chat_PersistSessionWorkspacePayloadsSync, (_event, request) =>
      this.options.service.savePayloadsSync(request.sessions)
    )
    this.handleResult(IpcChannel.Chat_SaveFolderRegistry, (_event, request) =>
      this.options.service.saveFolders(request.snapshot)
    )
    this.handleSyncResult(IpcChannel.Chat_SaveFolderRegistrySync, (_event, request) =>
      this.options.service.saveFoldersSync(request.snapshot)
    )
    this.handleResult(IpcChannel.Chat_LoadAllSessionStates, () =>
      this.options.service.loadSessions()
    )
    this.handleResult(IpcChannel.Chat_LoadStartupSessionState, () =>
      this.options.service.loadStartupSession()
    )
    this.handleResult(IpcChannel.Chat_SearchSessions, (_event, request) =>
      this.options.search.searchSessions(request)
    )
    this.handleResult(IpcChannel.Chat_LoadFolderRegistry, () => this.options.folders.load())
    this.handleResult(IpcChannel.Chat_LoadOlderMessages, (_event, request) =>
      this.options.state.loadOlderMessages(
        request.sessionId,
        request.beforeIndex,
        request.count,
        request.branchId
      )
    )
    this.handleResult(IpcChannel.Chat_LoadWorkerThreadDetail, async (_event, request) => ({
      workerThread: await this.options.state.loadWorkerThreadDetail(
        request.sessionId,
        request.threadId
      ),
    }))
    this.handleResult(IpcChannel.Chat_LoadSessionWorkspacePayloads, (_event, request) =>
      this.options.payloads.loadSessionPayloads(request.sessionId)
    )
  }
}

/** 应用装配历史查询端口，领域入口保持独立于 Electron。 */
export function createHistoryIpc(options: HistoryIpcOptions): IpcAdapter {
  return new HistoryIpc(options)
}
