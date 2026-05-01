import type {
  ChatStreamDeltaEnvelope,
  ChatStreamEvent,
  ChatStreamEventEnvelope,
  ChatStreamSnapshot,
  ChatStreamSnapshotCursor,
  ChatStreamSnapshotItem,
} from '@shared/types'

interface BufferedStreamSession {
  sourceSessionId: string
  isStreaming: boolean
  latestSequence: number
  items: ChatStreamSnapshotItem[]
  cleanupTimer: ReturnType<typeof setTimeout> | null
}

const TerminalSnapshotTtlMs = 2 * 60 * 1000
const MaxBufferedItems = 10_000

class ChatStreamSnapshotStore {
  private readonly sessions = new Map<string, BufferedStreamSession>()

  start(sourceSessionId: string): void {
    const existing = this.sessions.get(sourceSessionId)
    if (existing?.cleanupTimer) {
      clearTimeout(existing.cleanupTimer)
    }

    this.sessions.set(sourceSessionId, {
      sourceSessionId,
      isStreaming: true,
      latestSequence: existing?.latestSequence ?? 0,
      items: [],
      cleanupTimer: null,
    })
  }

  recordDelta(sourceSessionId: string, text: string): ChatStreamDeltaEnvelope {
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

  recordEvent(sourceSessionId: string, event: ChatStreamEvent): ChatStreamEventEnvelope {
    const session = this.getOrCreateSession(sourceSessionId)
    const sequence = this.nextSequence(session)
    session.items.push({
      kind: 'event',
      sequence,
      event,
    })
    this.trimSession(session)

    if (event.type === 'end' || event.type === 'error') {
      this.markTerminal(session)
    }

    return {
      sourceSessionId,
      event,
      sequence,
    }
  }

  getSnapshots(cursors?: ChatStreamSnapshotCursor[]): ChatStreamSnapshot[] {
    const cursorMap = new Map<string, number>()
    for (const cursor of cursors ?? []) {
      cursorMap.set(cursor.sessionId, Math.max(0, cursor.afterSequence ?? 0))
    }

    const sessions = cursors?.length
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
      .filter((snapshot) => snapshot.isStreaming || snapshot.items.length > 0)
  }

  private getOrCreateSession(sourceSessionId: string): BufferedStreamSession {
    const existing = this.sessions.get(sourceSessionId)
    if (existing) {
      if (existing.cleanupTimer) {
        clearTimeout(existing.cleanupTimer)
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
      clearTimeout(session.cleanupTimer)
    }

    session.cleanupTimer = setTimeout(() => {
      const current = this.sessions.get(session.sourceSessionId)
      if (current !== session || current.isStreaming) {
        return
      }
      this.sessions.delete(session.sourceSessionId)
    }, TerminalSnapshotTtlMs)
  }
}

export const chatStreamSnapshotStore = new ChatStreamSnapshotStore()
