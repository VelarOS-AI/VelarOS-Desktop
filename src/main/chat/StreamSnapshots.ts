import { type TimerLease, TimerScope } from '@velaros/core/utils/TimerScope'

import type {
  ChatStreamDeltaEnvelope,
  ChatStreamEvent,
  ChatStreamEventEnvelope,
  ChatStreamSnapshot,
  ChatStreamSnapshotCursor,
  ChatStreamSnapshotItem,
} from '@shared/types'

interface BufferedStreamSession {
  /** chat session id（renderer 侧 sourceSessionId）。 */
  sourceSessionId: string
  /** 是否仍在 stream 中；end/error 后置为 false 并启动 TTL 清理。 */
  isStreaming: boolean
  /** 单调递增的 sequence；snapshot 查询用 afterSequence 过滤已消费项。 */
  latestSequence: number
  /** 缓冲的 delta/event，按 sequence 升序。 */
  items: ChatStreamSnapshotItem[]
  /** end/error 触发的延迟清理 timer。 */
  cleanupTimer: Nullable<TimerLease>
}

/** stream 终止后保留 buffer 的时间，让 renderer 重连仍可获取末尾内容。 */
const TerminalSnapshotTtlMs = 2 * 60 * 1000
/** 单 session buffer 上限；超量时按时间顺序滚动丢弃最旧条目。 */
const MaxBufferedItems = 10_000
const TerminalStreamStateKinds = new Set(['done', 'aborted', 'error'])

function isTerminalChatStreamEvent(event: ChatStreamEvent): boolean {
  return (
    event.type === 'end' ||
    event.type === 'error' ||
    (event.type === 'state' && TerminalStreamStateKinds.has(event.payload.kind))
  )
}

/**
 * Chat stream snapshot 缓存。
 *
 * 维护 sourceSessionId -> 序列化 stream items 的主进程缓存。renderer
 * 重连或新挂载组件时通过 `getSnapshots(cursors)` 补齐缺失的增量，
 * 实现“断线不丢消息 / 新窗口能看到正在进行的回复”。
 *
 * 注意：本 store 是进程内单例，重启主进程会丢失所有缓存的快照。
 */
class ChatStreamSnapshotStore {
  private readonly sessions = new Map<string, BufferedStreamSession>()
  private readonly timers = new TimerScope({ name: 'ChatStreamSnapshotStore' })

  public start(sourceSessionId: string): void {
    const existing = this.sessions.get(sourceSessionId)
    if (existing?.cleanupTimer) {
      existing.cleanupTimer.cancel()
    }

    this.sessions.set(sourceSessionId, {
      sourceSessionId,
      isStreaming: true,
      latestSequence: existing?.latestSequence ?? 0,
      items: [],
      cleanupTimer: null,
    })
  }

  public recordDelta(sourceSessionId: string, text: string): ChatStreamDeltaEnvelope {
    const session = this.getOrCreateSession(sourceSessionId)
    const sequence = this.nextSequence(session)
    session.items.push({
      kind: 'delta',
      sequence,
      text,
    })
    this.trimSession(session)

    return {
      sourceSessionId,
      text,
      sequence,
    }
  }

  public recordEvent(sourceSessionId: string, event: ChatStreamEvent): ChatStreamEventEnvelope {
    const session = this.getOrCreateSession(sourceSessionId)
    const sequence = this.nextSequence(session)
    session.items.push({
      kind: 'event',
      sequence,
      event,
    })
    this.trimSession(session)

    if (isTerminalChatStreamEvent(event)) {
      this.markTerminal(session)
    }

    return {
      sourceSessionId,
      event,
      sequence,
    }
  }

  public getSnapshots(cursors?: ChatStreamSnapshotCursor[]): ChatStreamSnapshot[] {
    const cursorMap = new Map<string, number>()
    for (const cursor of cursors ?? []) {
      cursorMap.set(cursor.sessionId, Math.max(0, cursor.afterSequence ?? 0))
    }

    const sessions = !!cursors && !cursors.isEmpty
      ? cursors
          .map((cursor) => this.sessions.get(cursor.sessionId))
          .filter((session): session is BufferedStreamSession => !!session)
      : [...this.sessions.values()]

    return sessions
      .map((session) => {
        const afterSequence = cursorMap.get(session.sourceSessionId) ?? 0
        return {
          sourceSessionId: session.sourceSessionId,
          isStreaming: session.isStreaming,
          latestSequence: session.latestSequence,
          items: session.items.filter((item) => item.sequence > afterSequence),
        } satisfies ChatStreamSnapshot
      })
      .filter((snapshot) => snapshot.isStreaming || !snapshot.items.isEmpty)
  }

  private getOrCreateSession(sourceSessionId: string): BufferedStreamSession {
    const existing = this.sessions.get(sourceSessionId)
    if (existing) {
      if (existing.cleanupTimer) {
        existing.cleanupTimer.cancel()
        existing.cleanupTimer = null
      }
      return existing
    }

    const session: BufferedStreamSession = {
      sourceSessionId,
      isStreaming: true,
      latestSequence: 0,
      items: [],
      cleanupTimer: null,
    }
    this.sessions.set(sourceSessionId, session)
    return session
  }

  private nextSequence(session: BufferedStreamSession): number {
    session.latestSequence += 1
    return session.latestSequence
  }

  private trimSession(session: BufferedStreamSession): void {
    if (session.items.length <= MaxBufferedItems) {
      return
    }

    session.items.splice(0, session.items.length - MaxBufferedItems)
  }

  private markTerminal(session: BufferedStreamSession): void {
    session.isStreaming = false

    if (session.cleanupTimer) {
      session.cleanupTimer.cancel()
    }

    session.cleanupTimer = this.timers.after(TerminalSnapshotTtlMs, () => {
      const current = this.sessions.get(session.sourceSessionId)
      if (current !== session || current.isStreaming) {
        return
      }
      this.sessions.delete(session.sourceSessionId)
    })
  }
}

const chatStreamSnapshotStore = new ChatStreamSnapshotStore()

export { ChatStreamSnapshotStore, chatStreamSnapshotStore }
