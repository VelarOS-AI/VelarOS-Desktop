import { type Dispatch, type SetStateAction, useCallback, useState } from 'react'

import { AppError } from '@shared/error'
import type {
  AgentExperienceMode,
  AppLocale,
  ChatProviderId,
  ToolSurfaceProfileId,
} from '@shared/types'
import { deleteWorkspaceCheckpoints } from '@hooks/chat/runtime/effects/chatExecutionCheckpointEffects'
import { normalizeManualSessionTitle } from '@hooks/chat/runtime/hooks/useChat/pure'
import { deletePersistedChatSession } from '@hooks/chat/runtime/ipc/chatSessionIpcEffects'
import type { ChatSession, ChatSessionKind, ChatState } from '@hooks/chat/runtime/models/chatTypes'
import { collectSessionWorkspaceSnapshots } from '@hooks/chat/state/session/sessionBranches.pure'
import { clearPersistedSessionWorkspace } from '@hooks/workspace/sessionWorkspacePersistence'
import { readMessage } from '@/i18n'

import {
  pickNextActiveSessionIdAfterDelete,
  shouldCreateSessionAfterDelete,
} from '../../state/session/chatSessionDeleteActive.pure'
import {
  createFreshSession,
  getActiveSession,
  getMostRecentSessionByKind,
  sortSessions,
} from '../../state/session/chatSessionState'

type ChatSessionThinkingDepth = ChatSession['thinkingDepth']
type ChatSessionAutoMemoryEnabled = ChatSession['autoMemoryEnabled']
type ChatSessionAgentExperienceMode = ChatSession['agentExperienceMode']
type ChatSessionPermissionApprovalMode = ChatSession['permissionApprovalMode']
type ChatSessionRunProfile = ChatSession['runProfile']

interface UseChatSessionActionsOptions {
  locale: AppLocale
  setState: Dispatch<SetStateAction<ChatState>>
  stateRef: { current: ChatState }
  defaultThinkingDepth: ChatSessionThinkingDepth
  defaultAgentExperienceMode: ChatSessionAgentExperienceMode
  /**
   * 将某个 session 积压的后台事件全部 flush 到 UI。
   * 在 selectSession 切回时调用，重放切换期间缓存的 delta/event。
   */
  flushSessionCache: (sessionId: string) => void
  bumpConversationVersion: () => void
}

interface UseChatSessionActionsReturn {
  startNewChat: () => string
  startNewDevSession: () => string
  ensureSessionKind: (kind: ChatSessionKind) => void
  selectSession: (sessionId: string) => void
  setSessionThinkingDepth: (thinkingDepth: ChatSessionThinkingDepth) => void
  setSessionAutoMemoryEnabled: (enabled: ChatSessionAutoMemoryEnabled) => void
  setSessionAgentExperienceMode: (mode: ChatSessionAgentExperienceMode) => void
  setSessionPermissionApprovalMode: (mode: ChatSessionPermissionApprovalMode) => void
  setSessionToolSurfaceProfile: (profile: ToolSurfaceProfileId) => void
  setSessionRunProfile: (profile: ChatSessionRunProfile) => void
  setSessionModel: (model: string, defaultModel: string) => void
  setSessionModelSelection: (
    provider: ChatProviderId,
    model: string,
    defaultSelection: { provider: ChatProviderId; model: string }
  ) => void
  renameSession: (sessionId: string, title: string) => boolean
  deletingSessionId: Nullable<string>
  deleteSession: (sessionId: string) => Promise<void>
}

export function useChatSessionActions({
  locale,
  setState,
  stateRef,
  defaultThinkingDepth,
  defaultAgentExperienceMode,
  flushSessionCache,
  bumpConversationVersion,
}: UseChatSessionActionsOptions): UseChatSessionActionsReturn {
  const [deletingSessionId, setDeletingSessionId] = useState<Nullable<string>>(null)

  const startNewSession = useCallback(
    (kind: ChatSessionKind): string => {
      // 显式新建 session 应始终创建新工作上下文；原 session 的执行继续在后台跑。
      const nextSession = createFreshSession({
        kind,
        thinkingDepth: defaultThinkingDepth,
        agentExperienceMode: defaultAgentExperienceMode,
      })

      setState((prev) => ({
        sessions: sortSessions([nextSession, ...prev.sessions]),
        activeSessionId: nextSession.id,
      }))
      bumpConversationVersion()
      return nextSession.id
    },
    [bumpConversationVersion, defaultAgentExperienceMode, defaultThinkingDepth, setState]
  )

  const startNewChat = useCallback((): string => startNewSession('chat'), [startNewSession])

  const startNewDevSession = useCallback((): string => startNewSession('dev'), [startNewSession])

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
      const nextSession =
        existingSession ??
        createFreshSession({
          kind,
          thinkingDepth: defaultThinkingDepth,
          agentExperienceMode: defaultAgentExperienceMode,
        })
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
    [
      bumpConversationVersion,
      defaultAgentExperienceMode,
      defaultThinkingDepth,
      flushSessionCache,
      setState,
      stateRef,
    ]
  )

  const selectSession = useCallback(
    (sessionId: string): void => {
      if (sessionId === stateRef.current.activeSessionId) {
        return
      }

      // 切换 session：不 abort 后台 execution，直接切换 activeSessionId。
      // 切走时该 session 的新事件会进入 ChatStreamConsumer pending；
      // 切回来时 flushSessionCache 按 sequence 回放。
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

  const setSessionThinkingDepth = useCallback(
    (thinkingDepth: ChatSessionThinkingDepth): void => {
      setState((prev) => ({
        ...prev,
        sessions: prev.sessions.map((session) =>
          session.id === prev.activeSessionId && session.thinkingDepth !== thinkingDepth
            ? {
                ...session,
                thinkingDepth,
                updatedAt: Date.now(),
              }
            : session
        ),
      }))
    },
    [setState]
  )

  const setSessionAutoMemoryEnabled = useCallback(
    (autoMemoryEnabled: ChatSessionAutoMemoryEnabled): void => {
      setState((prev) => ({
        ...prev,
        sessions: prev.sessions.map((session) =>
          session.id === prev.activeSessionId && session.autoMemoryEnabled !== autoMemoryEnabled
            ? {
                ...session,
                autoMemoryEnabled,
                updatedAt: Date.now(),
              }
            : session
        ),
      }))
    },
    [setState]
  )

  const setSessionAgentExperienceMode = useCallback(
    (agentExperienceMode: AgentExperienceMode): void => {
      setState((prev) => ({
        ...prev,
        sessions: prev.sessions.map((session) =>
          session.id === prev.activeSessionId && session.agentExperienceMode !== agentExperienceMode
            ? {
                ...session,
                agentExperienceMode,
                updatedAt: Date.now(),
              }
            : session
        ),
      }))
    },
    [setState]
  )

  const setSessionPermissionApprovalMode = useCallback(
    (permissionApprovalMode: ChatSessionPermissionApprovalMode): void => {
      setState((prev) => ({
        ...prev,
        sessions: prev.sessions.map((session) =>
          session.id === prev.activeSessionId &&
          session.permissionApprovalMode !== permissionApprovalMode
            ? {
                ...session,
                permissionApprovalMode,
                updatedAt: Date.now(),
              }
            : session
        ),
      }))
    },
    [setState]
  )

  const setSessionToolSurfaceProfile = useCallback(
    (toolSurfaceProfile: ToolSurfaceProfileId): void => {
      setState((prev) => ({
        ...prev,
        sessions: prev.sessions.map((session) =>
          session.id === prev.activeSessionId && session.toolSurfaceProfile !== toolSurfaceProfile
            ? {
                ...session,
                toolSurfaceProfile,
                updatedAt: Date.now(),
              }
            : session
        ),
      }))
    },
    [setState]
  )

  const setSessionRunProfile = useCallback(
    (runProfile: ChatSessionRunProfile): void => {
      setState((prev) => ({
        ...prev,
        sessions: prev.sessions.map((session) =>
          session.id === prev.activeSessionId && session.runProfile !== runProfile
            ? {
                ...session,
                runProfile,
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
        sessions: prev.sessions.map((session) => {
          const shouldUpdateSession =
            session.id === prev.activeSessionId &&
            (isPresent(session.selectedProvider) || session.selectedModel !== nextSelectedModel)

          return shouldUpdateSession
            ? {
                ...session,
                selectedProvider: null,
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
        }),
      }))
    },
    [setState]
  )

  const setSessionModelSelection = useCallback(
    (
      provider: ChatProviderId,
      model: string,
      defaultSelection: { provider: ChatProviderId; model: string }
    ): void => {
      const normalizedModel = model.trim()
      const normalizedDefaultModel = defaultSelection.model.trim()
      const nextSelectedProvider =
        provider === defaultSelection.provider && normalizedModel === normalizedDefaultModel
          ? null
          : provider
      const nextSelectedModel =
        normalizedModel.isBlank ||
        (!nextSelectedProvider && normalizedModel === normalizedDefaultModel)
          ? ''
          : normalizedModel

      setState((prev) => ({
        ...prev,
        sessions: prev.sessions.map((session) =>
          session.id === prev.activeSessionId &&
          (session.selectedProvider !== nextSelectedProvider ||
            session.selectedModel !== nextSelectedModel)
            ? {
                ...session,
                selectedProvider: nextSelectedProvider,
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
    (sessionId: string, title: string): boolean => {
      const normalizedTitle = normalizeManualSessionTitle(title)
      if (!normalizedTitle) {
        return false
      }

      if (!stateRef.current.sessions.some((session) => session.id === sessionId)) {
        return false
      }

      setState((prev) => ({
        ...prev,
        sessions: prev.sessions.map((session) =>
          session.id === sessionId
            ? {
                ...session,
                title: normalizedTitle,
                titleManuallyEdited: true,
                updatedAt: Date.now(),
              }
            : session
        ),
      }))
      return true
    },
    [setState, stateRef]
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
      if (!isPresent(targetSession)) {
        return
      }

      setDeletingSessionId(sessionId)

      try {
        // 原地多根方案：删除会话前清理其所有分支/检查点的影子快照 ref（残留在用户仓库的私有 ref）。
        const evicted = collectSessionWorkspaceSnapshots(targetSession)
        if (!evicted.isEmpty) {
          await deleteWorkspaceCheckpoints(sessionId, evicted)
        }

        await deletePersistedChatSession(sessionId)

        const shouldRefreshConversation = stateRef.current.activeSessionId === sessionId

        setState((prev) => {
          const remainingSessions = prev.sessions.filter((session) => session.id !== sessionId)

          if (shouldCreateSessionAfterDelete(targetSession.kind, remainingSessions)) {
            const nextSession = createFreshSession({
              kind: targetSession.kind,
              thinkingDepth: defaultThinkingDepth,
              agentExperienceMode: defaultAgentExperienceMode,
            })
            return {
              sessions: sortSessions([nextSession, ...remainingSessions]),
              activeSessionId: nextSession.id,
            }
          }

          return {
            sessions: remainingSessions,
            activeSessionId:
              pickNextActiveSessionIdAfterDelete(
                targetSession,
                remainingSessions,
                prev.activeSessionId
              ) ?? remainingSessions[0]!.id,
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
      defaultAgentExperienceMode,
      defaultThinkingDepth,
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
    setSessionThinkingDepth,
    setSessionAutoMemoryEnabled,
    setSessionAgentExperienceMode,
    setSessionPermissionApprovalMode,
    setSessionToolSurfaceProfile,
    setSessionRunProfile,
    setSessionModel,
    setSessionModelSelection,
    renameSession,
    deletingSessionId,
    deleteSession,
  }
}
