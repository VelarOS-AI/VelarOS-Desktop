import { type ChatStreamLogEntry, chatStreamProtocol } from '@velaros-ai/agent/chat-stream'
import type {
  AppLocale,
  ChatPromptFeatureId,
  ChatStreamEvent,
  SerializedMessage,
  StreamStatePayload,
} from '@velaros-ai/agent/protocol'
import { isFalse, isPresent } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'

import { formatChatErrorMessage } from '../../state/session/chatSessionState'
import {
  applyDebugPayloadToSession,
  applyNoticeToSession,
  applyReasoningDeltaToSession,
  applyStreamErrorToSession,
  applyStreamStateToSession,
  applyToolCallToSession,
  applyToolMetadataToSession,
  applyToolProgressToSession,
  applyToolResultToSession,
  applyWorkerThreadEventToSession,
} from '../../state/stream/chatStreamState'
import {
  hasHtmlArtifactProtocolPrompt,
  readEnabledPromptFeatures,
} from '../models/chatStreamingEventModel'
import { setPendingHtmlArtifactProtocolEnabled } from '../models/chatStreamingPendingState'
import type { PendingStreamSessionState } from '../models/chatStreamingStore'
import type { ChatSession } from '../models/chatTypes'

/**
 * 会让这条流走到头的 state payload。`done` 不在内：它走 `finalizePendingStop`，那条路自己封口。
 * `awaiting-*` 在内——run 会以新的一条流续上，旧流留下的未闭合制品必须就地定格。
 */
function isTerminalStreamStatePayload(payload: StreamStatePayload): boolean {
  return (
    payload.kind === 'error' ||
    payload.kind === 'aborted' ||
    payload.kind === 'awaiting-confirmation' ||
    payload.kind === 'awaiting-input'
  )
}

export interface ChatStreamEventApplicatorContext {
  clearPendingStreamState: (sessionId: string) => void
  finalizePendingStop: (sessionId: string) => void
  flushPendingTextDelta: (sessionId: string) => void
  getPendingClientRequest: (sessionId: string) => Nullable<SerializedMessage[]>
  getPendingStreamState: (sessionId: string) => PendingStreamSessionState
  isSessionStreaming: (sessionId: string) => boolean
  locale: AppLocale
  markSessionStreaming: (sessionId: string, streaming: boolean) => void
  onPromptFeaturesEnabled?: (features: ChatPromptFeatureId[], sessionId: string) => void
  /**
   * 给仍在流式态的 html-artifact 协议块封口。**每条终止路径都要调**：error / aborted /
   * awaiting-* 都不经 `finalizePendingStop`，漏封则制品块永久卡「正在生成 HTML…」，
   * 且紧随其后的 `clearPendingStreamState` 会丢掉协议状态，之后再没有任何人能封上它。
   */
  sealHtmlArtifactProtocol: (sessionId: string) => void
  setPendingClientRequest: (sessionId: string, request: null) => void
  updateSession: (sessionId: string, updater: (session: ChatSession) => ChatSession) => void
}

/**
 * 域：**一个 stream 事件 → 一次会话 reducer 调用**的唯一映射表（renderer 侧）。
 *
 * ## 三个入口是同一张 switch 的三种模式（改一个必须想清另外两个）
 *  - `applyLive`：前台活跃流。进事件前先 flush 已缓冲的正文，保证「正文 → 事件」的相对顺序
 *    与模型输出顺序一致（工具卡不会插到它之前的那段话前面）。
 *  - `applyDeferredLive`：起搏器已经按序放过正文了，**不再 flush**（`flushBeforeEvent:false`），
 *    否则会把起搏器尚未吐完的尾巴抢先塞进去，出现「后半句跑到工具卡后面」。
 *  - `applyCached` / `replayLogEntry`：后台会话与快照恢复。无节奏概念，按序直写。
 *
 * ## 关键不变量（改这些会破什么）
 *  - **终态只由 `finalizePendingStop` 收口**：`end` 与 `done` 是两条独立通道，先到的一方只
 *    登记 pending 标记，两者齐了才真正收尾（见 useChatStreamingTypingFlush）。这里直接收尾
 *    会让「done 先到、尾部正文还在缓冲」的流丢掉最后一段回答。
 *  - **本层不判断该不该应用**：谁该被丢弃（用户已中止/迟到序号）由 listen + consumer 判定；
 *    这里只在 live 模式补一道 `isSessionStreaming` 兜底，避免流已收尾后被异步回调二次写入。
 *  - **事件应用必须幂等**：prompt-feature 副作用在 listen 层已提前应用过一次（到达即应用），
 *    本层的第二次是有意的无害重放（快照恢复路径只经过这里）。
 */
export class ChatStreamEventApplicator {
  constructor(private readonly context: ChatStreamEventApplicatorContext) {}

  public applyCached(sessionId: string, event: ChatStreamEvent): void {
    this.applyEvent(sessionId, event, 'cached')
  }

  public applyLive(sessionId: string, event: ChatStreamEvent): void {
    if (!this.context.isSessionStreaming(sessionId)) return

    this.applyEvent(sessionId, event, 'live')
  }

  public applyDeferredLive(sessionId: string, event: ChatStreamEvent): void {
    if (!this.context.isSessionStreaming(sessionId)) return

    this.applyEvent(sessionId, event, 'live', { flushBeforeEvent: false })
  }

  public replayLogEntry(sessionId: string, entry: ChatStreamLogEntry): void {
    if (entry.kind === 'delta') {
      this.context.getPendingStreamState(sessionId).pendingTextDelta += entry.text
      return
    }

    this.context.flushPendingTextDelta(sessionId)
    this.applyCached(sessionId, entry.event)
  }

  private applyEvent(
    sessionId: string,
    event: ChatStreamEvent,
    mode: 'live' | 'cached',
    options: { flushBeforeEvent?: boolean } = {}
  ): void {
    const flushFirst = mode === 'live' && !isFalse(options.flushBeforeEvent)

    switch (event.type) {
      case 'reasoning':
        if (flushFirst) this.context.flushPendingTextDelta(sessionId)
        this.context.updateSession(sessionId, (session) =>
          applyReasoningDeltaToSession(session, event.payload)
        )
        return
      case 'tool-call':
        if (flushFirst) this.context.flushPendingTextDelta(sessionId)
        this.context.updateSession(sessionId, (session) =>
          applyToolCallToSession(session, event.payload)
        )
        return
      case 'tool-progress':
        if (flushFirst) this.context.flushPendingTextDelta(sessionId)
        this.context.updateSession(sessionId, (session) =>
          applyToolProgressToSession(session, event.payload)
        )
        return
      case 'tool-metadata':
        if (flushFirst) this.context.flushPendingTextDelta(sessionId)
        this.context.updateSession(sessionId, (session) =>
          applyToolMetadataToSession(session, event.payload)
        )
        return
      case 'tool-result':
        if (flushFirst) this.context.flushPendingTextDelta(sessionId)
        this.context.onPromptFeaturesEnabled?.(
          readEnabledPromptFeatures(event.payload.result),
          sessionId
        )
        this.context.updateSession(sessionId, (session) =>
          applyToolResultToSession(session, event.payload)
        )
        return
      case 'worker-thread':
        if (flushFirst) this.context.flushPendingTextDelta(sessionId)
        this.context.updateSession(sessionId, (session) =>
          applyWorkerThreadEventToSession(session, event.payload)
        )
        return
      case 'notice':
        if (flushFirst) this.context.flushPendingTextDelta(sessionId)
        this.context.updateSession(sessionId, (session) => applyNoticeToSession(session, event))
        return
      case 'debug':
        if (flushFirst) this.context.flushPendingTextDelta(sessionId)
        this.applyDebug(sessionId, event)
        return
      case 'state':
        this.applyStreamState(sessionId, event.payload, flushFirst)
        return
      case 'end':
        this.context.flushPendingTextDelta(sessionId)
        this.context.getPendingStreamState(sessionId).pendingStreamEnd = true
        this.context.finalizePendingStop(sessionId)
        return
      case 'error':
        this.applyError(sessionId, event.payload, flushFirst)
        return
    }
  }

  private applyDebug(sessionId: string, event: Extract<ChatStreamEvent, { type: 'debug' }>): void {
    const clientRequest =
      event.payload.kind === 'turn-context' && event.payload.turn === 1
        ? this.context.getPendingClientRequest(sessionId)
        : null

    if (event.payload.kind === 'turn-context' && event.payload.turn === 1) {
      this.context.setPendingClientRequest(sessionId, null)
      // 协议解析开关以**本轮实际下发的提示词段**为准（而非 stream-start 的一次性入参）：
      // ReAct 续流会重建 pending，入参那份早已丢失。
      setPendingHtmlArtifactProtocolEnabled(
        this.context.getPendingStreamState(sessionId),
        hasHtmlArtifactProtocolPrompt(event.payload)
      )
    }

    this.context.updateSession(sessionId, (session) =>
      applyDebugPayloadToSession(session, event.payload, clientRequest)
    )
  }

  private applyStreamState(
    sessionId: string,
    payload: StreamStatePayload,
    flushFirst: boolean
  ): void {
    if (flushFirst && !this.context.isSessionStreaming(sessionId)) return

    if (chatStreamProtocol.isDonePayload(payload)) {
      const pending = this.context.getPendingStreamState(sessionId)
      pending.pendingDonePayload = payload
      if (pending.pendingStreamEnd) {
        this.context.finalizePendingStop(sessionId)
      }
      return
    }

    if (payload.kind === 'retrying-turn') {
      this.context.flushPendingTextDelta(sessionId)
      this.context.updateSession(
        sessionId,
        (session) => applyStreamStateToSession(session, payload).session
      )
      this.context.clearPendingStreamState(sessionId)
      return
    }

    if (flushFirst) {
      this.context.flushPendingTextDelta(sessionId)
    }

    // 终态 payload（aborted / error / awaiting-*）不经 finalizePendingStop：先封制品协议再写终态,
    // 否则 clearPendingStreamState 丢掉协议状态后，制品块永远停在「正在生成」。
    if (isTerminalStreamStatePayload(payload)) {
      this.context.sealHtmlArtifactProtocol(sessionId)
    }

    let shouldStop = false
    this.context.updateSession(sessionId, (session) => {
      const result = applyStreamStateToSession(session, payload)
      shouldStop = !!result.shouldStopStreaming
      return result.session
    })

    if (shouldStop) {
      this.context.markSessionStreaming(sessionId, false)
      this.context.clearPendingStreamState(sessionId)
    }
  }

  private applyError(
    sessionId: string,
    payload: Extract<ChatStreamEvent, { type: 'error' }>['payload'],
    flushFirst: boolean
  ): void {
    const appError = AppError.from(payload, 'IPC')
    if (flushFirst) {
      this.context.flushPendingTextDelta(sessionId)
    }

    // 断流报错同样是一条终止路径：截断的半成品定格为最终制品，与中止/正常收流同轨。
    this.context.sealHtmlArtifactProtocol(sessionId)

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
