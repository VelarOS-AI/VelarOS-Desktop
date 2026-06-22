import { ChatStreamSessionLog } from '@velaros/core/chat-stream'
import {
  createChatStreamScopeKey,
  normalizeChatStreamWorkspaceContextId,
} from '@velaros/core/chat-stream'
import type {
  ChatStreamDeltaEnvelope,
  ChatStreamEvent,
  ChatStreamEventEnvelope,
  ChatStreamSnapshot,
  ChatStreamSnapshotCursor,
} from '@velaros/core/types'
import { type TimerLease, TimerScope } from '@velaros/core/utils/TimerScope'

/** 流进入 terminal 状态后，内存 snapshot 保留时长（供重连拉取），之后 delete session。 */
const TerminalSnapshotTtlMs = 2 * 60 * 1000

/**
 * 单个 session 在 store 中的托管结构。
 */
interface ManagedSnapshotSession {
  /** 内部 stream 作用域 key；同一 source session 的不同 workspace context 互不重启。 */
  scopeKey: string
  /** 追加 delta/event、生成 snapshot 的有序日志。 */
  log: ChatStreamSessionLog
  /** terminal 后延迟清理的 timer；新 delta/event 会 cancel。 */
  cleanupTimer: Nullable<TimerLease>
}

/**
 * 主进程 **Stream Snapshot** 存储：支持 `renderer` 断线重连按 `cursor` 补发。
 *
 * ## 为何需要
 * `Chat_StreamDelta`/`Event` 是 `fire-and-forget` `IPC`；若 `renderer` 刷新或 `HMR`，
 * 可通过 `Chat_GetStreamSnapshots` + `afterSequence` 拉取遗漏项。
 *
 * ## 生命周期
 * ```
 * start(sessionId)     — 新 run 开始，log.restart()
 * recordDelta/Event    — 每次 IPC 前写入 log
 * terminal event       — scheduleCleanup(TerminalSnapshotTtlMs)
 * TTL 到期且 log 已关闭 — sessions.delete(sessionId)
 * ```
 *
 * 导出单例 {@link chatStreamSnapshotStore}。
 */
class ChatStreamSnapshotStore {
  /** stream scope key → 托管 log + cleanup timer。 */
  private readonly sessions = new Map<string, ManagedSnapshotSession>()

  private readonly timers = new TimerScope({ name: 'ChatStreamSnapshotStore' })

  /**
   * 新一轮执行开始：取消 pending cleanup，log.restart()。
   * 若 session 不存在则新建 ChatStreamSessionLog。
   */
  public start(
    sourceSessionId: string,
    sourceWorkspaceContextId?: LooseOptional<string>
  ): void {
    const scopeKey = createChatStreamScopeKey(sourceSessionId, sourceWorkspaceContextId)
    const existing = this.sessions.get(scopeKey)
    if (existing?.cleanupTimer) {
      existing.cleanupTimer.cancel()
    }

    const log = existing?.log ?? new ChatStreamSessionLog(sourceSessionId, {
      workspaceContextId: sourceWorkspaceContextId,
    })
    log.restart()

    this.sessions.set(scopeKey, {
      scopeKey,
      log,
      cleanupTimer: null,
    })
  }

  /**
   * 追加文本 delta，返回带 sequence 的 envelope（同时作为 IPC payload）。
   */
  public recordDelta(
    sourceSessionId: string,
    text: string,
    sourceWorkspaceContextId?: LooseOptional<string>
  ): ChatStreamDeltaEnvelope {
    return this.getOrCreate(sourceSessionId, sourceWorkspaceContextId).log.appendDelta(text)
  }

  /**
   * 追加结构化 stream event。
   * 若 appendEvent 报告 reachedTerminal，启动 TerminalSnapshotTtlMs 后清理。
   */
  public recordEvent(
    sourceSessionId: string,
    event: ChatStreamEvent,
    sourceWorkspaceContextId?: LooseOptional<string>
  ): ChatStreamEventEnvelope {
    const managed = this.getOrCreate(sourceSessionId, sourceWorkspaceContextId)
    const result = managed.log.appendEvent(event)
    if (result.reachedTerminal) {
      this.scheduleCleanup(managed)
    }
    return result.envelope
  }

  /**
   * 按 `cursor` 批量返回 `snapshot`。
   *
   * @param cursors 指定 `sessionId` + `afterSequence`；省略则返回全部非空 `session`
   * @returns 仅包含 `isStreaming` 或 `items` 非空的 `snapshot`（过滤已清空的无用项）
   */
  public getSnapshots(cursors?: ChatStreamSnapshotCursor[]): ChatStreamSnapshot[] {
    const cursorMap = new Map<string, number>()
    for (const cursor of cursors ?? []) {
      cursorMap.set(this.createCursorScopeKey(cursor), Math.max(0, cursor.afterSequence ?? 0))
    }

    const sessions = !!cursors && !cursors.isEmpty
      ? cursors
          .flatMap((cursor) => this.findSessionsForCursor(cursor))
      : [...this.sessions.values()]

    return sessions
      .map((managed) => managed.log.snapshot(cursorMap.get(managed.scopeKey) ?? 0))
      .filter((snapshot) => snapshot.isStreaming || !snapshot.items.isEmpty)
  }

  /**
   * 获取或懒创建 session；任何写入都会 cancel 已有 cleanupTimer（流仍在进行）。
   */
  private getOrCreate(
    sourceSessionId: string,
    sourceWorkspaceContextId?: LooseOptional<string>
  ): ManagedSnapshotSession {
    const scopeKey = createChatStreamScopeKey(sourceSessionId, sourceWorkspaceContextId)
    const existing = this.sessions.get(scopeKey)
    if (existing) {
      if (existing.cleanupTimer) {
        existing.cleanupTimer.cancel()
        existing.cleanupTimer = null
      }
      return existing
    }

    const managed: ManagedSnapshotSession = {
      scopeKey,
      log: new ChatStreamSessionLog(sourceSessionId, {
        workspaceContextId: sourceWorkspaceContextId,
      }),
      cleanupTimer: null,
    }
    this.sessions.set(scopeKey, managed)
    return managed
  }

  private createCursorScopeKey(cursor: ChatStreamSnapshotCursor): string {
    return createChatStreamScopeKey(cursor.sessionId, cursor.workspaceContextId)
  }

  private findSessionsForCursor(cursor: ChatStreamSnapshotCursor): ManagedSnapshotSession[] {
    const workspaceContextId = normalizeChatStreamWorkspaceContextId(cursor.workspaceContextId)
    if (workspaceContextId) {
      const session = this.sessions.get(this.createCursorScopeKey(cursor))
      return session ? [session] : []
    }

    return [...this.sessions.values()].filter(
      (session) => session.log.sessionId === cursor.sessionId
    )
  }

  /**
   * terminal 后 TerminalSnapshotTtlMs 删除 session（若期间无新 run 且 log 仍 closed）。
   */
  private scheduleCleanup(managed: ManagedSnapshotSession): void {
    if (managed.cleanupTimer) {
      managed.cleanupTimer.cancel()
    }

    managed.cleanupTimer = this.timers.after(TerminalSnapshotTtlMs, () => {
      const current = this.sessions.get(managed.scopeKey)
      if (!current || current !== managed || current.log.isOpen) return
      this.sessions.delete(managed.scopeKey)
    })
  }
}

/** 全进程唯一的 stream snapshot 存储。 */
const chatStreamSnapshotStore = new ChatStreamSnapshotStore()

export { ChatStreamSnapshotStore, chatStreamSnapshotStore }
