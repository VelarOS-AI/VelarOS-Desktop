/**
 * 网关 dev 会话关注点：订阅主进程的 dev 会话 upsert 事件，把网关任务落成会话与首条任务消息，
 * 并在需要时启动流式。从 ChatProvider 抽出，使 Provider 退化为装配层。
 */
import { useEffect } from 'react'
import type { Dispatch, MutableRefObject, SetStateAction } from 'react'

import type { ChatDevSessionUpsertEvent, ChatMessage } from '@velaros/core/types'

import type { ChatSession, ChatState } from '@hooks/chat/runtime/models/chatTypes'
import { useMemoizedFn, useTimerScope } from '@hooks/generic'
import { rendererIpc } from '@/ipc'

import {
  createFreshSession,
  genRunId,
  makeTextBlock,
  sortSessions,
} from '../../../state/session/chatSessionState'

/** 由网关 upsert 事件构造首条用户任务消息。 */
function createGatewayTaskMessage(event: ChatDevSessionUpsertEvent): ChatMessage {
  const timestamp = event.createdAt || Date.now()
  const runId = genRunId()
  return {
    id: `msg-gateway-task:${event.sessionId}`,
    role: 'user',
    runId,
    turnId: runId,
    blocks: [makeTextBlock(event.objective.trim() || event.title)],
    timestamp,
  }
}

/** 保证会话内存在网关任务消息（幂等，已存在则原样返回）。 */
function ensureGatewayTaskMessage(
  messages: ChatMessage[],
  event: ChatDevSessionUpsertEvent
): ChatMessage[] {
  const messageId = `msg-gateway-task:${event.sessionId}`
  if (messages.some((message) => message.id === messageId)) return messages

  return [createGatewayTaskMessage(event), ...messages]
}

export interface UseChatGatewayDevSessionParams {
  isDiskSessionHydrated: boolean
  stateRef: MutableRefObject<ChatState>
  setState: Dispatch<SetStateAction<ChatState>>
  prepareSessionStreamStart: (sessionId: string) => void
  markSessionStreaming: (sessionId: string, streaming: boolean) => void
  flushSessionCache: (sessionId: string) => void
  bumpConversationVersion: () => void
}

/** 网关 dev 会话的内聚单元：仅注册订阅副作用，无对外动作返回。 */
export function useChatGatewayDevSession({
  isDiskSessionHydrated,
  stateRef,
  setState,
  prepareSessionStreamStart,
  markSessionStreaming,
  flushSessionCache,
  bumpConversationVersion,
}: UseChatGatewayDevSessionParams): void {
  const timers = useTimerScope('useChatGatewayDevSession')

  const upsertGatewayDevSession = useMemoizedFn((event: ChatDevSessionUpsertEvent): void => {
    const timestamp = Date.now()
    const sessionExists = stateRef.current.sessions.some(
      (session) => session.id === event.sessionId
    )
    if (!sessionExists || event.isStreaming) {
      prepareSessionStreamStart(event.sessionId)
    }
    if (event.isStreaming) {
      markSessionStreaming(event.sessionId, true)
    }

    setState((prev) => {
      const existingSession = prev.sessions.find((session) => session.id === event.sessionId)
      const baseSession =
        existingSession ??
        createFreshSession({
          id: event.sessionId,
          createdAt: event.createdAt || timestamp,
          kind: 'dev',
        })
      const isStreaming = event.isStreaming ?? baseSession.isStreaming
      const nextSession: ChatSession = {
        ...baseSession,
        kind: 'dev',
        title: event.title,
        updatedAt: timestamp,
        messages: ensureGatewayTaskMessage(baseSession.messages, event),
        isStreaming,
        runtime: isStreaming
          ? {
              ...baseSession.runtime,
              status: 'running',
              teamPhase: baseSession.runtime.teamPhase ?? 'creating-task',
              lastRunStartedAt: baseSession.runtime.lastRunStartedAt ?? timestamp,
              lastRunFinishedAt: null,
              lastError: null,
            }
          : baseSession.runtime,
      }
      const sessions = [
        nextSession,
        ...prev.sessions.filter((session) => session.id !== event.sessionId),
      ]

      return {
        sessions: sortSessions(sessions),
        activeSessionId: isFalse(event.activate) ? prev.activeSessionId : event.sessionId,
      }
    })
    bumpConversationVersion()
    timers.after(0, () => flushSessionCache(event.sessionId), {
      label: 'flush-session-cache',
    })
  })

  useEffect(() => {
    if (!isDiskSessionHydrated) return

    return rendererIpc.chat.onDevSessionUpsert(upsertGatewayDevSession)
  }, [isDiskSessionHydrated, upsertGatewayDevSession])
}
