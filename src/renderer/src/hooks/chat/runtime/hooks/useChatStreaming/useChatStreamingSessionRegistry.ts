import type { SerializedMessage } from '@shared/types'
import { useMemoizedFn } from '@hooks/ahooks'
import { isAwaitingInteractionRunStatus } from '@hooks/chat/runtime/models/chatRuntimeLifecycle'
import {
  createPendingStreamSessionState,
  STREAM_TEXT_TAIL_SEED_LENGTH,
} from '@hooks/chat/runtime/models/chatStreamingPendingState'
import type { PendingStreamSessionState } from '@hooks/chat/runtime/models/chatStreamingStore'
import { chatStreamingStore } from '@hooks/chat/runtime/models/chatStreamingStore'
import type { ChatSession, ChatState } from '@hooks/chat/runtime/models/chatTypes'

import type { ChatStreamingSessionRegistry } from './types'

interface UseChatStreamingSessionRegistryOptions {
  stateRef: { current: ChatState }
  updateSession: (sessionId: string, updater: (session: ChatSession) => ChatSession) => void
}

export function useChatStreamingSessionRegistry({
  stateRef,
  updateSession,
}: UseChatStreamingSessionRegistryOptions): ChatStreamingSessionRegistry {
  const s = chatStreamingStore

  const getActiveSessionId = useMemoizedFn((): string => stateRef.current.activeSessionId)

  const getSessionTextTail = useMemoizedFn((sessionId: string): string => {
    const session = stateRef.current.sessions.find((entry) => entry.id === sessionId)
    const lastAssistantMessage = session?.messages
      .slice()
      .reverse()
      .find((message) => message.role === 'assistant')
    const text = lastAssistantMessage?.blocks
      .map((block) => (block.type === 'text' ? block.text : null))
      .filter((t): t is string => typeof t === 'string')
      .join('\n\n')

    if (!text) {
      return ''
    }

    return text.slice(Math.max(0, text.length - STREAM_TEXT_TAIL_SEED_LENGTH))
  })

  const getPendingStreamState = useMemoizedFn((sessionId: string): PendingStreamSessionState => {
    const existing = s.streamSessions.get(sessionId)
    if (existing) {
      existing.pendingMarkdownBlock ??= null
      existing.emittedTextTail ??= getSessionTextTail(sessionId)
      return existing
    }

    const next = createPendingStreamSessionState(getSessionTextTail(sessionId))
    s.streamSessions.set(sessionId, next)
    return next
  })

  const isSessionStreaming = useMemoizedFn(
    (sessionId: string): boolean =>
      s.activeStreamingSessionIds.has(sessionId) ||
      stateRef.current.sessions.some((session) => session.id === sessionId && session.isStreaming)
  )

  const isSessionAwaitingInteraction = useMemoizedFn((sessionId: string): boolean =>
    stateRef.current.sessions.some(
      (session) =>
        session.id === sessionId && isAwaitingInteractionRunStatus(session.runtime.status)
    )
  )

  const markSessionStreaming = useMemoizedFn((sessionId: string, streaming: boolean): void => {
    if (streaming) {
      s.locallyInterruptedSessionIds.delete(sessionId)
      s.activeStreamingSessionIds.add(sessionId)
    } else {
      s.activeStreamingSessionIds.delete(sessionId)
    }
    s.streaming = s.activeStreamingSessionIds.size > 0
  })

  const markSessionRecoveredStreaming = useMemoizedFn((sessionId: string): void => {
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
  })

  const acceptStreamSequence = useMemoizedFn((sessionId: string, sequence?: number): boolean => {
    if (typeof sequence !== 'number' || !Number.isFinite(sequence)) {
      return true
    }

    const latestSequence = s.lastStreamSequences.get(sessionId) ?? 0
    if (sequence <= latestSequence) {
      return false
    }

    s.lastStreamSequences.set(sessionId, sequence)
    return true
  })

  const cancelPendingTextFlush = useMemoizedFn((sessionId: string): void => {
    const pending = s.streamSessions.get(sessionId)
    if (!pending || pending.textFlushFrame == null) {
      return
    }

    pending.textFlushFrame.cancel()
    pending.textFlushFrame = null
  })

  const clearPendingStreamState = useMemoizedFn((sessionId: string): void => {
    cancelPendingTextFlush(sessionId)
    s.streamSessions.delete(sessionId)
  })

  const getPendingClientRequest = useMemoizedFn(
    (sessionId: string): Nullable<SerializedMessage[]> =>
      (<T,>(value: T) => (isPresent(value) ? value : null))(s.pendingClientRequests.get(sessionId))
  )

  const setPendingClientRequest = useMemoizedFn(
    (sessionId: string, request: Nullable<SerializedMessage[]>): void => {
      if (request) {
        s.pendingClientRequests.set(sessionId, request)
      } else {
        s.pendingClientRequests.delete(sessionId)
      }
    }
  )

  const streamingRef: { current: boolean } = {
    get current() {
      return isSessionStreaming(getActiveSessionId())
    },
    set current(value: boolean) {
      markSessionStreaming(getActiveSessionId(), value)
    },
  }

  const pendingClientRequestRef: { current: Nullable<SerializedMessage[]> } = {
    get current() {
      return getPendingClientRequest(getActiveSessionId())
    },
    set current(value: Nullable<SerializedMessage[]>) {
      setPendingClientRequest(getActiveSessionId(), value)
    },
  }

  return {
    getActiveSessionId,
    getSessionTextTail,
    getPendingStreamState,
    isSessionStreaming,
    isSessionAwaitingInteraction,
    markSessionStreaming,
    markSessionRecoveredStreaming,
    acceptStreamSequence,
    cancelPendingTextFlush,
    clearPendingStreamState,
    getPendingClientRequest,
    setPendingClientRequest,
    streamingRef,
    pendingClientRequestRef,
  }
}
