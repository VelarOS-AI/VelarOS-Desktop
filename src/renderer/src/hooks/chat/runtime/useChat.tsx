import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { Result } from '@shared/result'
import {
  getChatProviderPreset,
  getDefaultProviderRuntimeConfig,
  getVisibleProviderModels,
} from '@shared/constants/chat'
import type {
  ChatMessage,
  StreamExecutionGraphPayload,
  StreamTurnContextPayload,
} from '@shared/types'
import useLatest from 'ahooks/lib/useLatest'
import { useSystemConfig } from '@/hooks/app/AppConfigProvider'
import type {
  ChatComposerSubmission,
  ChatRuntimeState,
  ChatSession,
  ChatState,
  ChatTraceEvent,
  ChatTurnContextSnapshot,
} from './chatTypes'
import {
  getActiveSession,
  hasPendingSessionWorkspacePayloadHydration,
  hydrateSessionWorkspacePayload,
  loadInitialState,
  sortSessions,
  updateActiveSession,
} from '../state/session/chatSessionState'
import { useChatExecutionActions } from './useChatExecutionActions'
import { useChatConfig } from '@/hooks/chat'
import { useChatPersistence } from './useChatPersistence'
import { useChatSessionActions } from './useChatSessionActions'
import { useChatStreaming } from './useChatStreaming'
import { useI18n } from '@/i18n'
import { ensureSessionWorkspaceHydrated } from '@/hooks/workspace/sessionWorkspacePersistence'

interface UseChatReturn {
  sessions: ChatSession[]
  activeSessionId: string
  currentSession: ChatSession
  messages: ChatMessage[]
  isStreaming: boolean
  runtime: ChatRuntimeState
  trace: ChatTraceEvent[]
  turnContexts: ChatTurnContextSnapshot[]
  executionGraph?: StreamExecutionGraphPayload
  conversationVersion: number
  sendMessage: (submission: ChatComposerSubmission) => Promise<void>
  resolveConfirmation: (approved: boolean, rejectionMessage?: string | null) => Promise<void>
  stopStreaming: () => void
  clearMessages: () => Promise<void>
  startNewChat: () => void
  startNewDevSession: () => void
  ensureSessionKind: (kind: ChatSession['kind']) => void
  selectSession: (sessionId: string) => void
  setSessionTeamStrategy: (strategy: ChatSession['teamStrategy']) => void
  setSessionModel: (model: string, defaultModel: string) => void
  renameSession: (sessionId: string, title: string) => void
  deletingSessionId: string | null
  deleteSession: (sessionId: string) => Promise<void>
}

const ChatContext = createContext<UseChatReturn | null>(null)

function ChatProvider({ children }: { children: React.ReactNode }): React.ReactElement {
  const { locale } = useI18n()
  const { providerRuntimeConfigs, teamStrategy: defaultTeamStrategy } = useSystemConfig()
  const { config: chatConfig, isReady: isChatConfigReady, replaceConfig } = useChatConfig()
  const [state, setState] = useState<ChatState>(() => loadInitialState(defaultTeamStrategy))
  const [conversationVersion, setConversationVersion] = useState(0)
  const stateRef = useLatest(state)
  const chatConfigRef = useLatest(chatConfig)
  const previousSessionIdRef = useRef<string | null>(null)
  const workspaceSyncTokenRef = useRef(0)
  const workspacePayloadHydrationRef = useRef(new Map<string, Promise<void>>())

  const bumpConversationVersion = useCallback((): void => {
    setConversationVersion((value) => value + 1)
  }, [])

  const updateCurrentSession = useCallback(
    (updater: (session: ChatSession) => ChatSession): void => {
      setState((prev) => updateActiveSession(prev, updater))
    },
    []
  )

  const updateSession = useCallback(
    (sessionId: string, updater: (session: ChatSession) => ChatSession): void => {
      setState((prev) => {
        let didUpdate = false
        const sessions = prev.sessions.map((session) => {
          if (session.id !== sessionId) {
            return session
          }

          didUpdate = true
          return updater(session)
        })

        return didUpdate
          ? {
              ...prev,
              sessions: sortSessions(sessions),
            }
          : prev
      })
    },
    []
  )

  const ensureSessionWorkspacePayloadsHydrated = useCallback(
    async (sessionId: string): Promise<void> => {
      const existingPromise = workspacePayloadHydrationRef.current.get(sessionId)
      if (existingPromise) {
        await existingPromise
        return
      }

      const session = stateRef.current.sessions.find((entry) => entry.id === sessionId)
      if (!session || !hasPendingSessionWorkspacePayloadHydration(session)) {
        return
      }

      const hydrationPromise = (async () => {
        const snapshot = Result.unwrap(await window.api.loadChatSessionWorkspacePayloads(sessionId))

        setState((prev) => ({
          ...prev,
          sessions: prev.sessions.map((entry) =>
            entry.id === sessionId ? hydrateSessionWorkspacePayload(entry, snapshot) : entry
          ),
        }))
      })().finally(() => {
        workspacePayloadHydrationRef.current.delete(sessionId)
      })

      workspacePayloadHydrationRef.current.set(sessionId, hydrationPromise)
      await hydrationPromise
    },
    [stateRef]
  )

  const syncFallbackRuntimeModel = useCallback(
    (runtimeModel: StreamTurnContextPayload['roleRuntimeModel'], sessionId: string): void => {
      if (!runtimeModel) {
        return
      }

      const currentConfig = chatConfigRef.current
      const shouldSyncAirJellyRuntimeModel =
        currentConfig.provider === 'airjelly' &&
        runtimeModel.provider === 'airjelly' &&
        !runtimeModel.model.isBlank &&
        runtimeModel.model !== currentConfig.model

      if (!runtimeModel.fallbackReason && !shouldSyncAirJellyRuntimeModel) {
        return
      }

      const needsProviderUpdate = currentConfig.provider !== runtimeModel.provider

      if (!needsProviderUpdate) {
        updateSession(sessionId, (session) =>
          session.selectedModel === runtimeModel.model
            ? session
            : {
                ...session,
                selectedModel: runtimeModel.model,
                updatedAt: Date.now(),
              }
        )
        return
      }

      const runtimeConfig =
        providerRuntimeConfigs.find((item) => item.provider === runtimeModel.provider) ??
        getDefaultProviderRuntimeConfig(runtimeModel.provider)

      void replaceConfig(
        {
          ...currentConfig,
          provider: runtimeModel.provider,
          model: runtimeModel.model,
          apiKey: needsProviderUpdate ? runtimeConfig.apiKey : currentConfig.apiKey,
          baseURL: needsProviderUpdate ? runtimeConfig.baseURL : currentConfig.baseURL,
        },
        {
          persist: 'immediate',
        }
      )

      updateSession(sessionId, (session) =>
        session.selectedModel.isBlank
          ? session
          : {
              ...session,
              selectedModel: '',
              updatedAt: Date.now(),
            }
      )
    },
    [chatConfigRef, providerRuntimeConfigs, replaceConfig, updateSession]
  )

  useChatPersistence(state, stateRef)

  const {
    streamingRef,
    pendingClientRequestRef,
    interruptActiveStream,
    discardSessionStreamState,
    flushSessionCache,
  } = useChatStreaming({
      locale,
      stateRef,
      updateSession,
      onRuntimeModelFallback: syncFallbackRuntimeModel,
    })

  const { sendMessage, resolveConfirmation, stopStreaming, clearMessages } =
    useChatExecutionActions({
      locale,
      stateRef,
      streamingRef,
      pendingClientRequestRef,
      interruptActiveStream,
      discardSessionStreamState,
      ensureSessionWorkspacePayloadsHydrated,
      updateCurrentSession,
      bumpConversationVersion,
    })

  const {
    startNewChat,
    startNewDevSession,
    ensureSessionKind,
    selectSession,
    setSessionTeamStrategy,
    setSessionModel,
    renameSession,
    deletingSessionId,
    deleteSession,
  } = useChatSessionActions({
    locale,
    setState,
    stateRef,
    streamingRef,
    defaultTeamStrategy,
    interruptActiveStream,
    flushSessionCache,
    bumpConversationVersion,
  })

  const currentSession = getActiveSession(state)

  useEffect(() => {
    if (!isChatConfigReady) {
      return
    }

    const supportedModels = new Set(
      getVisibleProviderModels(
        chatConfig.provider,
        getChatProviderPreset(chatConfig.provider).modelSuggestions
      )
    )

    setState((prev) => {
      let didChange = false
      const sessions = prev.sessions.map((session) => {
        if (
          session.selectedModel.isBlank ||
          supportedModels.has(session.selectedModel) ||
          chatConfig.provider === 'airjelly'
        ) {
          return session
        }

        didChange = true
        return {
          ...session,
          selectedModel: '',
        }
      })

      return didChange
        ? {
            ...prev,
            sessions,
          }
        : prev
    })
  }, [chatConfig.provider, isChatConfigReady])

  useEffect(() => {
    const sessionId = currentSession.id
    const shouldRefreshProjectDiscovery =
      previousSessionIdRef.current !== null && previousSessionIdRef.current !== sessionId
    const syncToken = workspaceSyncTokenRef.current + 1

    previousSessionIdRef.current = sessionId
    workspaceSyncTokenRef.current = syncToken

    void (async () => {
      try {
        await ensureSessionWorkspacePayloadsHydrated(sessionId)
        await ensureSessionWorkspaceHydrated(sessionId)

        if (!shouldRefreshProjectDiscovery || workspaceSyncTokenRef.current !== syncToken) {
          return
        }

        Result.unwrap(await window.api.rescanProjectDiscovery(sessionId))
      } catch {
        return
      }
    })()
  }, [currentSession.id, currentSession.workspaceVersion, ensureSessionWorkspacePayloadsHydrated])

  const value: UseChatReturn = {
    sessions: state.sessions,
    activeSessionId: state.activeSessionId,
    currentSession,
    messages: currentSession.messages,
    isStreaming: currentSession.isStreaming,
    runtime: currentSession.runtime,
    trace: currentSession.trace,
    turnContexts: currentSession.turnContexts,
    executionGraph:
      currentSession.executionGraph === null ? undefined : currentSession.executionGraph,
    conversationVersion,
    sendMessage,
    resolveConfirmation,
    stopStreaming,
    clearMessages,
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

  return <ChatContext.Provider value={value}>{children}</ChatContext.Provider>
}

function useChat(): UseChatReturn {
  const context = useContext(ChatContext)

  if (!context) {
    throw new Error('useChat must be used within ChatProvider')
  }

  return context
}

export { ChatProvider, useChat }
export type {
  ChatMessageRunMarker,
  ChatMessageRunMarkerStatus,
  ChatMessageRunMarkerTurnKind,
  ChatRunStatus,
  ChatRuntimeState,
  ChatSession,
  ChatSessionKind,
  ChatState,
  ChatTraceEvent,
  ChatTraceEventKind,
  ChatTurnContextSnapshot,
} from './chatTypes'
