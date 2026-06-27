import { type ChatStreamLogEntry, chatStreamProtocol } from '@velaros/core/chat-stream'
import { AppError } from '@velaros/core/error'
import type {
  AppLocale,
  ChatPromptFeatureId,
  ChatStreamEvent,
  SerializedMessage,
  StreamStatePayload,
  StreamTurnContextPayload,
  WorkspaceSwitchSuggestion,
} from '@velaros/core/types'

import { WorkspaceSwitchApprovedEventName } from '@hooks/chat/messages/useWorkspaceSwitchSuggestionViewModel'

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
  shouldSyncRuntimeModelToSession,
} from '../models/chatStreamingEventModel'
import { setPendingHtmlArtifactProtocolEnabled } from '../models/chatStreamingPendingState'
import type { PendingStreamSessionState } from '../models/chatStreamingStore'
import type { ChatSession } from '../models/chatTypes'

export interface ChatStreamEventApplicatorContext {
  clearPendingStreamState: (sessionId: string) => void
  finalizePendingStop: (sessionId: string) => void
  flushPendingTextDelta: (sessionId: string, immediate?: boolean) => void
  getPendingClientRequest: (sessionId: string) => Nullable<SerializedMessage[]>
  getPendingStreamState: (sessionId: string) => PendingStreamSessionState
  isSessionStreaming: (sessionId: string) => boolean
  locale: AppLocale
  markSessionStreaming: (sessionId: string, streaming: boolean) => void
  onPromptFeaturesEnabled?: (features: ChatPromptFeatureId[], sessionId: string) => void
  onRuntimeModelFallback?: (
    runtimeModel: StreamTurnContextPayload['roleRuntimeModel'],
    sessionId: string
  ) => void
  setPendingClientRequest: (sessionId: string, request: null) => void
  updateSession: (sessionId: string, updater: (session: ChatSession) => ChatSession) => void
}

/** renderer 侧 stream 事件应用器：live / cached / log replay 共用核心 switch。 */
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

    this.context.flushPendingTextDelta(sessionId, true)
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
        if (flushFirst) this.context.flushPendingTextDelta(sessionId, true)
        this.context.updateSession(sessionId, (session) =>
          applyReasoningDeltaToSession(session, event.payload)
        )
        return
      case 'tool-call':
        if (flushFirst) this.context.flushPendingTextDelta(sessionId, true)
        this.context.updateSession(sessionId, (session) =>
          applyToolCallToSession(session, event.payload)
        )
        return
      case 'tool-progress':
        if (flushFirst) this.context.flushPendingTextDelta(sessionId, true)
        this.context.updateSession(sessionId, (session) =>
          applyToolProgressToSession(session, event.payload)
        )
        return
      case 'tool-metadata':
        if (flushFirst) this.context.flushPendingTextDelta(sessionId, true)
        this.context.updateSession(sessionId, (session) =>
          applyToolMetadataToSession(session, event.payload)
        )
        return
      case 'tool-result':
        if (flushFirst) this.context.flushPendingTextDelta(sessionId, true)
        this.context.onPromptFeaturesEnabled?.(
          readEnabledPromptFeatures(event.payload.result),
          sessionId
        )
        this.context.updateSession(sessionId, (session) =>
          applyToolResultToSession(session, event.payload)
        )
        return
      case 'worker-thread':
        if (flushFirst) this.context.flushPendingTextDelta(sessionId, true)
        this.context.updateSession(sessionId, (session) =>
          applyWorkerThreadEventToSession(session, event.payload)
        )
        return
      case 'notice':
        if (flushFirst) this.context.flushPendingTextDelta(sessionId, true)
        this.context.updateSession(sessionId, (session) => applyNoticeToSession(session, event))
        // 阻断式委托：已批准的切换 notice 在 LIVE 到达这一刻一次性触发切换+接力（用户已在确认卡上
        // 点过批准）。放在 LIVE 事件边界而非持久化卡片上——重载历史/重新挂载都不会再走这里，
        // 从根上杜绝「切回系统又被弹回项目」的死循环。
        if (event.kind === 'workspace-switch') {
          const suggestion = event.payload as WorkspaceSwitchSuggestion
          if (suggestion?.approved && isNonBlankString(suggestion.path)) {
            window.dispatchEvent(
              new CustomEvent(WorkspaceSwitchApprovedEventName, {
                detail: { sessionId, targetPath: suggestion.path, task: suggestion.task },
              })
            )
          }
        }
        return
      case 'debug':
        if (flushFirst) this.context.flushPendingTextDelta(sessionId, true)
        this.applyDebug(sessionId, event)
        return
      case 'state':
        this.applyStreamState(sessionId, event.payload, flushFirst)
        return
      case 'end':
        this.context.flushPendingTextDelta(sessionId, true)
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
      setPendingHtmlArtifactProtocolEnabled(
        this.context.getPendingStreamState(sessionId),
        hasHtmlArtifactProtocolPrompt(event.payload)
      )
      if (shouldSyncRuntimeModelToSession(event.payload.roleRuntimeModel)) {
        this.context.onRuntimeModelFallback?.(event.payload.roleRuntimeModel, sessionId)
      }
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
      this.context.flushPendingTextDelta(sessionId, true)
      this.context.updateSession(
        sessionId,
        (session) => applyStreamStateToSession(session, payload).session
      )
      this.context.clearPendingStreamState(sessionId)
      return
    }

    if (flushFirst) {
      this.context.flushPendingTextDelta(sessionId, true)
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
      this.context.flushPendingTextDelta(sessionId, true)
    }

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
