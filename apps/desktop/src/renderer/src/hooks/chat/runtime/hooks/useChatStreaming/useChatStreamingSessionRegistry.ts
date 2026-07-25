import { isFiniteNumber, isPresent, isString, toNullable } from '@velaros-ai/core'
import type { SerializedMessage } from '@velaros-ai/core/types'

import { useMemoizedFn } from '@hooks/ahooks'
import { isAwaitingInteractionRunStatus } from '@hooks/chat/runtime/models/chatRuntimeLifecycle'
import { getChatState, updateChatSession } from '@hooks/chat/runtime/models/chatStore'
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
} from '@hooks/chat/runtime/models/chatStreamingStore'
import type { ChatSession } from '@hooks/chat/runtime/models/chatTypes'
import {
  getActiveSession,
  updateSessionWorkspaceContext,
} from '@hooks/chat/state/session/chatSessionState'
import { createHtmlArtifactProtocolStreamState } from '@hooks/chat/state/stream/chatHtmlArtifactProtocolState'

import type { ChatStreamingSessionRegistry } from './types'

export function useChatStreamingSessionRegistry(): ChatStreamingSessionRegistry {
  const s = chatStreamingStore

  // 活跃成员会话 id（= folder.activeMemberSessionId），而非 folder id。
  // stream scope 全程按成员会话 id 编址（见发送路径），这里必须返回同一个 id，
  // 否则中断/收尾会算出错配的 scope 而找不到在跑的流，留下卡在「准备中」的孤儿状态。
  const getActiveSessionId = useMemoizedFn((): string => getActiveSession(getChatState()).id)

  const isSessionActiveInAnySurface = useMemoizedFn((sessionId: string): boolean => {
    const state = getChatState()
    if (getActiveSession(state)?.id === sessionId) return true

    const activeSurfaceFolderIds = new Set(Object.values(state.surfaceActiveFolderIds ?? {}))
    if (activeSurfaceFolderIds.size <= 0) return false

    return state.folders.some(
      (folder) =>
        activeSurfaceFolderIds.has(folder.id) && folder.activeMemberSessionId === sessionId
    )
  })

  const getActiveStreamScopeId = useMemoizedFn((): string =>
    getChatStreamScopeId(getActiveSessionId())
  )

  // member=session：stream 的目标工作区会话就是 scope key 编码的 source session 本身。
  const getSessionStreamWorkspaceContextId = useMemoizedFn(
    (streamScopeId: string): Nullable<string> =>
      readChatStreamSourceSessionIdFromScope(streamScopeId)
  )

  const getSessionTextTail = useMemoizedFn((streamScopeId: string): string => {
    const streamWorkspaceContextId = getSessionStreamWorkspaceContextId(streamScopeId)
    if (!streamWorkspaceContextId) return ''

    // 成员即工作区会话：直接按 streamWorkspaceContextId 找成员会话。
    const messages =
      getChatState().sessions.find((entry) => entry.id === streamWorkspaceContextId)?.messages ??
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

  // 协议解析开关的权威来源是会话的 html-artifact feature（贯穿整个 run 稳定），
  // 而非 stream-start 的一次性布尔。ReAct 工具调用后的续流会新建 pending、丢失 stream-start
  // 传入的 flag——直接输出 artifact 稳定成功、读 skill(tool_map)后续流却降级成文本,就是这个
  // 竞态（真机复现）。这里从会话 promptFeatures 兜底派生,保证续流仍解析协议。
  const resolveSessionHtmlArtifactEnabled = useMemoizedFn((streamScopeId: string): boolean => {
    const sourceSessionId = readChatStreamSourceSessionIdFromScope(streamScopeId)
    const session = getChatState().sessions.find((entry) => entry.id === sourceSessionId)
    return !!session?.promptFeatures?.includes('html-artifact')
  })

  const getPendingStreamState = useMemoizedFn((streamScopeId: string): PendingStreamSessionState => {
    const sessionEnabled = resolveSessionHtmlArtifactEnabled(streamScopeId)
    const existing = s.streamSessions.get(streamScopeId)
    if (existing) {
      existing.pendingMarkdownBlock ??= null
      existing.emittedTextTail ??= getSessionTextTail(streamScopeId)
      existing.htmlArtifactProtocolState ??= createHtmlArtifactProtocolStreamState()
      existing.htmlArtifactProtocolEnabled ??= !!existing.htmlArtifactProtocolState.enabled
      setPendingHtmlArtifactProtocolEnabled(
        existing,
        existing.htmlArtifactProtocolEnabled || sessionEnabled
      )
      return existing
    }

    const next = createPendingStreamSessionState(getSessionTextTail(streamScopeId))
    setPendingHtmlArtifactProtocolEnabled(next, sessionEnabled)
    s.streamSessions.set(streamScopeId, next)
    return next
  })

  const isSessionStreaming = useMemoizedFn(
    (streamScopeId: string): boolean => isChatStreamActive(streamScopeId)
  )

  const isSessionAwaitingInteraction = useMemoizedFn((streamScopeId: string): boolean => {
    const streamWorkspaceContextId = getSessionStreamWorkspaceContextId(streamScopeId)
    if (!streamWorkspaceContextId) return false

    const targetSession = getChatState().sessions.find(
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
    updateChatSession(sourceSessionId, (session) => {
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

      return updateSessionWorkspaceContext(session,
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
    isSessionActiveInAnySurface,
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
