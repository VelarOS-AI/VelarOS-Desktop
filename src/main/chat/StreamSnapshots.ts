import { join } from 'node:path'

import type {
  ChatStreamDeltaEnvelope,
  ChatStreamEvent,
  ChatStreamEventEnvelope,
  ChatStreamSnapshot,
  ChatStreamSnapshotCursor,
} from '@velaros-ai/agent/protocol'
import { Log } from '@velaros-ai/core'

import { listStreamRecoveryPaths, StreamRecoveryStore } from '../storage/chat/StreamRecoveryStore'
import { storagePathService } from '../storage/core/PathService'

const RecoveryFileName = 'stream-recovery-v1.jsonl'
const log = Log.tag('ChatStreamSnapshots')

/** 单一流序号/恢复入口：持久化成功后交出信封，权威转录仍由会话 StateStore 保存。 */
class ChatStreamSnapshotStore {
  constructor(private readonly recovery: StreamRecoveryStore) {}

  public start(
    sourceSessionId: string,
    onRecoveryFailure?: (error: unknown) => void
  ): Promise<number | null> {
    const reportFailure = (error: unknown): null => {
      log.error('聊天流恢复日志初始化失败', { error, sourceSessionId })
      onRecoveryFailure?.(error)
      return null
    }
    try {
      return this.recovery.start(sourceSessionId).catch(reportFailure)
    } catch (error) {
      return Promise.resolve(reportFailure(error))
    }
  }

  public async recordDelta(
    sourceSessionId: string,
    text: string
  ): Promise<ChatStreamDeltaEnvelope> {
    const sequence = await this.recovery.appendDelta(sourceSessionId, text)
    return { sourceSessionId, text, sequence }
  }

  public async recordEvent(
    sourceSessionId: string,
    event: ChatStreamEvent
  ): Promise<ChatStreamEventEnvelope> {
    const sequence = await this.recovery.appendEvent(sourceSessionId, event)
    return { sourceSessionId, event, sequence }
  }

  public getSnapshots(cursors?: ChatStreamSnapshotCursor[]): Promise<ChatStreamSnapshot[]> {
    return this.recovery.getSnapshots(cursors)
  }

  public acknowledge(
    sourceSessionId: string,
    sequence: number,
    afterSequence?: number
  ): Promise<void> {
    return this.recovery.acknowledge(sourceSessionId, sequence, afterSequence)
  }

  public closeSession(sourceSessionId: string): Promise<void> {
    return this.recovery.closeSession(sourceSessionId)
  }

  public reopenSession(sourceSessionId: string): void {
    this.recovery.reopenSession(sourceSessionId)
  }

  public flush(): Promise<void> {
    return this.recovery.flush()
  }
}

const chatStreamSnapshotStore = new ChatStreamSnapshotStore(
  new StreamRecoveryStore({
    pathOf: (sessionId) =>
      join(storagePathService.getSessionArchivePath(sessionId), RecoveryFileName),
    listPaths: () =>
      listStreamRecoveryPaths(
        storagePathService.getChatSessionsPath(),
        RecoveryFileName,
        (error, path) => log.error('会话流恢复目录不可读', { error, path })
      ),
    reportError: (error, sourceSessionId) =>
      log.error('聊天流持久化/恢复失败', { error, sourceSessionId }),
  })
)

export { chatStreamSnapshotStore }
