import { type Dispatch, type SetStateAction, useCallback, useState } from 'react'

import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'
import { AppError } from '@velaros/core/error'
import type { AppLocale, ChatProviderId } from '@velaros/core/types'

import { deleteWorkspaceCheckpoints } from '@hooks/chat/runtime/effects/chatExecutionCheckpointEffects'
import { normalizeManualSessionTitle } from '@hooks/chat/runtime/hooks/useChat/pure'
import { deletePersistedChatSession } from '@hooks/chat/runtime/ipc/chatSessionIpcEffects'
import type { ChatSession, ChatSessionKind, ChatState } from '@hooks/chat/runtime/models/chatTypes'
import { collectSessionWorkspaceSnapshots } from '@hooks/chat/state/session/sessionWorkspaceSnapshots.pure'
import {
  syncBrowserWorkspaceForSelectedWorkspaceContext,
  syncSystemWorkspaceForSelectedWorkspaceContext,
  syncWorkspaceRootForSelectedWorkspaceContext,
} from '@hooks/workspace/sessionWorkspace/chatSessionWorkspaceBridge'
import {
  clearPersistedSessionWorkspace,
  loadPersistedSessionWorkspace,
  persistSessionWorkspace,
} from '@hooks/workspace/sessionWorkspacePersistence'
import {
  pickNextActiveSessionIdAfterDelete,
  shouldCreateSessionAfterDelete,
} from '@utils/chat/chatSessionDelete.utils'
import { readMessage } from '@/i18n'
import { rendererIpc } from '@/ipc'

import {
  canSelectSessionWorkspaceContext,
  createFolderMemberSession,
  createFreshFolder,
  getActiveFolder,
  getActiveSession,
  selectFolderMemberSession,
  selectOrCreateFolderMemberSession,
  sortSessions,
  updateSession,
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
  flushSessionCache: (sessionId: string, workspaceContextId?: LooseOptional<string>) => void
  bumpConversationVersion: () => void
}

export interface UseChatSessionActionsReturn {
  startNewChat: () => string
  startNewDevSession: () => string
  ensureSessionKind: (kind: ChatSessionKind) => void
  selectSession: (sessionId: string, workspaceContextId?: LooseOptional<string>) => void
  selectActiveSessionWorkspaceContext: (contextId: string) => boolean
  selectOrCreateActiveSessionProjectWorkspaceContext: (projectRef: string) => boolean
  selectOrCreateActiveSessionBrowserWorkspaceContext: (
    url?: LooseOptional<string>,
    contextId?: LooseOptional<string>
  ) => boolean
  selectOrCreateActiveSessionSystemWorkspaceContext: () => boolean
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
      // 显式「新建」= 新建一个 folder（目录）+ 一个默认 system 成员会话。
      const { folder, session } = createFreshFolder({ kind })
      setState((prev) => ({
        ...prev,
        folders: [folder, ...prev.folders],
        sessions: sortSessions([session, ...prev.sessions]),
        activeFolderId: folder.id,
      }))
      bumpConversationVersion()
      return folder.id
    },
    [bumpConversationVersion, setState]
  )

  const startNewChat = useCallback((): string => startNewSession('chat'), [startNewSession])

  const startNewDevSession = useCallback((): string => startNewSession('dev'), [startNewSession])

  const ensureSessionKind = useCallback(
    (kind: ChatSessionKind): void => {
      const currentState = stateRef.current
      if (toNullable(getActiveFolder(currentState))?.kind === kind) return

      // 切换 folder 类型时：后台 execution 继续运行（不 abort），切回时 flushSessionCache 回放积压事件。
      const existingFolder = currentState.folders.find((folder) => folder.kind === kind)
      if (existingFolder) {
        setState((prev) => ({ ...prev, activeFolderId: existingFolder.id }))
        bumpConversationVersion()
        flushSessionCache(existingFolder.activeMemberSessionId)
        return
      }

      const { folder, session } = createFreshFolder({ kind })
      setState((prev) => {
        const inState = prev.folders.find((entry) => entry.kind === kind)
        if (inState) return { ...prev, activeFolderId: inState.id }
        return {
          ...prev,
          folders: [folder, ...prev.folders],
          sessions: sortSessions([session, ...prev.sessions]),
          activeFolderId: folder.id,
        }
      })
      bumpConversationVersion()
      flushSessionCache(session.id)
    },
    [bumpConversationVersion, flushSessionCache, setState, stateRef]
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
      flushSessionCache(sessionId, normalizedWorkspaceContextId)
      if (targetContext) {
        if (targetContext.space === WorkspaceSpaceKind.System) {
          void syncSystemWorkspaceForSelectedWorkspaceContext(sessionId, rendererIpc.workspace)
        } else if (targetContext.space === WorkspaceSpaceKind.Browser) {
          void syncBrowserWorkspaceForSelectedWorkspaceContext(
            sessionId,
            targetContext.browserSiteUrl,
            rendererIpc.workspace
          )
        } else {
          void syncWorkspaceRootForSelectedWorkspaceContext(
            sessionId,
            targetContext.rootPath,
            rendererIpc.workspace
          )
        }
      }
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
            ? selectOrCreateSessionProjectWorkspaceContext(session, normalizedProjectRef)
            : session
        ),
      }))
      bumpConversationVersion()
      return true
    },
    [bumpConversationVersion, persistProjectBindingWorkspace, setState, stateRef]
  )

  // contextId 现在就是「成员会话 id」（成员即工作区会话）。
  const selectActiveSessionWorkspaceContext = useCallback(
    (contextId: string): boolean => {
      const normalizedId = contextId.trim()
      if (!normalizedId) return false
      const target = stateRef.current.sessions.find((session) => session.id === normalizedId)
      if (!target) return false

      setState((prev) => selectFolderMemberSession(prev, normalizedId))
      bumpConversationVersion()
      flushSessionCache(normalizedId)
      if (target.space === WorkspaceSpaceKind.System) {
        void syncSystemWorkspaceForSelectedWorkspaceContext(target.folderId, rendererIpc.workspace)
      } else if (target.space === WorkspaceSpaceKind.Browser) {
        void syncBrowserWorkspaceForSelectedWorkspaceContext(
          target.folderId,
          target.browserSiteUrl,
          rendererIpc.workspace
        )
      } else {
        void syncWorkspaceRootForSelectedWorkspaceContext(
          target.folderId,
          target.rootPath,
          rendererIpc.workspace
        )
      }
      return true
    },
    [bumpConversationVersion, flushSessionCache, setState, stateRef]
  )

  const selectOrCreateActiveSessionProjectWorkspaceContext = useCallback(
    (projectRef: string): boolean => {
      const normalizedProjectRef = projectRef.trim()
      if (!normalizedProjectRef) return false
      const folder = toNullable(getActiveFolder(stateRef.current))
      if (!folder || !canSelectSessionWorkspaceContext(folder.id)) return false

      const existing = stateRef.current.sessions.find(
        (session) =>
          session.folderId === folder.id &&
          session.space === WorkspaceSpaceKind.Project &&
          session.rootPath?.trim() === normalizedProjectRef
      )
      persistProjectBindingWorkspace(folder.id, normalizedProjectRef)
      setState((prev) =>
        selectOrCreateFolderMemberSession(prev, folder.id, {
          space: WorkspaceSpaceKind.Project,
          projectRef: normalizedProjectRef,
        })
      )
      bumpConversationVersion()
      if (existing) flushSessionCache(existing.id)
      return true
    },
    [bumpConversationVersion, flushSessionCache, persistProjectBindingWorkspace, setState, stateRef]
  )

  const selectOrCreateActiveSessionBrowserWorkspaceContext = useCallback(
    (url?: LooseOptional<string>, contextId?: LooseOptional<string>): boolean => {
      const folder = toNullable(getActiveFolder(stateRef.current))
      if (!folder || !canSelectSessionWorkspaceContext(folder.id)) return false
      const normalizedContextId = contextId?.trim()
      const targetMember = normalizedContextId
        ? stateRef.current.sessions.find(
            (session) =>
              session.id === normalizedContextId &&
              session.folderId === folder.id &&
              session.space === WorkspaceSpaceKind.Browser
          )
        : null

      setState((prev) =>
        targetMember
          ? selectFolderMemberSession(prev, targetMember.id)
          : selectOrCreateFolderMemberSession(prev, folder.id, {
              space: WorkspaceSpaceKind.Browser,
              browserSiteUrl: url,
            })
      )
      bumpConversationVersion()
      if (targetMember) {
        flushSessionCache(targetMember.id)
        if (targetMember.browserSiteUrl) {
          void syncBrowserWorkspaceForSelectedWorkspaceContext(
            folder.id,
            targetMember.browserSiteUrl,
            rendererIpc.workspace
          )
        }
      }
      return true
    },
    [bumpConversationVersion, flushSessionCache, setState, stateRef]
  )

  const selectOrCreateActiveSessionSystemWorkspaceContext = useCallback((): boolean => {
    const folder = toNullable(getActiveFolder(stateRef.current))
    if (!folder || !canSelectSessionWorkspaceContext(folder.id)) return false
    const existing = stateRef.current.sessions.find(
      (session) =>
        session.folderId === folder.id && session.space === WorkspaceSpaceKind.System
    )
    setState((prev) =>
      selectOrCreateFolderMemberSession(prev, folder.id, { space: WorkspaceSpaceKind.System })
    )
    bumpConversationVersion()
    if (existing) flushSessionCache(existing.id)
    return true
  }, [bumpConversationVersion, flushSessionCache, setState, stateRef])

  const setSessionGoalMode = useCallback(
    (goalMode: ChatSessionGoalMode): void => {
      setState((prev) => ({
        ...prev,
        sessions: prev.sessions.map((session) =>
          session.id === prev.activeSessionId && session.goalMode !== goalMode
            ? updateSessionWorkspaceContext(
                session,
                session.activeWorkspaceContextId,
                (contextSession) => ({
                  ...contextSession,
                  goalMode,
                  updatedAt: Date.now(),
                })
              )
            : session
        ),
      }))
    },
    [setState]
  )

  const setSessionPureChatMode = useCallback(
    (pureChatMode: ChatSessionPureChatMode): void => {
      // pureChatMode 与 space 正交：只切换当前工作区的纯聊天开关，不再切换/改写 space。
      // 切换工作区由 selectOrCreate*WorkspaceContext 系列独立负责。
      setState((prev) => ({
        ...prev,
        sessions: prev.sessions.map((session) =>
          session.id === prev.activeSessionId && session.pureChatMode !== pureChatMode
            ? updateSessionWorkspaceContext(
                session,
                session.activeWorkspaceContextId,
                (contextSession) => ({
                  ...contextSession,
                  pureChatMode,
                  updatedAt: Date.now(),
                })
              )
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
            ? updateSessionWorkspaceContext(
                session,
                session.activeWorkspaceContextId,
                (contextSession) => ({
                  ...contextSession,
                  selectedProvider: null,
                  selectedModel: nextSelectedModel,
                  contextView: null,
                  contextViewStore: {
                    ...contextSession.contextViewStore,
                    activeViewId: null,
                    views: [],
                  },
                  updatedAt: Date.now(),
                })
              )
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
            ? updateSessionWorkspaceContext(
                session,
                session.activeWorkspaceContextId,
                (contextSession) => ({
                  ...contextSession,
                  selectedProvider: nextSelectedProvider,
                  selectedModel: nextSelectedModel,
                  contextView: null,
                  contextViewStore: {
                    ...contextSession.contextViewStore,
                    activeViewId: null,
                    views: [],
                  },
                  updatedAt: Date.now(),
                })
              )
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
    selectOrCreateActiveSessionBrowserWorkspaceContext,
    selectOrCreateActiveSessionSystemWorkspaceContext,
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
