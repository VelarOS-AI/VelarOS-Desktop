import { useCallback, useState, type Dispatch, type SetStateAction } from 'react'
import { AppError } from '@shared/error'
import type { AppLocale } from '@shared/types'
import { Result } from '@shared/result'
import { readMessage } from '@/i18n/core/i18n.shared'
import type { ChatSessionKind, ChatState } from './chatTypes'
import { clearPersistedSessionWorkspace } from '@/hooks/workspace/sessionWorkspacePersistence'
import {
  createSession,
  getActiveSession,
  getMostRecentSessionByKind,
  sortSessions,
} from '../state/session/chatSessionState'

interface UseChatSessionActionsOptions {
  locale: AppLocale
  setState: Dispatch<SetStateAction<ChatState>>
  stateRef: { current: ChatState }
  streamingRef: { current: boolean }
  defaultTeamStrategy: import('./chatTypes').ChatSession['teamStrategy']
  interruptActiveStream: (summary: string) => void
  bumpConversationVersion: () => void
}

interface UseChatSessionActionsReturn {
  startNewChat: () => void
  startNewDevSession: () => void
  ensureSessionKind: (kind: ChatSessionKind) => void
  selectSession: (sessionId: string) => void
  setSessionTeamStrategy: (strategy: import('./chatTypes').ChatSession['teamStrategy']) => void
  setSessionModel: (model: string, defaultModel: string) => void
  renameSession: (sessionId: string, title: string) => void
  deletingSessionId: string | null
  deleteSession: (sessionId: string) => Promise<void>
}

export function useChatSessionActions({
  locale,
  setState,
  stateRef,
  streamingRef,
  defaultTeamStrategy,
  interruptActiveStream,
  bumpConversationVersion,
}: UseChatSessionActionsOptions): UseChatSessionActionsReturn {
  const [deletingSessionId, setDeletingSessionId] = useState<string | null>(null)

  const interruptIfStreaming = useCallback(
    (summary: string): void => {
      if (streamingRef.current) {
        interruptActiveStream(summary)
      }
    },
    [interruptActiveStream, streamingRef]
  )

  const startNewSession = useCallback((kind: ChatSessionKind): void => {
    if (streamingRef.current) {
      interruptActiveStream(readMessage(locale, 'chat.userStoppedRun'))
    }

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
  }, [bumpConversationVersion, interruptActiveStream, locale, setState, streamingRef])

  const startNewChat = useCallback((): void => {
    startNewSession('chat')
  }, [startNewSession])

  const startNewDevSession = useCallback((): void => {
    startNewSession('dev')
  }, [startNewSession])

  const ensureSessionKind = useCallback(
    (kind: ChatSessionKind): void => {
      if (getActiveSession(stateRef.current).kind === kind) {
        return
      }

      interruptIfStreaming(readMessage(locale, 'chat.userSwitchedSession'))

      setState((prev) => {
        const existingSession = getMostRecentSessionByKind(prev, kind)
        if (existingSession) {
          return {
            ...prev,
            activeSessionId: existingSession.id,
          }
        }

        const currentSession = getActiveSession(prev)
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
    [bumpConversationVersion, interruptIfStreaming, locale, setState, stateRef]
  )

  const selectSession = useCallback(
    (sessionId: string): void => {
      if (sessionId === stateRef.current.activeSessionId) {
        return
      }

      if (streamingRef.current) {
        interruptActiveStream(readMessage(locale, 'chat.userSwitchedSession'))
      }

      setState((prev) =>
        prev.sessions.some((session) => session.id === sessionId)
          ? { ...prev, activeSessionId: sessionId }
          : prev
      )
      bumpConversationVersion()
    },
    [bumpConversationVersion, interruptActiveStream, locale, setState, stateRef, streamingRef]
  )

  const setSessionTeamStrategy = useCallback(
    (teamStrategy: import('./chatTypes').ChatSession['teamStrategy']): void => {
      setState((prev) => ({
        ...prev,
        sessions: prev.sessions.map((session) =>
          session.id === prev.activeSessionId && session.teamStrategy !== teamStrategy
            ? {
                ...session,
                teamStrategy,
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
      const normalizedTitle = title.trim().replace(/\s+/g, ' ')

      if (normalizedTitle.isBlank) {
        return
      }

      setState((prev) => ({
        ...prev,
        sessions: prev.sessions.map((session) =>
          session.id === sessionId
            ? {
                ...session,
                title: normalizedTitle,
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
      if (streamingRef.current) {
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
        Result.unwrap(await window.api.deleteSession(sessionId))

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
      streamingRef,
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
