import type { SerializedMessage } from '@velaros/core/types'

import { useMemoizedFn } from '@hooks/ahooks'
import { isAwaitingInteractionRunStatus } from '@hooks/chat/runtime/models/chatRuntimeLifecycle'
import {
  createPendingStreamSessionState,
  setPendingHtmlArtifactProtocolEnabled,
  STREAM_TEXT_TAIL_SEED_LENGTH,
} from '@hooks/chat/runtime/models/chatStreamingPendingState'
import type { PendingStreamSessionState } from '@hooks/chat/runtime/models/chatStreamingStore'
import {
  chatStreamingStore,
  getChatStreamConsumer,
  getChatStreamScopeId,
  isChatStreamActive,
  readChatStreamSourceSessionIdFromScope,
  readChatStreamWorkspaceContextIdFromScope,
} from '@hooks/chat/runtime/models/chatStreamingStore'
import type { ChatSession, ChatState } from '@hooks/chat/runtime/models/chatTypes'
import {
  getActiveSession,
  updateSessionWorkspaceContext,
} from '@hooks/chat/state/session/chatSessionState'
import { createHtmlArtifactProtocolStreamState } from '@hooks/chat/state/stream/chatHtmlArtifactProtocolState'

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

  // 活跃成员会话 id（= folder.activeMemberSessionId），而非 folder id。
  // stream scope 全程按成员会话 id 编址（见发送路径），这里必须返回同一个 id，
  // 否则中断/收尾会算出错配的 scope 而找不到在跑的流，留下卡在「准备中」的孤儿状态。
  const getActiveSessionId = useMemoizedFn((): string => getActiveSession(stateRef.current).id)

  const getActiveStreamScopeId = useMemoizedFn((): string => {
    const activeSessionId = getActiveSessionId()
    const activeSession = stateRef.current.sessions.find((entry) => entry.id === activeSessionId)
    return getChatStreamScopeId(activeSessionId, activeSession?.id)
  })

  // contextId 编码在 scope key 内，直接解析即可——无需并行 Map，杜绝映射缺失/竞态导致的丢更新。
  const getSessionStreamWorkspaceContextId = useMemoizedFn(
    (streamScopeId: string): Nullable<string> =>
      readChatStreamWorkspaceContextIdFromScope(streamScopeId)
  )

  const getSessionTextTail = useMemoizedFn((streamScopeId: string): string => {
    const streamWorkspaceContextId = getSessionStreamWorkspaceContextId(streamScopeId)
    if (!streamWorkspaceContextId) return ''

    // 成员即工作区会话：直接按 streamWorkspaceContextId 找成员会话。
    const messages =
      stateRef.current.sessions.find((entry) => entry.id === streamWorkspaceContextId)?.messages ??
      []
    const lastAssistantMessage = (messages ?? [])
      .slice()
      .reverse()
      .find((message) => message.role === 'assistant')
    const text = lastAssistantMessage?.blocks
      .map((block) => (block.type === 'text' ? block.text : null))
      .filter((t): t is string => isString(t))
      .join('\n\n')

    if (!text) return ''

    return text.slice(Math.max(0, text.length - STREAM_TEXT_TAIL_SEED_LENGTH))
  })

  const getPendingStreamState = useMemoizedFn((streamScopeId: string): PendingStreamSessionState => {
    const existing = s.streamSessions.get(streamScopeId)
    if (existing) {
      existing.pendingMarkdownBlock ??= null
      existing.emittedTextTail ??= getSessionTextTail(streamScopeId)
      existing.htmlArtifactProtocolState ??= createHtmlArtifactProtocolStreamState()
      existing.htmlArtifactProtocolEnabled ??= !!existing.htmlArtifactProtocolState.enabled
      setPendingHtmlArtifactProtocolEnabled(existing, existing.htmlArtifactProtocolEnabled)
      return existing
    }

    const next = createPendingStreamSessionState(getSessionTextTail(streamScopeId))
    s.streamSessions.set(streamScopeId, next)
    return next
  })

  const isSessionStreaming = useMemoizedFn(
    (streamScopeId: string): boolean => isChatStreamActive(streamScopeId)
  )

  const isSessionAwaitingInteraction = useMemoizedFn((streamScopeId: string): boolean => {
    const streamWorkspaceContextId = getSessionStreamWorkspaceContextId(streamScopeId)
    if (!streamWorkspaceContextId) return false

    const targetSession = stateRef.current.sessions.find(
      (entry) => entry.id === streamWorkspaceContextId
    )
    return !!targetSession && isAwaitingInteractionRunStatus(targetSession.runtime.status)
  })

  const markSessionStreaming = useMemoizedFn((streamScopeId: string, streaming: boolean): void => {
    const consumer = getChatStreamConsumer(streamScopeId)

    if (streaming) {
      consumer.activate()
      return
    }

    consumer.markTerminal('completed')
  })

  const markSessionRecoveredStreaming = useMemoizedFn((streamScopeId: string): void => {
    const consumer = getChatStreamConsumer(streamScopeId)
    if (!consumer.mayRecoverFromDisconnect) return

    const streamWorkspaceContextId = getSessionStreamWorkspaceContextId(streamScopeId)
    if (!streamWorkspaceContextId) return

    markSessionStreaming(streamScopeId, true)
    const sourceSessionId = readChatStreamSourceSessionIdFromScope(streamScopeId)
    updateSession(sourceSessionId, (session) => {
      const updateRecoveredSession = (targetSession: ChatSession): ChatSession => {
        if (targetSession.isStreaming && targetSession.runtime.status !== 'idle')
          return targetSession

        return {
          ...targetSession,
          isStreaming: true,
          updatedAt: Date.now(),
          runtime: {
            ...targetSession.runtime,
            status: 'running',
            teamPhase: targetSession.runtime.teamPhase ?? 'creating-task',
            lastRunStartedAt: targetSession.runtime.lastRunStartedAt ?? Date.now(),
            lastRunFinishedAt: null,
            lastError: null,
          },
        }
      }

      return updateSessionWorkspaceContext(
        session,
        streamWorkspaceContextId,
        updateRecoveredSession
      )
    })
  })

  const acceptStreamSequence = useMemoizedFn((streamScopeId: string, sequence?: number): boolean => {
    if (!isFiniteNumber(sequence)) return true

    return getChatStreamConsumer(streamScopeId).acceptAppliedSequence(sequence)
  })

  const cancelPendingTextFlush = useMemoizedFn((streamScopeId: string): void => {
    const pending = s.streamSessions.get(streamScopeId)
    if (!pending || !isPresent(pending.textFlushFrame)) return

    pending.textFlushFrame.cancel()
    pending.textFlushFrame = null
  })

  const clearPendingStreamState = useMemoizedFn((streamScopeId: string): void => {
    cancelPendingTextFlush(streamScopeId)
    s.streamSessions.delete(streamScopeId)
  })

  const getPendingClientRequest = useMemoizedFn(
    (streamScopeId: string): Nullable<SerializedMessage[]> =>
      toNullable(s.pendingClientRequests.get(streamScopeId))
  )

  const setPendingClientRequest = useMemoizedFn(
    (streamScopeId: string, request: Nullable<SerializedMessage[]>): void => {
      if (request) {
        s.pendingClientRequests.set(streamScopeId, request)
      } else {
        s.pendingClientRequests.delete(streamScopeId)
      }
    }
  )

  const streamingRef: { current: boolean } = {
    get current() {
      return isSessionStreaming(getActiveStreamScopeId())
    },
    set current(value: boolean) {
      markSessionStreaming(getActiveStreamScopeId(), value)
    },
  }

  const pendingClientRequestRef: { current: Nullable<SerializedMessage[]> } = {
    get current() {
      return getPendingClientRequest(getActiveStreamScopeId())
    },
    set current(value: Nullable<SerializedMessage[]>) {
      setPendingClientRequest(getActiveStreamScopeId(), value)
    },
  }

  return {
    getActiveSessionId,
    getSessionStreamWorkspaceContextId,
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
