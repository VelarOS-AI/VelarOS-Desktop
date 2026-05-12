import { useCallback, useEffect } from 'react'
import type {
  AppLocale,
  ChatPromptFeatureId,
  ChatStreamDeltaEnvelope,
  ChatStreamEvent,
  ChatStreamEventEnvelope,
  ChatStreamSnapshot,
  SerializedMessage,
  StreamTurnContextPayload,
} from '@shared/types'
import type { ChatMessageRunMarker } from '@/hooks/chat/runtime/models/chatTypes'
import { useStreamListener } from '@/hooks/chat/runtime/hooks/useStreamListener'
import { useChatStreamSnapshotRecovery } from '@/hooks/chat/runtime/hooks/useChatStreamSnapshotRecovery'
import type { ChatSession, ChatState } from '@/hooks/chat/runtime/models/chatTypes'
import {
  appendTraceEvent,
  createTraceEvent,
} from '../../state/session/chatSessionState'
import {
  applyDeltaToSession,
  applyStreamEndToSession,
  applyStreamStateToSession,
} from '../../state/stream/chatStreamState'
import { getRunMarkerTurnMeta } from '../../state/stream/chatStreamRuntime.shared'
import {
  chatStreamingStore,
  type PendingSessionEvent,
  type PendingStreamSessionState,
} from '@/hooks/chat/runtime/models/chatStreamingStore'
import { isTerminalStreamEvent } from '@/hooks/chat/runtime/models/chatStreamingEventModel'
import {
  applyCachedChatStreamEvent,
  applyLiveChatStreamEvent,
} from '@/hooks/chat/runtime/effects/chatStreamingEventEffects'
import {
  createPendingStreamSessionState,
  STREAM_TEXT_TAIL_SEED_LENGTH,
  STREAM_TYPING_INTERVAL_MS,
} from '@/hooks/chat/runtime/models/chatStreamingPendingState'
import { abortChatStream } from '@/hooks/chat/runtime/ipc/chatStreamingIpcEffects'
import {
  appendStreamingMarkdownTextTail,
  takeNextStreamingMarkdownFlush,
} from '@/utils/markdown/streamingMarkdownFlush.utils'
import { isAwaitingInteractionRunStatus } from '@/hooks/chat/runtime/models/chatRuntimeLifecycle'

interface UseChatStreamingOptions {
  locale: AppLocale
  stateRef: { current: ChatState }
  updateSession: (sessionId: string, updater: (session: ChatSession) => ChatSession) => void
  onRuntimeModelFallback?: (
    runtimeModel: StreamTurnContextPayload['roleRuntimeModel'],
    sessionId: string
  ) => void
  onPromptFeaturesEnabled?: (features: ChatPromptFeatureId[], sessionId: string) => void
}

interface UseChatStreamingReturn {
  /**
   * ref-like 对象，读写均通过 chatStreamingStore，
   * 保持与调用方 { current: boolean } 接口兼容。
   */
  streamingRef: { current: boolean }
  pendingClientRequestRef: { current: SerializedMessage[] | null }
  prepareSessionStreamStart: (sessionId: string) => void
  interruptActiveStream: (summary: string) => void
  discardSessionStreamState: (sessionId: string) => void
  flushSessionCache: (sessionId: string) => void
  /** 直接按 sessionId 标记流式状态，绕过活跃 session 代理 */
  markSessionStreaming: (sessionId: string, streaming: boolean) => void
  /** 直接按 sessionId 检查流式状态，绕过活跃 session 代理 */
  isSessionStreaming: (sessionId: string) => boolean
  /** 直接按 sessionId 写入 pendingClientRequest，绕过活跃 session 代理 */
  setPendingClientRequest: (sessionId: string, request: SerializedMessage[] | null) => void
  /**
   * 在 beforeunload 前调用：把所有活跃 session 的 pendingTextDelta 强制
   * 同步写入 stateRef.current（直接 mutate message blocks，绕过 React 批处理），
   * 避免打字机缓冲因 beforeunload 时序丢失。
   */
  flushAllPendingText: () => void
}

export function useChatStreaming({
  locale,
  stateRef,
  updateSession,
  onRuntimeModelFallback,
  onPromptFeaturesEnabled,
}: UseChatStreamingOptions): UseChatStreamingReturn {
  const s = chatStreamingStore

  const getActiveSessionId = (): string => stateRef.current.activeSessionId

  const getSessionTextTail = (sessionId: string): string => {
    const session = stateRef.current.sessions.find((entry) => entry.id === sessionId)
    const lastAssistantMessage = session?.messages
      .slice()
      .reverse()
      .find((message) => message.role === 'assistant')
    const text = lastAssistantMessage?.blocks
      .map((block) => (block.type === 'text' ? block.text : null))
      .filter((text): text is string => typeof text === 'string')
      .join('\n\n')

    if (!text) {
      return ''
    }

    return text.slice(Math.max(0, text.length - STREAM_TEXT_TAIL_SEED_LENGTH))
  }

  const getPendingStreamState = (sessionId: string): PendingStreamSessionState => {
    const existing = s.streamSessions.get(sessionId)
    if (existing) {
      existing.pendingMarkdownBlock ??= null
      existing.emittedTextTail ??= getSessionTextTail(sessionId)
      return existing
    }

    const next = createPendingStreamSessionState(getSessionTextTail(sessionId))
    s.streamSessions.set(sessionId, next)
    return next
  }

  const isSessionStreaming = (sessionId: string): boolean =>
    s.activeStreamingSessionIds.has(sessionId) ||
    stateRef.current.sessions.some((session) => session.id === sessionId && session.isStreaming)

  const isSessionAwaitingInteraction = (sessionId: string): boolean =>
    stateRef.current.sessions.some(
      (session) =>
        session.id === sessionId && isAwaitingInteractionRunStatus(session.runtime.status)
    )

  const markSessionStreaming = (sessionId: string, streaming: boolean): void => {
    if (streaming) {
      s.locallyInterruptedSessionIds.delete(sessionId)
      s.activeStreamingSessionIds.add(sessionId)
    } else {
      s.activeStreamingSessionIds.delete(sessionId)
    }
    s.streaming = s.activeStreamingSessionIds.size > 0
  }

  const markSessionRecoveredStreaming = (sessionId: string): void => {
    markSessionStreaming(sessionId, true)
    updateSession(sessionId, (session) => {
      if (session.isStreaming && session.runtime.status !== 'idle') {
        return session
      }

      return {
        ...session,
        isStreaming: true,
        updatedAt: Date.now(),
        runtime: {
          ...session.runtime,
          status: 'running',
          teamPhase: session.runtime.teamPhase ?? 'understanding',
          lastRunStartedAt: session.runtime.lastRunStartedAt ?? Date.now(),
          lastRunFinishedAt: null,
          lastError: null,
        },
      }
    })
  }

  const acceptStreamSequence = (sessionId: string, sequence?: number): boolean => {
    if (typeof sequence !== 'number' || !Number.isFinite(sequence)) {
      return true
    }

    const latestSequence = s.lastStreamSequences.get(sessionId) ?? 0
    if (sequence <= latestSequence) {
      return false
    }

    s.lastStreamSequences.set(sessionId, sequence)
    return true
  }

  const cancelPendingTextFlush = (sessionId: string): void => {
    const pending = s.streamSessions.get(sessionId)
    if (!pending || pending.textFlushFrame === null) {
      return
    }

    window.clearTimeout(pending.textFlushFrame)
    pending.textFlushFrame = null
  }

  const clearPendingStreamState = (sessionId: string): void => {
    cancelPendingTextFlush(sessionId)
    s.streamSessions.delete(sessionId)
  }

  const getPendingClientRequest = (sessionId: string): SerializedMessage[] | null =>
    s.pendingClientRequests.get(sessionId) ?? null

  const setPendingClientRequest = (
    sessionId: string,
    request: SerializedMessage[] | null
  ): void => {
    if (request) {
      s.pendingClientRequests.set(sessionId, request)
    } else {
      s.pendingClientRequests.delete(sessionId)
    }
  }

  const streamingRef: { current: boolean } = {
    get current() {
      return isSessionStreaming(getActiveSessionId())
    },
    set current(value) {
      markSessionStreaming(getActiveSessionId(), value)
    },
  }

  const pendingClientRequestRef: { current: SerializedMessage[] | null } = {
    get current() {
      return getPendingClientRequest(getActiveSessionId())
    },
    set current(value) {
      setPendingClientRequest(getActiveSessionId(), value)
    },
  }

  const applyTextDeltaToSession = useCallback(
    (sessionId: string, pending: PendingStreamSessionState, text: string): void => {
      if (!text) {
        return
      }

      pending.emittedTextTail = appendStreamingMarkdownTextTail(pending.emittedTextTail, text)
      updateSession(sessionId, (session) => applyDeltaToSession(session, text))
    },
    [updateSession]
  )

  const finalizePendingStop = useCallback(
    (sessionId: string): void => {
      const pending = s.streamSessions.get(sessionId)
      if (!pending) {
        return
      }

      if (
        pending.pendingMarkdownBlock &&
        (pending.pendingDonePayload || pending.pendingStreamEnd)
      ) {
        applyTextDeltaToSession(sessionId, pending, pending.pendingMarkdownBlock.text)
        pending.pendingMarkdownBlock = null
      }

      if (pending.pendingTextDelta || pending.pendingMarkdownBlock) {
        return
      }

      const donePayload = pending.pendingDonePayload
      if (donePayload) {
        pending.pendingDonePayload = null

        let shouldStopStreaming = false
        updateSession(sessionId, (session) => {
          const result = applyStreamStateToSession(session, donePayload)
          shouldStopStreaming = !!result.shouldStopStreaming
          return result.session
        })

        if (shouldStopStreaming) {
          markSessionStreaming(sessionId, false)
          clearPendingStreamState(sessionId)
        }
        return
      }

      if (pending.pendingStreamEnd) {
        pending.pendingStreamEnd = false
        updateSession(sessionId, (session) => applyStreamEndToSession(session))
        markSessionStreaming(sessionId, false)
        clearPendingStreamState(sessionId)
      }
    },
    [applyTextDeltaToSession, updateSession] // eslint-disable-line react-hooks/exhaustive-deps
  )

  const flushPendingTextDelta = useCallback(
    (sessionId: string, immediate = false): void => {
      const pending = getPendingStreamState(sessionId)

      if (pending.textFlushFrame !== null) {
        window.clearTimeout(pending.textFlushFrame)
        pending.textFlushFrame = null
      }

      if (!pending.pendingTextDelta && !pending.pendingMarkdownBlock) {
        return
      }

      if (immediate) {
        const result = takeNextStreamingMarkdownFlush({
          pendingText: pending.pendingTextDelta,
          blockBuffer: pending.pendingMarkdownBlock,
          emittedTextTail: pending.emittedTextTail,
          forceRelease: true,
        })

        pending.pendingTextDelta = result.pendingText
        pending.pendingMarkdownBlock = result.blockBuffer
        if (result.emitText) {
          applyTextDeltaToSession(sessionId, pending, result.emitText)
        }
        return
      }

      const doFlush = (): void => {
        if (!pending.pendingTextDelta && !pending.pendingMarkdownBlock) {
          pending.textFlushFrame = null
          finalizePendingStop(sessionId)
          return
        }

        const result = takeNextStreamingMarkdownFlush({
          pendingText: pending.pendingTextDelta,
          blockBuffer: pending.pendingMarkdownBlock,
          emittedTextTail: pending.emittedTextTail,
        })

        pending.pendingTextDelta = result.pendingText
        pending.pendingMarkdownBlock = result.blockBuffer

        if (result.emitText) {
          applyTextDeltaToSession(sessionId, pending, result.emitText)
        }

        if (pending.pendingTextDelta) {
          const backlogChars =
            (pending.pendingMarkdownBlock?.text?.length ?? 0) + pending.pendingTextDelta.length
          // 积压仍大时用更短间隔快速追上，避免长回复 UI 长时间落后模型。
          const nextDelay =
            backlogChars > 8000 ? 0 : backlogChars > 2500 ? 4 : STREAM_TYPING_INTERVAL_MS
          pending.textFlushFrame = window.setTimeout(doFlush, nextDelay)
        } else {
          pending.textFlushFrame = null
          finalizePendingStop(sessionId)
        }
      }

      pending.textFlushFrame = window.setTimeout(doFlush, STREAM_TYPING_INTERVAL_MS)
    },
    [applyTextDeltaToSession, finalizePendingStop] // eslint-disable-line react-hooks/exhaustive-deps
  )

  const schedulePendingTextFlush = useCallback(
    (sessionId: string): void => {
      const pending = getPendingStreamState(sessionId)
      if (pending.textFlushFrame !== null) {
        return
      }

      pending.textFlushFrame = window.setTimeout(() => {
        pending.textFlushFrame = null
        flushPendingTextDelta(sessionId)
      }, STREAM_TYPING_INTERVAL_MS)
    },
    [flushPendingTextDelta] // eslint-disable-line react-hooks/exhaustive-deps
  )

  useEffect(() => {
    for (const [sessionId, pending] of s.streamSessions) {
      if (
        pending.pendingTextDelta &&
        pending.textFlushFrame === null &&
        isSessionStreaming(sessionId)
      ) {
        schedulePendingTextFlush(sessionId)
      } else if (
        !pending.pendingTextDelta &&
        (pending.pendingDonePayload || pending.pendingStreamEnd)
      ) {
        finalizePendingStop(sessionId)
      }
    }

    return () => {
      for (const pending of s.streamSessions.values()) {
        if (pending.textFlushFrame !== null) {
          window.clearTimeout(pending.textFlushFrame)
          pending.textFlushFrame = null
        }
      }
    }
  }, [finalizePendingStop, schedulePendingTextFlush]) // eslint-disable-line react-hooks/exhaustive-deps

  const interruptActiveStream = useCallback(
    (summary: string): void => {
      const activeSessionId = getActiveSessionId()
      if (!isSessionStreaming(activeSessionId)) {
        return
      }

      flushPendingTextDelta(activeSessionId, true)
      clearPendingStreamState(activeSessionId)
      setPendingClientRequest(activeSessionId, null)

      updateSession(activeSessionId, (session) => {
        const turnMeta = getRunMarkerTurnMeta(session, 'aborted')
        const lastAssistantMessage = [...session.messages]
          .reverse()
          .find((msg) => msg.role === 'assistant')
        const nextMarkers: ChatMessageRunMarker[] = lastAssistantMessage
          ? [
              ...session.messageRunMarkers.filter((m) => m.messageId !== lastAssistantMessage.id),
              {
                messageId: lastAssistantMessage.id,
                status: 'aborted' as const,
                detail: summary,
                turnCount: turnMeta.turnCount,
                turnKind: turnMeta.turnKind,
                timestamp: Date.now(),
              } satisfies ChatMessageRunMarker,
            ]
          : session.messageRunMarkers

        return {
          ...session,
          isStreaming: false,
          updatedAt: Date.now(),
          messageRunMarkers: nextMarkers,
          runtime: {
            ...session.runtime,
            status: 'aborted',
            teamPhase: null,
            activeTurn: null,
            isContextCompacting: false,
            lastError: summary,
            lastRunFinishedAt: Date.now(),
            awaitingConfirmationExecutionId: null,
            awaitingConfirmationMessage: null,
            awaitingInputExecutionId: null,
            awaitingInputQuestion: null,
          },
          trace: appendTraceEvent(session.trace, createTraceEvent('aborted', { summary })),
        }
      })

      s.locallyInterruptedSessionIds.add(activeSessionId)
      markSessionStreaming(activeSessionId, false)
      abortChatStream(activeSessionId)
    },
    [flushPendingTextDelta, stateRef, updateSession] // eslint-disable-line react-hooks/exhaustive-deps
  )

  const discardSessionStreamState = useCallback(
    (sessionId: string): void => {
      clearPendingStreamState(sessionId)
      setPendingClientRequest(sessionId, null)
      s.sessionEventCache.delete(sessionId)
      s.locallyInterruptedSessionIds.delete(sessionId)
      markSessionStreaming(sessionId, false)
    },
    [] // eslint-disable-line react-hooks/exhaustive-deps
  )

  const prepareSessionStreamStart = useCallback(
    (sessionId: string): void => {
      clearPendingStreamState(sessionId)
      s.sessionEventCache.delete(sessionId)
      s.lastStreamSequences.delete(sessionId)
      s.locallyInterruptedSessionIds.delete(sessionId)
    },
    [] // eslint-disable-line react-hooks/exhaustive-deps
  )

  const applyCachedEvent = useCallback(
    (sessionId: string, event: ChatStreamEvent): void => {
      applyCachedChatStreamEvent(sessionId, event, {
        clearPendingStreamState,
        finalizePendingStop,
        flushPendingTextDelta,
        getPendingClientRequest,
        getPendingStreamState,
        isSessionStreaming,
        locale,
        markSessionStreaming,
        onPromptFeaturesEnabled,
        onRuntimeModelFallback,
        setPendingClientRequest,
        updateSession,
      })
    },
    [
      finalizePendingStop,
      flushPendingTextDelta,
      locale,
      onPromptFeaturesEnabled,
      onRuntimeModelFallback,
      updateSession,
    ] // eslint-disable-line react-hooks/exhaustive-deps
  )

  const flushSessionCache = useCallback(
    (sessionId: string): void => {
      const cached = s.sessionEventCache.get(sessionId)
      if (!cached || cached.length === 0) {
        return
      }

      s.sessionEventCache.delete(sessionId)

      for (const item of cached) {
        if (item.kind === 'delta') {
          getPendingStreamState(sessionId).pendingTextDelta += item.text
          continue
        }

        flushPendingTextDelta(sessionId, true)
        applyCachedEvent(sessionId, item.event)
      }

      flushPendingTextDelta(sessionId, true)
      finalizePendingStop(sessionId)
    },
    [applyCachedEvent, finalizePendingStop, flushPendingTextDelta] // eslint-disable-line react-hooks/exhaustive-deps
  )

  const applyStreamSnapshot = useCallback(
    (snapshot: ChatStreamSnapshot): void => {
      const sessionId = snapshot.sourceSessionId
      const isLocallyInterrupted = s.locallyInterruptedSessionIds.has(sessionId)

      if (isLocallyInterrupted) {
        for (const item of snapshot.items) {
          acceptStreamSequence(sessionId, item.sequence)
          if (item.kind === 'event' && isTerminalStreamEvent(item.event)) {
            s.locallyInterruptedSessionIds.delete(sessionId)
          }
        }
        return
      }

      if (snapshot.isStreaming) {
        markSessionRecoveredStreaming(sessionId)
      }

      for (const item of snapshot.items) {
        if (!acceptStreamSequence(sessionId, item.sequence)) {
          continue
        }

        if (item.kind === 'delta') {
          getPendingStreamState(sessionId).pendingTextDelta += item.text
          continue
        }

        flushPendingTextDelta(sessionId, true)
        applyCachedEvent(sessionId, item.event)
      }

      flushPendingTextDelta(sessionId, true)
      finalizePendingStop(sessionId)
    },
    [applyCachedEvent, finalizePendingStop, flushPendingTextDelta] // eslint-disable-line react-hooks/exhaustive-deps
  )

  useChatStreamSnapshotRecovery({
    stateRef,
    applyStreamSnapshot,
  })

  const handleStreamEvent = useCallback(
    (sessionId: string, event: ChatStreamEvent): void => {
      applyLiveChatStreamEvent(sessionId, event, {
        clearPendingStreamState,
        finalizePendingStop,
        flushPendingTextDelta,
        getPendingClientRequest,
        getPendingStreamState,
        isSessionStreaming,
        locale,
        markSessionStreaming,
        onPromptFeaturesEnabled,
        onRuntimeModelFallback,
        setPendingClientRequest,
        updateSession,
      })
    },
    [
      finalizePendingStop,
      flushPendingTextDelta,
      locale,
      onPromptFeaturesEnabled,
      onRuntimeModelFallback,
      updateSession,
    ] // eslint-disable-line react-hooks/exhaustive-deps
  )

  useStreamListener({
    onDelta: ({ sourceSessionId, text, sequence }: ChatStreamDeltaEnvelope) => {
      const activeSessionId = getActiveSessionId()
      if (sourceSessionId !== activeSessionId) {
        if (!acceptStreamSequence(sourceSessionId, sequence)) {
          return
        }

        const cache = s.sessionEventCache
        if (!cache.has(sourceSessionId)) cache.set(sourceSessionId, [])
        cache.get(sourceSessionId)!.push({ kind: 'delta', text } satisfies PendingSessionEvent)
        return
      }

      if (
        s.locallyInterruptedSessionIds.has(sourceSessionId) &&
        !isSessionStreaming(sourceSessionId)
      ) {
        acceptStreamSequence(sourceSessionId, sequence)
        return
      }

      if (!isSessionStreaming(sourceSessionId)) {
        if (isSessionAwaitingInteraction(sourceSessionId)) {
          if (!acceptStreamSequence(sourceSessionId, sequence)) {
            return
          }

          getPendingStreamState(sourceSessionId).pendingTextDelta += text
          flushPendingTextDelta(sourceSessionId, true)
          return
        }

        markSessionRecoveredStreaming(sourceSessionId)
      }

      if (!acceptStreamSequence(sourceSessionId, sequence)) {
        return
      }

      getPendingStreamState(sourceSessionId).pendingTextDelta += text
      schedulePendingTextFlush(sourceSessionId)
    },
    onEvent: ({ sourceSessionId, event, sequence }: ChatStreamEventEnvelope) => {
      const activeSessionId = getActiveSessionId()
      if (sourceSessionId !== activeSessionId) {
        if (!acceptStreamSequence(sourceSessionId, sequence)) {
          return
        }

        const cache = s.sessionEventCache
        if (!cache.has(sourceSessionId)) cache.set(sourceSessionId, [])
        cache.get(sourceSessionId)!.push({ kind: 'event', event } satisfies PendingSessionEvent)
        return
      }

      if (
        s.locallyInterruptedSessionIds.has(sourceSessionId) &&
        !isSessionStreaming(sourceSessionId)
      ) {
        if (acceptStreamSequence(sourceSessionId, sequence) && isTerminalStreamEvent(event)) {
          s.locallyInterruptedSessionIds.delete(sourceSessionId)
        }
        return
      }

      if (!isSessionStreaming(sourceSessionId)) {
        if (isSessionAwaitingInteraction(sourceSessionId)) {
          if (!acceptStreamSequence(sourceSessionId, sequence)) {
            return
          }

          applyCachedEvent(sourceSessionId, event)
          return
        }

        markSessionRecoveredStreaming(sourceSessionId)
      }

      if (!acceptStreamSequence(sourceSessionId, sequence)) {
        return
      }

      handleStreamEvent(sourceSessionId, event)
    },
  })

  /**
   * beforeunload 专用：把所有活跃 session 的 pendingTextDelta 直接
   * 追加到 stateRef.current（in-place mutate），让后续 saveSessionToDiskSync /
   * persistWarmupState 能读到完整文本。
   * 注意：仅限同步 beforeunload 路径，不走 React setState，
   * 因此不会触发重新渲染，也不会影响正在运行的打字机动画。
   */
  const flushAllPendingText = (): void => {
    for (const [sessionId, pending] of s.streamSessions) {
      const remainingText =
        (pending.pendingTextDelta ?? '') +
        (pending.pendingMarkdownBlock?.text ?? '')
      if (!remainingText) {
        continue
      }

      // 在 stateRef.current（mutable ref）里找到对应 session，
      // 将剩余文本追加到最后一条 assistant 消息的最后一个 text block。
      const sessions = stateRef.current.sessions
      const sessionIndex = sessions.findIndex((entry) => entry.id === sessionId)
      if (sessionIndex < 0) {
        continue
      }

      const session = sessions[sessionIndex]
      const messages = session.messages
      const lastMsgIndex = messages.length - 1
      if (lastMsgIndex < 0 || messages[lastMsgIndex].role !== 'assistant') {
        continue
      }

      const lastMsg = messages[lastMsgIndex]
      const blocks = lastMsg.blocks
      const lastBlockIndex = blocks.length - 1
      // 只追加到最后一个 text block；若没有则忽略（不影响 tool-call 等）
      if (lastBlockIndex < 0 || blocks[lastBlockIndex].type !== 'text') {
        continue
      }

      // in-place mutate stateRef.current（仅在 beforeunload 同步路径中使用）
      ;(blocks[lastBlockIndex] as { type: 'text'; text: string }).text += remainingText

      // 清空缓冲，防止后续 flush 定时器重复追加
      pending.pendingTextDelta = ''
      pending.pendingMarkdownBlock = null
    }
  }

  return {
    streamingRef,
    pendingClientRequestRef,
    prepareSessionStreamStart,
    interruptActiveStream,
    discardSessionStreamState,
    flushSessionCache,
    markSessionStreaming,
    isSessionStreaming,
    setPendingClientRequest,
    flushAllPendingText,
  }
}
