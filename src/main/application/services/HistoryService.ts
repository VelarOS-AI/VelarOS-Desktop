import type {
  ChatSaveSessionStateRequest,
  ChatSessionStateDiskEntry,
  ChatSessionStateSaveSnapshot,
  ChatStartupSessionStateResponse,
} from '@velaros/ipc'
import type { ChatFolderRegistrySnapshot, ChatSessionPayloadSnapshot } from '@velaros/ipc/protocol'

import { isEmpty, Log } from '@velaros-ai/velaros/core'

import { readChatStreamRecoveryCheckpoint } from '@shared/conversation/ChatStreamRecoveryCheckpoint'

import { settleTasks } from '../../utils/async'
import { HistoryOperationScope } from '../runtime/HistoryOperationScope'
import type { ChatFolderRegistryStoreApi } from '../state/ChatFolderRegistryStore'
import type { ChatPayloadStoreApi } from '../state/ChatPayloadStore'
import type { ChatStateStoreApi } from '../state/ChatStateStore'
import type { StreamRecoveryStoreApi } from '../state/StreamRecoveryStore'

/** 历史变更的旁路观察者；普通通知失败只记诊断，关闭失败参与收尾回执。 */
export interface HistoryObserver {
  name: string
  saving?(sessionId: string, snapshot: ChatSessionStateSaveSnapshot): void
  saved?(sessionId: string, snapshot: ChatSessionStateSaveSnapshot): void | Promise<void>
  loaded?(entry: ChatSessionStateDiskEntry, source: 'load-all' | 'startup'): void | Promise<void>
  deleting?(sessionId: string): void
  deleted?(sessionId: string): void | Promise<void>
  closeSession?(sessionId: string): void | Promise<void>
  close?(): void | Promise<void>
}

/** 组合根提供产品存储、恢复确认和执行停止端口。 */
export interface HistoryServiceOptions {
  state: Pick<
    ChatStateStoreApi,
    | 'saveSession'
    | 'saveSessionSync'
    | 'loadAllSessions'
    | 'loadStartupSessionState'
    | 'closeSessionWrites'
    | 'deleteSession'
    | 'purgeOrphanSidePartitions'
  >
  payloads: Pick<
    ChatPayloadStoreApi,
    'saveSessionPayloads' | 'saveSessionPayloadsSync' | 'closeSessionWrites'
  >
  folders: Pick<ChatFolderRegistryStoreApi, 'save' | 'saveSync' | 'loadActiveMemberSessionId'>
  recovery: Pick<StreamRecoveryStoreApi, 'acknowledge' | 'closeSession' | 'flush'>
  stopSession(sessionId: string): Promise<void>
  observers: readonly HistoryObserver[]
}

/** 历史写入、恢复和删除由同一 owner 管理，退出回执覆盖全部已接受工作。 */
export interface HistoryServiceApi {
  saveSession(request: ChatSaveSessionStateRequest): Promise<void>
  saveSessionSync(request: ChatSaveSessionStateRequest): void
  savePayloads(sessions: ChatSessionPayloadSnapshot[]): Promise<void>
  savePayloadsSync(sessions: ChatSessionPayloadSnapshot[]): void
  saveFolders(snapshot: ChatFolderRegistrySnapshot): Promise<void>
  saveFoldersSync(snapshot: ChatFolderRegistrySnapshot): void
  loadSessions(): Promise<ChatSessionStateDiskEntry[]>
  loadStartupSession(): Promise<ChatStartupSessionStateResponse>
  deleteSession(sessionId: string): Promise<void>
  close(): Promise<void>
}

export class HistoryService implements HistoryServiceApi {
  private readonly log = Log.tag('HistoryService')
  private readonly operations = new HistoryOperationScope()

  constructor(private readonly options: HistoryServiceOptions) {
    this.observe(null, 'startup-purge', () => options.state.purgeOrphanSidePartitions())
  }

  public saveSession(request: ChatSaveSessionStateRequest): Promise<void> {
    this.operations.assertOpen(request.sessionId)
    const { sessionId, snapshot } = structuredClone(request)
    if (!snapshot) return Promise.resolve()
    this.notify(sessionId, 'saving', (observer) => observer.saving?.(sessionId, snapshot))
    return this.operations.track(sessionId, this.saveSnapshot(sessionId, snapshot))
  }

  private async saveSnapshot(
    sessionId: string,
    snapshot: ChatSessionStateSaveSnapshot
  ): Promise<void> {
    const sequence = readChatStreamRecoveryCheckpoint(
      snapshot.session?.streamRecoveryCheckpoint
    ).sequence
    const receipt = await this.options.state.saveSession(sessionId, snapshot)
    if (receipt.status !== 'committed') return
    this.notify(sessionId, 'saved', (observer) => observer.saved?.(sessionId, snapshot))
    await this.options.recovery.acknowledge(sessionId, sequence)
  }

  /** 同步落盘先完成，异步恢复确认仍纳入应用退出回执。 */
  public saveSessionSync(request: ChatSaveSessionStateRequest): void {
    this.operations.assertOpen(request.sessionId)
    const { sessionId, snapshot } = structuredClone(request)
    if (!snapshot) return
    const sequence = readChatStreamRecoveryCheckpoint(
      snapshot.session?.streamRecoveryCheckpoint
    ).sequence
    this.notify(sessionId, 'saving', (observer) => observer.saving?.(sessionId, snapshot))
    const receipt = this.options.state.saveSessionSync(sessionId, snapshot)
    if (receipt.status !== 'committed') return
    this.notify(sessionId, 'saved', (observer) => observer.saved?.(sessionId, snapshot))
    void this.operations
      .track(sessionId, this.options.recovery.acknowledge(sessionId, sequence))
      .catch((error) => {
        this.log.error('history recovery acknowledgement failed', { sessionId, error })
      })
  }

  public savePayloads(sessions: ChatSessionPayloadSnapshot[]): Promise<void> {
    this.operations.assertOpen()
    const snapshots = structuredClone(sessions)
    for (const snapshot of snapshots) this.operations.assertOpen(snapshot.sessionId)
    return this.operations.track(
      null,
      settleTasks(
        snapshots.map(
          (snapshot) => () =>
            this.operations.track(
              snapshot.sessionId,
              this.options.payloads.saveSessionPayloads(snapshot, { preserveRuntimePayloads: true })
            )
        ),
        'History operations failed'
      )
    )
  }

  /** 同步批量写逐项完成，全部尝试后报告失败。 */
  public savePayloadsSync(sessions: ChatSessionPayloadSnapshot[]): void {
    this.operations.assertOpen()
    const failures: unknown[] = []
    for (const snapshot of structuredClone(sessions)) {
      try {
        this.operations.assertOpen(snapshot.sessionId)
        this.options.payloads.saveSessionPayloadsSync(snapshot, { preserveRuntimePayloads: true })
        // @arch-guard:suspend code-style/require-error-logging 理由：单项失败不中断其余会话，全部写完后以 AggregateError 抛出。
      } catch (error) {
        failures.push(error)
      }
    }
    if (!isEmpty(failures)) throw new AggregateError(failures, 'Chat payload writes failed')
  }

  public saveFolders(snapshot: ChatFolderRegistrySnapshot): Promise<void> {
    this.operations.assertOpen()
    return this.operations.track(null, this.options.folders.save(structuredClone(snapshot)))
  }

  public saveFoldersSync(snapshot: ChatFolderRegistrySnapshot): void {
    this.operations.assertOpen()
    this.options.folders.saveSync(snapshot)
  }

  public loadSessions(): Promise<ChatSessionStateDiskEntry[]> {
    this.operations.assertOpen()
    return this.operations.track(null, this.loadAll())
  }

  private async loadAll(): Promise<ChatSessionStateDiskEntry[]> {
    const entries = (await this.options.state.loadAllSessions()).filter(
      (entry) => !this.operations.isClosed(entry.sessionId)
    )
    for (const entry of entries)
      this.notify(entry.sessionId, 'loaded', (observer) => observer.loaded?.(entry, 'load-all'))
    return entries
  }

  public loadStartupSession(): Promise<ChatStartupSessionStateResponse> {
    this.operations.assertOpen()
    return this.operations.track(null, this.loadStartup())
  }

  private async loadStartup(): Promise<ChatStartupSessionStateResponse> {
    const activeId = await this.options.folders.loadActiveMemberSessionId()
    const response = await this.options.state.loadStartupSessionState(activeId)
    if (response.activeEntry && this.operations.isClosed(response.activeEntry.sessionId))
      return { ...response, activeEntry: null }
    if (response.activeEntry) {
      const entry = response.activeEntry
      this.notify(entry.sessionId, 'loaded', (observer) => observer.loaded?.(entry, 'startup'))
    }
    return response
  }

  /** 立即拒绝本服务的迟到写入，停止执行并排空各写者后再删除文件。 */
  public deleteSession(sessionId: string): Promise<void> {
    return this.operations.deleteSession(
      sessionId,
      () => this.notify(sessionId, 'deleting', (observer) => observer.deleting?.(sessionId)),
      () => this.deleteStoredSession(sessionId)
    )
  }

  private async deleteStoredSession(sessionId: string): Promise<void> {
    await this.options.stopSession(sessionId)
    // 全部关闭回执结算后再处理异常；观察者关闭也必须尝试，失败时保留盘面。
    const failures: unknown[] = []
    try {
      await settleTasks(
        [
          () => this.options.state.closeSessionWrites(sessionId),
          () => this.options.payloads.closeSessionWrites(sessionId),
          () => this.operations.drain(sessionId),
        ],
        'History operations failed'
      )
      // @arch-guard:suspend code-style/require-error-logging 理由：写入端关闭失败先收下，观察者照常关闭，之后一并抛出。
    } catch (error) {
      failures.push(error)
    }
    try {
      await settleTasks(
        [
          () => this.options.recovery.closeSession(sessionId),
          ...this.options.observers.map((observer) => () => observer.closeSession?.(sessionId)),
        ],
        'History operations failed'
      )
      // @arch-guard:suspend code-style/require-error-logging 理由：与写入端的关闭失败一并以 AggregateError 抛出。
    } catch (error) {
      failures.push(error)
    }
    if (!isEmpty(failures))
      throw new AggregateError(failures, 'Chat history deletion could not close all writers')
    await this.options.state.deleteSession(sessionId)
    this.notify(sessionId, 'deleted', (observer) => observer.deleted?.(sessionId))
  }

  /** 应用停止执行生产者后调用；相同关闭回执覆盖读写、恢复及全部观察者。 */
  public close(): Promise<void> {
    return this.operations.close(() => this.closeAll())
  }

  private async closeAll(): Promise<void> {
    const failures: unknown[] = []
    try {
      await this.operations.drain()
      // @arch-guard:suspend code-style/require-error-logging 理由：排空失败先收下，恢复日志与观察者照常收尾，之后一并抛出。
    } catch (error) {
      failures.push(error)
    }
    try {
      await settleTasks(
        [
          () => this.options.recovery.flush(),
          ...this.options.observers.map((observer) => () => observer.close?.()),
        ],
        'History operations failed'
      )
      // @arch-guard:suspend code-style/require-error-logging 理由：与排空失败一并以 AggregateError 抛出。
    } catch (error) {
      failures.push(error)
    }
    if (!isEmpty(failures)) throw new AggregateError(failures, 'Chat history shutdown failed')
  }

  private notify(
    sessionId: string,
    action: string,
    invoke: (observer: HistoryObserver) => void | Promise<void>
  ): void {
    for (const observer of this.options.observers)
      this.observe(sessionId, `${observer.name}:${action}`, () => invoke(observer))
  }

  private observe(
    sessionId: Nullable<string>,
    action: string,
    operation: () => unknown | Promise<unknown>
  ): void {
    try {
      const result = operation()
      void this.operations.track(
        sessionId,
        Promise.resolve(result).catch((error) => {
          this.log.warn('history observer failed', { sessionId, action, error })
        })
      )
    } catch (error) {
      this.log.warn('history observer failed', { sessionId, action, error })
    }
  }
}
