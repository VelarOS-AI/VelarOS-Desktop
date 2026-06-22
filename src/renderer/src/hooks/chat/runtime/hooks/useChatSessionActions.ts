import { type Dispatch, type SetStateAction, useCallback, useState } from 'react'

import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'
import { AppError } from '@velaros/core/error'
import type { AppLocale, ChatProviderId } from '@velaros/core/types'

import { deleteWorkspaceCheckpoints } from '@hooks/chat/runtime/effects/chatExecutionCheckpointEffects'
import { normalizeManualSessionTitle } from '@hooks/chat/runtime/hooks/useChat/pure'
import { deletePersistedChatSession } from '@hooks/chat/runtime/ipc/chatSessionIpcEffects'
import type { ChatSession, ChatSessionKind, ChatState } from '@hooks/chat/runtime/models/chatTypes'
import { collectSessionWorkspaceSnapshots } from '@hooks/chat/state/session/sessionBranches.pure'
import {
  clearPersistedSessionWorkspace,
  loadPersistedSessionWorkspace,
  persistSessionWorkspace,
} from '@hooks/workspace/sessionWorkspacePersistence'
import { syncWorkspaceRootForSelectedWorkspaceContext } from '@hooks/workspace/sessionWorkspace/chatSessionWorkspaceBridge'
import {
  pickNextActiveSessionIdAfterDelete,
  shouldCreateSessionAfterDelete,
} from '@utils/chat/chatSessionDelete.utils'
import { readMessage } from '@/i18n'
import { rendererIpc } from '@/ipc'

import {
  canSelectSessionWorkspaceContext,
  createFreshSession,
  getActiveSession,
  getMostRecentSessionByKind,
  selectOrCreateSessionProjectWorkspaceContext,
  selectSessionWorkspaceContext,
  sortSessions,
  syncSessionActiveWorkspaceContext,
} from '../../state/session/chatSessionState'

type ChatSessionGoalMode = ChatSession['goalMode']
type ChatSessionPureChatMode = ChatSession['pureChatMode']

interface UseChatSessionActionsOptions {
  locale: AppLocale
  setState: Dispatch<SetStateAction<ChatState>>
  stateRef: { current: ChatState }
  /**
   * 将某个 session 积压的后台事件全部 flush 到 UI。
   * 在 selectSession 切回时调用，重放切换期间缓存的 delta/event。
   */
  flushSessionCache: (sessionId: string) => void
  bumpConversationVersion: () => void
}

export interface UseChatSessionActionsReturn {
  startNewChat: () => string
  startNewDevSession: () => string
  ensureSessionKind: (kind: ChatSessionKind) => void
  selectSession: (sessionId: string, workspaceContextId?: LooseOptional<string>) => void
  selectActiveSessionWorkspaceContext: (contextId: string) => boolean
  selectOrCreateActiveSessionProjectWorkspaceContext: (projectRef: string) => boolean
  bindActiveSessionProject: (projectRef: string) => boolean
  setSessionGoalMode: (enabled: ChatSessionGoalMode) => void
  setSessionPureChatMode: (enabled: ChatSessionPureChatMode) => void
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
  flushSessionCache,
  bumpConversationVersion,
}: UseChatSessionActionsOptions): UseChatSessionActionsReturn {
  const [deletingSessionId, setDeletingSessionId] = useState<Nullable<string>>(null)

  const persistProjectBindingWorkspace = useCallback((sessionId: string, projectRef: string): void => {
    const previous = loadPersistedSessionWorkspace(sessionId)
    persistSessionWorkspace(sessionId, {
      ...previous,
      roots: [projectRef, ...previous.roots.filter((root) => root !== projectRef)],
      activeRoot: projectRef,
      browserSiteUrl: null,
    })
  }, [])

  const startNewSession = useCallback(
    (kind: ChatSessionKind): string => {
      // 显式新建 session 应始终创建新工作上下文；原 session 的执行继续在后台跑。
      const nextSession = createFreshSession({
        kind,
      })

      setState((prev) => ({
        sessions: sortSessions([nextSession, ...prev.sessions]),
        activeSessionId: nextSession.id,
      }))
      bumpConversationVersion()
      return nextSession.id
    },
    [bumpConversationVersion, setState]
  )

  const startNewChat = useCallback((): string => startNewSession('chat'), [startNewSession])

  const startNewDevSession = useCallback((): string => startNewSession('dev'), [startNewSession])

  const ensureSessionKind = useCallback(
    (kind: ChatSessionKind): void => {
      const currentState = stateRef.current
      if (getActiveSession(currentState).kind === kind) return

      // 切换 session 类型时：后台 execution 继续运行（不 abort），
      // 切回时 flushSessionCache 会自动回放积压事件。
      // 流式状态仍留在全局 store，让事件继续被路由到缓存。

      const existingSession = getMostRecentSessionByKind(currentState, kind)
      const nextSession =
        existingSession ??
        createFreshSession({
          kind,
        })
      const nextSessionId = nextSession.id

      setState((prev) => {
        const existingSessionInState = getMostRecentSessionByKind(prev, kind)
        if (existingSessionInState) return {
            ...prev,
            activeSessionId: existingSessionInState.id,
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
      flushSessionCache,
      setState,
      stateRef,
    ]
  )

  const selectSession = useCallback(
    (sessionId: string, workspaceContextId?: LooseOptional<string>): void => {
      const normalizedWorkspaceContextId = workspaceContextId?.trim()
      if (
        sessionId === stateRef.current.activeSessionId &&
        (!normalizedWorkspaceContextId ||
          normalizedWorkspaceContextId === getActiveSession(stateRef.current).activeWorkspaceContextId)
      ) return
      const targetSession = stateRef.current.sessions.find((session) => session.id === sessionId)
      const targetContext = normalizedWorkspaceContextId
        ? targetSession?.workspaceContexts.find(
            (context) => context.id === normalizedWorkspaceContextId
          )
        : null

      // 切换 session：不 abort 后台 execution，直接切换 activeSessionId。
      // 切走时该 session 的新事件会进入 ChatStreamConsumer pending；
      // 切回来时 flushSessionCache 按 sequence 回放。
      setState((prev) => {
        if (!prev.sessions.some((session) => session.id === sessionId)) return prev

        return {
          ...prev,
          activeSessionId: sessionId,
          sessions: prev.sessions.map((session) => {
            if (session.id !== sessionId || !normalizedWorkspaceContextId) return session

            const contextExists = session.workspaceContexts.some(
              (context) => context.id === normalizedWorkspaceContextId
            )
            return contextExists
              ? selectSessionWorkspaceContext(session, normalizedWorkspaceContextId)
              : session
          }),
        }
      })
      bumpConversationVersion()

      // flush 目标 session 切换期间积压的后台事件
      flushSessionCache(sessionId)
      if (targetContext)
        void syncWorkspaceRootForSelectedWorkspaceContext(
          sessionId,
          targetContext?.rootPath,
          rendererIpc.workspace
        )
    },
    [bumpConversationVersion, flushSessionCache, setState, stateRef]
  )

  const bindActiveSessionProject = useCallback(
    (projectRef: string): boolean => {
      const normalizedProjectRef = projectRef.trim()
      if (!normalizedProjectRef) return false

      const current = getActiveSession(stateRef.current)
      if (current.projectRef && current.projectRef !== normalizedProjectRef) return false

      persistProjectBindingWorkspace(current.id, normalizedProjectRef)
      setState((prev) => ({
        ...prev,
        sessions: prev.sessions.map((session) =>
          session.id === prev.activeSessionId
            ? syncSessionActiveWorkspaceContext({
                ...session,
                projectRef: normalizedProjectRef,
                space: WorkspaceSpaceKind.Project,
                pureChatMode: false,
                workspaceVersion: session.workspaceVersion + 1,
                updatedAt: Date.now(),
              })
            : session
        ),
      }))
      bumpConversationVersion()
      return true
    },
    [bumpConversationVersion, persistProjectBindingWorkspace, setState, stateRef]
  )

  const selectActiveSessionWorkspaceContext = useCallback(
    (contextId: string): boolean => {
      const current = getActiveSession(stateRef.current)
      const normalizedContextId = contextId.trim()
      if (!normalizedContextId) return false
      if (!canSelectSessionWorkspaceContext(current)) return false
      const targetContext = current.workspaceContexts.find(
        (context) => context.id === normalizedContextId
      )
      if (!targetContext) return false

      setState((prev) => ({
        ...prev,
        sessions: prev.sessions.map((session) =>
          session.id === prev.activeSessionId
            ? selectSessionWorkspaceContext(session, normalizedContextId)
            : session
        ),
      }))
      bumpConversationVersion()
      void syncWorkspaceRootForSelectedWorkspaceContext(
        current.id,
        targetContext?.rootPath,
        rendererIpc.workspace
      )
      return true
    },
    [bumpConversationVersion, setState, stateRef]
  )

  const selectOrCreateActiveSessionProjectWorkspaceContext = useCallback(
    (projectRef: string): boolean => {
      const normalizedProjectRef = projectRef.trim()
      if (!normalizedProjectRef) return false

      const current = getActiveSession(stateRef.current)
      if (!canSelectSessionWorkspaceContext(current)) return false
      persistProjectBindingWorkspace(current.id, normalizedProjectRef)
      setState((prev) => ({
        ...prev,
        sessions: prev.sessions.map((session) =>
          session.id === prev.activeSessionId
            ? {
                ...selectOrCreateSessionProjectWorkspaceContext(session, normalizedProjectRef),
                workspaceVersion: session.workspaceVersion + 1,
                updatedAt: Date.now(),
              }
            : session
        ),
      }))
      bumpConversationVersion()
      return true
    },
    [bumpConversationVersion, persistProjectBindingWorkspace, setState, stateRef]
  )

  const setSessionGoalMode = useCallback(
    (goalMode: ChatSessionGoalMode): void => {
      setState((prev) => ({
        ...prev,
        sessions: prev.sessions.map((session) =>
          session.id === prev.activeSessionId && session.goalMode !== goalMode
            ? {
                ...session,
                goalMode,
                updatedAt: Date.now(),
              }
            : session
        ),
      }))
    },
    [setState]
  )

  const setSessionPureChatMode = useCallback(
    (pureChatMode: ChatSessionPureChatMode): void => {
      const space = pureChatMode ? WorkspaceSpaceKind.System : WorkspaceSpaceKind.Project
      setState((prev) => ({
        ...prev,
        sessions: prev.sessions.map((session) =>
          session.id === prev.activeSessionId &&
          (session.pureChatMode !== pureChatMode || session.space !== space)
            ? {
                ...session,
                goalMode: pureChatMode ? false : session.goalMode,
                space,
                pureChatMode,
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
      if (!normalizedTitle) return false

      if (!stateRef.current.sessions.some((session) => session.id === sessionId)) return false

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

      if (!currentState.sessions.some((session) => session.id === sessionId)) return
      if (!isPresent(targetSession)) return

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
    selectActiveSessionWorkspaceContext,
    selectOrCreateActiveSessionProjectWorkspaceContext,
    bindActiveSessionProject,
    setSessionGoalMode,
    setSessionPureChatMode,
    setSessionModel,
    setSessionModelSelection,
    renameSession,
    deletingSessionId,
    deleteSession,
  }
}
