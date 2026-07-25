import { toNullable } from '@velaros-ai/core'

import { useMemoizedFn } from '@hooks/ahooks'
import { abortChatStream } from '@hooks/chat/runtime/ipc/chatStreamingIpcEffects'
import { isChatSessionBusy } from '@hooks/chat/runtime/models/chatRuntimeLifecycle'
import { getChatState, updateChatSession } from '@hooks/chat/runtime/models/chatStore'
import { setPendingHtmlArtifactProtocolEnabled } from '@hooks/chat/runtime/models/chatStreamingPendingState'
import {
  chatStreamingStore,
  clearChatStreamDeferredTerminal,
  getChatStreamConsumer,
  getChatStreamScopeId,
  readChatStreamSourceSessionIdFromScope,
} from '@hooks/chat/runtime/models/chatStreamingStore'
import type {
  ChatMessageRunMarker,
  ChatSession,
} from '@hooks/chat/runtime/models/chatTypes'

import {
  appendTraceEvent,
  createTraceEvent,
  updateSessionWorkspaceContext,
} from '../../../state/session/chatSessionState'
import {
  applyHtmlArtifactProtocolDeltaToSession,
  finalizeHtmlArtifactProtocolSession,
} from '../../../state/stream/chatHtmlArtifactProtocolState'
import {
  findLastAssistantMessage,
  getRunMarkerTurnMeta,
} from '../../../state/stream/chatStreamRuntime.shared'
import { findCurrentVisibleTextBlockIndex } from '../../../state/stream/chatStreamTextState'
import { markRunningToolCallsFinishedOnInterrupt } from '../../../state/stream/chatStreamToolState'

import type { ChatStreamingSessionRegistry } from './types'
import type { PrepareSessionStreamStartOptions } from './types'
import type { ChatStreamingTypingFlushApi } from './useChatStreamingTypingFlush'
import type { ChatStreamPacerApi } from './useChatStreamPacer'

interface UseChatStreamingLifecycleOptions {
  registry: ChatStreamingSessionRegistry
  typing: ChatStreamingTypingFlushApi
  pacer: ChatStreamPacerApi
}

export function useChatStreamingLifecycle({
  registry,
  typing,
  pacer,
}: UseChatStreamingLifecycleOptions) {
  const {
    getActiveSessionId,
    getSessionStreamWorkspaceContextId,
    clearPendingStreamState,
    markSessionStreaming,
    setPendingClientRequest,
    isSessionStreaming,
    getPendingStreamState,
  } = registry

  const flushPendingTextDelta = typing.flushPendingTextDelta

  const interruptActiveStream = useMemoizedFn((
    summary: string,
    options?: { sessionId?: LooseOptional<string> }
  ): void => {
    const activeSessionId = options?.sessionId?.trim() || getActiveSessionId()
    const session = getChatState().sessions.find((entry) => entry.id === activeSessionId)
    const streamScopeId = getChatStreamScopeId(activeSessionId)
    const streamWorkspaceContextId =
      getSessionStreamWorkspaceContextId(streamScopeId) ??
      toNullable(session?.id?.trim() || null)
    const streamSession =
      session && streamWorkspaceContextId
        ? session
        : null
    const hasActiveSourceRun = !!session && !streamWorkspaceContextId && isChatSessionBusy(session)
    const hasActiveSessionRun =
      hasActiveSourceRun || (!!streamSession && isChatSessionBusy(streamSession))

    if (!isSessionStreaming(streamScopeId) && !hasActiveSessionRun) return

    pacer.flushImmediate(streamScopeId)
    flushPendingTextDelta(streamScopeId, true)
    // 中止时把仍在流式态的 html-artifact 协议就地封口:漏封会让制品块永久卡 isStreaming
    // (内联占位不落、全屏层反复自动拉起),截断的半成品定格为最终内容与正常收流同轨。
    typing.sealHtmlArtifactProtocol(streamScopeId)
    setPendingClientRequest(streamScopeId, null)

    const sourceSessionId = readChatStreamSourceSessionIdFromScope(streamScopeId)
    const markAborted = (targetSession: ChatSession): ChatSession => {
      const turnMeta = getRunMarkerTurnMeta(targetSession, 'aborted')
      const lastAssistantMessage = findLastAssistantMessage(targetSession)
      const nextMarkers: ChatMessageRunMarker[] = lastAssistantMessage
        ? [
            ...targetSession.messageRunMarkers.filter((m) => m.messageId !== lastAssistantMessage.id),
            {
              messageId: lastAssistantMessage.id,
              status: 'aborted' as const,
              detail: summary,
              turnCount: turnMeta.turnCount,
              turnKind: turnMeta.turnKind,
              timestamp: Date.now(),
            } satisfies ChatMessageRunMarker,
          ]
        : targetSession.messageRunMarkers

      return markRunningToolCallsFinishedOnInterrupt(
        {
          ...targetSession,
          isStreaming: false,
          updatedAt: Date.now(),
          messageRunMarkers: nextMarkers,
          runtime: {
            ...targetSession.runtime,
            status: 'aborted',
            teamPhase: null,
            activeTurn: null,
            isContextCompacting: false,
            lastError: summary,
            lastRunFinishedAt: Date.now(),
            awaitingConfirmationExecutionId: null,
            awaitingConfirmationMessage: null,
            awaitingConfirmationUserActionCards: [],
            awaitingInputExecutionId: null,
            awaitingInputQuestion: null,
          },
          trace: appendTraceEvent(targetSession.trace, createTraceEvent('aborted', { summary })),
        },
        summary
      )
    }

    // member=session：成员即工作区，中断直接落在源成员会话上。
    updateChatSession(sourceSessionId, markAborted)
    getChatStreamConsumer(streamScopeId).markUserAborted()
    markSessionStreaming(streamScopeId, false)
    clearPendingStreamState(streamScopeId)
    clearChatStreamDeferredTerminal(streamScopeId)
    abortChatStream(sourceSessionId)
  })

  const discardSessionStreamState = useMemoizedFn((streamScopeId: string): void => {
    pacer.clearSession(streamScopeId)
    clearPendingStreamState(streamScopeId)
    clearChatStreamDeferredTerminal(streamScopeId)
    setPendingClientRequest(streamScopeId, null)
    getChatStreamConsumer(streamScopeId).resetToIdle()
    markSessionStreaming(streamScopeId, false)
  })

  const prepareSessionStreamStart = useMemoizedFn((
    sessionId: string,
    options: PrepareSessionStreamStartOptions = {}
  ): void => {
    const streamScopeId = getChatStreamScopeId(sessionId)
    pacer.clearSession(streamScopeId)
    clearPendingStreamState(streamScopeId)
    clearChatStreamDeferredTerminal(streamScopeId)
    setPendingHtmlArtifactProtocolEnabled(
      getPendingStreamState(streamScopeId),
      !!options.htmlArtifactProtocolEnabled
    )
    getChatStreamConsumer(streamScopeId).prepareForStreamStart()
  })

  const flushAllPendingText = useMemoizedFn((): void => {
    for (const [streamScopeId, pending] of chatStreamingStore.streamSessions) {
      pacer.flushImmediate(streamScopeId)
      const remainingText =
        (pending.pendingTextDelta ?? '') + (pending.pendingMarkdownBlock?.text ?? '')
      const hasProtocolBuffer =
        pending.htmlArtifactProtocolEnabled && !!pending.htmlArtifactProtocolState.buffer
      if (!remainingText && !hasProtocolBuffer) {
        continue
      }

      const sessions = getChatState().sessions
      const sourceSessionId = readChatStreamSourceSessionIdFromScope(streamScopeId)
      const sessionIndex = sessions.findIndex((entry) => entry.id === sourceSessionId)
      if (sessionIndex < 0) {
        continue
      }

      const session = sessions[sessionIndex]
      const streamWorkspaceContextId = getSessionStreamWorkspaceContextId(streamScopeId)
      if (!streamWorkspaceContextId) {
        continue
      }

      const targetSession = session
      const commitTargetSession = (nextTargetSession: ChatSession): void => {
        sessions[sessionIndex] = updateSessionWorkspaceContext(session,
          () => nextTargetSession
        )
      }
      if (pending.htmlArtifactProtocolEnabled) {
        const withRemainingText = remainingText
          ? applyHtmlArtifactProtocolDeltaToSession(
              targetSession,
              pending.htmlArtifactProtocolState,
              remainingText
            )
          : targetSession
        commitTargetSession(finalizeHtmlArtifactProtocolSession(
          withRemainingText,
          pending.htmlArtifactProtocolState
        ))
        pending.pendingTextDelta = ''
        pending.pendingMarkdownBlock = null
        continue
      }

      const messages = [...targetSession.messages]
      const lastMsgIndex = messages.length - 1
      if (lastMsgIndex < 0 || messages[lastMsgIndex].role !== 'assistant') {
        continue
      }

      const lastMsg = messages[lastMsgIndex]
      const blocks = [...lastMsg.blocks]
      const textBlockIndex = findCurrentVisibleTextBlockIndex(blocks)

      if (textBlockIndex >= 0) {
        const block = blocks[textBlockIndex]
        if (block.type === 'text') {
          blocks[textBlockIndex] = {
            ...block,
            text: block.text + remainingText,
          }
        }
      } else {
        blocks.push({ type: 'text', text: remainingText })
      }
      messages[lastMsgIndex] = {
        ...lastMsg,
        blocks,
      }
      commitTargetSession({
        ...targetSession,
        messages,
      })

      pending.pendingTextDelta = ''
      pending.pendingMarkdownBlock = null
    }
  })

  return {
    interruptActiveStream,
    discardSessionStreamState,
    prepareSessionStreamStart,
    flushAllPendingText,
  }
}
