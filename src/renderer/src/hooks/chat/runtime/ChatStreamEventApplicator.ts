import type { AppLocale, ChatStreamEvent, StreamStatePayload } from '@velaros/ipc/protocol'
import { type ChatStreamLogEntry, chatStreamProtocol } from '@velaros/ipc/protocol'

import { isPresent } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'

import {
  ConversationCommandOutputNotice,
  isConversationCommandOutputProjection,
} from '@shared/conversation/ConversationCommandOutput'
import { applyScriptLiveOutput } from '@/runtime/conversation/scriptLiveOutput'

import { formatChatErrorMessage } from '../state/session/chatSessionMessageState'
import { applyNoticeToSession } from '../state/stream/chatStreamConversationState'
import {
  applyStreamErrorToSession,
  applyStreamStateToSession,
} from '../state/stream/chatStreamRuntimeState'

import type { PendingStreamSessionState } from './models/chatStreamingStore'
import type { ChatSession } from './models/chatTypes'

interface ChatStreamEventApplicatorContext {
  clearPendingStreamState: (sessionId: string) => void
  finalizePendingStop: (sessionId: string) => void
  getPendingStreamState: (sessionId: string) => PendingStreamSessionState
  isSessionStreaming: (sessionId: string) => boolean
  locale: AppLocale
  markSessionStreaming: (sessionId: string, streaming: boolean) => void
  updateSession: (sessionId: string, updater: (session: ChatSession) => ChatSession) => void
}

/**
 * 域：**一个 stream 事件 → 一次会话 reducer 调用**的唯一映射表（renderer 侧）。
 *
 * ## 两个入口是同一张 switch 的两种模式
 *  - `applyLive`：前台活跃流，由起搏器按序放出；流已收尾后异步回调的迟到事件在这里兜底丢弃。
 *  - `applyCached` / `replayLogEntry`：后台会话积压与快照恢复，按序直写。
 *
 * ## 关键不变量（改这些会破什么）
 *  - **终态只由 `finalizePendingStop` 收口**：`end` 与 `done` 是两个独立信号，先到的一方只
 *    登记 pending 标记，两者齐了才真正收尾（见 useChatStreamingFinalize）。
 *  - **本层不判断该不该应用**：谁该被丢弃（用户已中止 / 迟到序号）由 listen + consumer 判定。
 *  - **旧版本恢复日志里的条目不投影**：正文增量与思考、工具、子线程、调试这些当前运行时不再产生的
 *    事件，主进程读日志时已读成 `retired`，重放时只确认序号（见 {@link replayLogEntry}）。
 */
export class ChatStreamEventApplicator {
  constructor(private readonly context: ChatStreamEventApplicatorContext) {}

  public applyCached(sessionId: string, event: ChatStreamEvent): void {
    this.applyEvent(sessionId, event)
  }

  public applyLive(sessionId: string, event: ChatStreamEvent): void {
    if (!this.context.isSessionStreaming(sessionId)) return

    this.applyEvent(sessionId, event)
  }

  public replayLogEntry(sessionId: string, entry: ChatStreamLogEntry): void {
    if (entry.kind === 'event') this.applyCached(sessionId, entry.event)
  }

  private applyEvent(sessionId: string, event: ChatStreamEvent): void {
    switch (event.type) {
      case 'notice':
        // 脚本卡上的运行中输出只是展示，不进会话记录。
        if (event.kind === ConversationCommandOutputNotice) {
          if (isConversationCommandOutputProjection(event.payload))
            applyScriptLiveOutput(event.payload)
          return
        }
        this.context.updateSession(sessionId, (session) => applyNoticeToSession(session, event))
        return
      case 'state':
        this.applyStreamState(sessionId, event.payload)
        return
      case 'end':
        this.context.getPendingStreamState(sessionId).pendingStreamEnd = true
        this.context.finalizePendingStop(sessionId)
        return
      case 'error':
        this.applyError(sessionId, event.payload)
        return
    }
  }

  private applyStreamState(sessionId: string, payload: StreamStatePayload): void {
    if (chatStreamProtocol.isDonePayload(payload)) {
      const pending = this.context.getPendingStreamState(sessionId)
      pending.pendingDonePayload = payload
      if (pending.pendingStreamEnd) {
        this.context.finalizePendingStop(sessionId)
      }
      return
    }

    let shouldStop = false
    let shouldResume = false
    this.context.updateSession(sessionId, (session) => {
      const result = applyStreamStateToSession(session, payload)
      shouldStop = !!result.shouldStopStreaming
      shouldResume = !!result.shouldResumeStreaming
      return result.session
    })

    if (shouldStop) {
      this.context.markSessionStreaming(sessionId, false)
      this.context.clearPendingStreamState(sessionId)
    }
    // 等回答期间也可接收补充说明；是否清除等待状态由明确的回答回执决定。
    if (shouldResume) this.context.markSessionStreaming(sessionId, true)
  }

  private applyError(
    sessionId: string,
    payload: Extract<ChatStreamEvent, { type: 'error' }>['payload']
  ): void {
    const appError = AppError.from(payload, 'IPC')
    this.context.updateSession(sessionId, (session) =>
      applyStreamErrorToSession(
        session,
        formatChatErrorMessage(appError, this.context.locale, {
          didRetry: isPresent(session.runtime.connectionRetryAttempt),
        })
      )
    )
    this.context.markSessionStreaming(sessionId, false)
    this.context.clearPendingStreamState(sessionId)
  }
}
