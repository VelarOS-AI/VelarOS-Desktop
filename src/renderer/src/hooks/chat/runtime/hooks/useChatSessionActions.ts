import { type Dispatch, type SetStateAction,useCallback, useState } from 'react'

import { AppError } from '@shared/error'
import type { AppLocale } from '@shared/types'
import { deletePersistedChatSession } from '@hooks/chat/runtime/ipc/chatSessionIpcEffects'
import type { ChatSession, ChatSessionKind, ChatState } from '@hooks/chat/runtime/models/chatTypes'
import { clearPersistedSessionWorkspace } from '@hooks/workspace/sessionWorkspacePersistence'
import { readMessage } from '@/i18n/core/i18n.shared'

import {
  createSession,
  getActiveSession,
  getMostRecentSessionByKind,
  sortSessions,
} from '../../state/session/chatSessionState'

type ChatSessionTeamStrategy = ChatSession['teamStrategy']

interface UseChatSessionActionsOptions {
  locale: AppLocale
  setState: Dispatch<SetStateAction<ChatState>>
  stateRef: { current: ChatState }
  defaultTeamStrategy: ChatSessionTeamStrategy
  /**
   * 将某个 session 积压的后台事件全部 flush 到 UI。
   * 在 selectSession 切回时调用，重放切换期间缓存的 delta/event。
   */
  flushSessionCache: (sessionId: string) => void
  bumpConversationVersion: () => void
}

interface UseChatSessionActionsReturn {
  startNewChat: () => void
  startNewDevSession: () => void
  ensureSessionKind: (kind: ChatSessionKind) => void
  selectSession: (sessionId: string) => void
  setSessionTeamStrategy: (teamStrategy: ChatSessionTeamStrategy) => void
  setSessionModel: (model: string, defaultModel: string) => void
  renameSession: (sessionId: string, title: string) => void
  deletingSessionId: string | null
  deleteSession: (sessionId: string) => Promise<void>
}

export function useChatSessionActions({
  locale,
  setState,
  stateRef,
  defaultTeamStrategy,
  flushSessionCache,
  bumpConversationVersion,
}: UseChatSessionActionsOptions): UseChatSessionActionsReturn {
  const [deletingSessionId, setDeletingSessionId] = useState<string | null>(null)

  const startNewSession = useCallback(
    (kind: ChatSessionKind): void => {
      // 新建 session 只是切换工作上下文；原 session 的执行继续在后台跑。
      setState((prev) => {
        const currentSession = getActiveSession(prev)

        if (
          currentSession.kind === kind &&
          currentSession.messages.isEmpty &&
          currentSession.trace.isEmpty
        ) {
          return prev
        }

        const nextSession = createSession(
          undefined,
          undefined,
          currentSession.teamStrategy,
          '',
          kind
        )

        return {
          sessions: sortSessions([nextSession, ...prev.sessions]),
          activeSessionId: nextSession.id,
        }
      })
      bumpConversationVersion()
    },
    [bumpConversationVersion, setState]
  )

  const startNewChat = useCallback((): void => {
    startNewSession('chat')
  }, [startNewSession])

  const startNewDevSession = useCallback((): void => {
    startNewSession('dev')
  }, [startNewSession])

  const ensureSessionKind = useCallback(
    (kind: ChatSessionKind): void => {
      const currentState = stateRef.current
      if (getActiveSession(currentState).kind === kind) {
        return
      }

      // 切换 session 类型时：后台 execution 继续运行（不 abort），
      // 切回时 flushSessionCache 会自动回放积压事件。
      // 流式状态仍留在全局 store，让事件继续被路由到缓存。

      const existingSession = getMostRecentSessionByKind(currentState, kind)
      const currentSession = getActiveSession(currentState)
      const nextSession =
        existingSession ??
        createSession(undefined, undefined, currentSession.teamStrategy, '', kind)
      const nextSessionId = nextSession.id

      setState((prev) => {
        const existingSessionInState = getMostRecentSessionByKind(prev, kind)
        if (existingSessionInState) {
          return {
            ...prev,
            activeSessionId: existingSessionInState.id,
          }
        }

        return {
          sessions: sortSessions([nextSession, ...prev.sessions]),
          activeSessionId: nextSession.id,
        }
      })
      bumpConversationVersion()
      flushSessionCache(nextSessionId)
    },
    [bumpConversationVersion, flushSessionCache, setState, stateRef]
  )

  const selectSession = useCallback(
    (sessionId: string): void => {
      if (sessionId === stateRef.current.activeSessionId) {
        return
      }

      // 切换 session：不 abort 后台 execution，直接切换 activeSessionId。
      // 切走时该 session 的新事件会被缓存到 sessionEventCacheRef；
      // 切回来时调用 flushSessionCache 把积压事件全部回放到 UI。
      setState((prev) =>
        prev.sessions.some((session) => session.id === sessionId)
          ? { ...prev, activeSessionId: sessionId }
          : prev
      )
      bumpConversationVersion()

      // flush 目标 session 切换期间积压的后台事件
      flushSessionCache(sessionId)
    },
    [bumpConversationVersion, flushSessionCache, setState, stateRef]
  )

  const setSessionTeamStrategy = useCallback(
    (teamStrategy: ChatSessionTeamStrategy): void => {
      setState((prev) => ({
        ...prev,
        sessions: prev.sessions.map((session) =>
          session.id === prev.activeSessionId && session.teamStrategy !== teamStrategy
            ? {
                ...session,
                teamStrategy,
                updatedAt: Date.now(),
              }
            : session
        ),
      }))
    },
    [setState]
  )

  const setSessionModel = useCallback(
    (model: string, defaultModel: string): void => {
      const normalizedModel = model.trim()
      const normalizedDefaultModel = defaultModel.trim()
      const nextSelectedModel =
        normalizedModel.isBlank || normalizedModel === normalizedDefaultModel ? '' : normalizedModel

      setState((prev) => ({
        ...prev,
        sessions: prev.sessions.map((session) =>
          session.id === prev.activeSessionId && session.selectedModel !== nextSelectedModel
            ? {
                ...session,
                selectedModel: nextSelectedModel,
                contextView: null,
                contextViewStore: {
                  ...session.contextViewStore,
                  activeViewId: null,
                  views: [],
                },
                updatedAt: Date.now(),
              }
            : session
        ),
      }))
    },
    [setState]
  )

  const renameSession = useCallback(
    (sessionId: string, title: string): void => {
      setState((prev) => ({
        ...prev,
        sessions: prev.sessions.map((session) =>
          session.id === sessionId
            ? {
                ...session,
                title,
                updatedAt: Date.now(),
              }
            : session
        ),
      }))
    },
    [setState]
  )

  const deleteSession = useCallback(
    async (sessionId: string): Promise<void> => {
      const targetSession = stateRef.current.sessions.find((session) => session.id === sessionId)
      if (targetSession?.isStreaming) {
        throw new AppError('VALIDATION', readMessage(locale, 'sidebar.deleteWhileStreaming'))
      }

      if (deletingSessionId) {
        throw new AppError('VALIDATION', readMessage(locale, 'sidebar.deleteAlreadyInProgress'))
      }

      const currentState = stateRef.current

      if (!currentState.sessions.some((session) => session.id === sessionId)) {
        return
      }

      setDeletingSessionId(sessionId)

      try {
        await deletePersistedChatSession(sessionId)

        const shouldRefreshConversation = stateRef.current.activeSessionId === sessionId

        setState((prev) => {
          const remainingSessions = prev.sessions.filter((session) => session.id !== sessionId)

          if (!remainingSessions.length) {
            const nextSession = createSession(undefined, undefined, defaultTeamStrategy)
            return {
              sessions: [nextSession],
              activeSessionId: nextSession.id,
            }
          }

          return {
            sessions: remainingSessions,
            activeSessionId:
              prev.activeSessionId === sessionId ? remainingSessions[0].id : prev.activeSessionId,
          }
        })
        clearPersistedSessionWorkspace(sessionId)

        if (shouldRefreshConversation) {
          bumpConversationVersion()
        }
      } finally {
        setDeletingSessionId((current) => (current === sessionId ? null : current))
      }
    },
    [
      bumpConversationVersion,
      deletingSessionId,
      defaultTeamStrategy,
      locale,
      setState,
      stateRef,
    ]
  )

  return {
    startNewChat,
    startNewDevSession,
    ensureSessionKind,
    selectSession,
    setSessionTeamStrategy,
    setSessionModel,
    renameSession,
    deletingSessionId,
    deleteSession,
  }
}
