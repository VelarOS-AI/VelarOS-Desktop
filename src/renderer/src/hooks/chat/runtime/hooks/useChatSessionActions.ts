import { type Dispatch, type SetStateAction, useCallback, useState } from 'react'

import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'
import { AppError } from '@velaros/core/error'
import { Result } from '@velaros/core/result'
import type { AppLocale, ChatProviderId } from '@velaros/core/types'

import { getWorkspaceLabel } from '@components/business/workspace/workspaceSessionControl.shared'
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
import { readMessage } from '@/i18n'
import { rendererIpc } from '@/ipc'

import {
  canSelectSessionWorkspaceContext,
  createFreshFolder,
  getActiveFolder,
  getActiveSession,
  reorderSidebarFolders,
  selectFolderMemberSession,
  selectOrCreateFolderMemberSession,
  setSidebarFolderPinned,
  sortSessions,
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
  selectSession: (sessionId: string, memberSessionId?: LooseOptional<string>) => void
  selectActiveSessionWorkspaceContext: (contextId: string) => boolean
  selectOrCreateActiveSessionProjectWorkspaceContext: (projectRef: string) => boolean
  selectOrCreateActiveSessionBrowserWorkspaceContext: (
    url?: LooseOptional<string>,
    contextId?: LooseOptional<string>
  ) => boolean
  selectOrCreateActiveSessionSystemWorkspaceContext: () => boolean
  addWorkspaceToFolder: (
    folderId: string,
    space: WorkspaceSpaceKind,
    options?: { projectRef?: LooseOptional<string> }
  ) => Promise<boolean>
  bindActiveSessionProject: (projectRef: string) => boolean
  reorderSidebarFolders: (orderedFolderIds: readonly string[]) => void
  setSidebarFolderPinned: (folderId: string, pinned: boolean) => void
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

  // 工作区基础名（本地化）：系统/浏览器用分类名，项目用 repo 名；去重编号由 state 原语负责。
  const resolveWorkspaceBaseTitle = useCallback(
    (space: WorkspaceSpaceKind, projectRef?: LooseOptional<string>): string => {
      if (space === WorkspaceSpaceKind.Project) {
        const ref = toNullable(projectRef?.trim())
        return ref ? getWorkspaceLabel(ref) : readMessage(locale, 'workspace.projectRoot')
      }
      if (space === WorkspaceSpaceKind.Browser) return readMessage(locale, 'workspace.browserSite')
      return readMessage(locale, 'workspace.systemRoot')
    },
    [locale]
  )

  const startNewSession = useCallback(
    (kind: ChatSessionKind): string => {
      // 显式「新建」= 新建一个 folder（目录）+ 一个默认 system 成员会话。
      // 成员（工作区）保留自己的身份名（系统工作区）；对话名由 folder 层按消息派生（空→新会话）。
      const { folder, session } = createFreshFolder({
        kind,
        title: resolveWorkspaceBaseTitle(WorkspaceSpaceKind.System),
      })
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

      // 成员（工作区）保留自己的身份名（系统工作区）；对话名由 folder 层按消息派生（空→新会话）。
      const { folder, session } = createFreshFolder({
        kind,
        title: resolveWorkspaceBaseTitle(WorkspaceSpaceKind.System),
      })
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

  // sessionId 现在是 folder id；memberSessionId 是成员会话 id（成员即工作区）。
  const selectSession = useCallback(
    (sessionId: string, memberSessionId?: LooseOptional<string>): void => {
      const state = stateRef.current
      const memberId = memberSessionId?.trim()

      if (memberId) {
        const target = state.sessions.find((session) => session.id === memberId)
        if (!target) return
        const folder = state.folders.find((entry) => entry.id === target.folderId)
        if (state.activeFolderId === target.folderId && folder?.activeMemberSessionId === memberId)
          return
        setState((prev) => selectFolderMemberSession(prev, memberId))
        bumpConversationVersion()
        flushSessionCache(memberId)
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
        return
      }

      // 只给 folder：激活该 folder（成员保持其活跃成员）。
      if (state.activeFolderId === sessionId) return
      const folder = state.folders.find((entry) => entry.id === sessionId)
      if (!folder) return
      setState((prev) => ({ ...prev, activeFolderId: sessionId }))
      bumpConversationVersion()
      flushSessionCache(folder.activeMemberSessionId)
    },
    [bumpConversationVersion, flushSessionCache, setState, stateRef]
  )

  const bindActiveSessionProject = useCallback(
    (projectRef: string): boolean => {
      const normalizedProjectRef = projectRef.trim()
      if (!normalizedProjectRef) return false
      const folder = toNullable(getActiveFolder(stateRef.current))
      if (!folder) return false

      persistProjectBindingWorkspace(folder.id, normalizedProjectRef)
      setState((prev) =>
        selectOrCreateFolderMemberSession(prev, folder.id, {
          space: WorkspaceSpaceKind.Project,
          projectRef: normalizedProjectRef,
          title: resolveWorkspaceBaseTitle(WorkspaceSpaceKind.Project, normalizedProjectRef),
        })
      )
      bumpConversationVersion()
      return true
    },
    [bumpConversationVersion, persistProjectBindingWorkspace, setState, stateRef]
  )

  const reorderSidebarFolderGroups = useCallback(
    (orderedFolderIds: readonly string[]): void => {
      setState((prev) => reorderSidebarFolders(prev, orderedFolderIds))
    },
    [setState]
  )

  const setSidebarFolderPinnedState = useCallback(
    (folderId: string, pinned: boolean): void => {
      setState((prev) => setSidebarFolderPinned(prev, folderId, pinned))
    },
    [setState]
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
          title: resolveWorkspaceBaseTitle(WorkspaceSpaceKind.Project, normalizedProjectRef),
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
              title: resolveWorkspaceBaseTitle(WorkspaceSpaceKind.Browser),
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
      selectOrCreateFolderMemberSession(prev, folder.id, {
        space: WorkspaceSpaceKind.System,
        title: resolveWorkspaceBaseTitle(WorkspaceSpaceKind.System),
      })
    )
    bumpConversationVersion()
    if (existing) flushSessionCache(existing.id)
    return true
  }, [bumpConversationVersion, flushSessionCache, setState, stateRef])

  /**
   * 在指定 folder（不必是当前活跃 folder）上新增一个工作区成员并切过去：原子地激活该 folder +
   * selectOrCreate 成员，再触发对应工作区同步。项目工作区先选目录并挂载根。供侧边栏 folder「+」用。
   */
  const addWorkspaceToFolder = useCallback(
    async (
      folderId: string,
      space: WorkspaceSpaceKind,
      options?: { projectRef?: LooseOptional<string> }
    ): Promise<boolean> => {
      const folder = stateRef.current.folders.find((entry) => entry.id === folderId)
      if (!folder || !canSelectSessionWorkspaceContext(folderId)) return false

      let projectRef: Nullable<string> = toNullable(options?.projectRef?.trim())
      if (space === WorkspaceSpaceKind.Project && !projectRef) {
        projectRef = toNullable(Result.unwrap(await rendererIpc.workspace.pickDirectory()))?.trim() ?? null
        if (!projectRef) return false
      }

      let memberId = ''
      setState((prev) => {
        const activated =
          prev.activeFolderId === folderId ? prev : { ...prev, activeFolderId: folderId }
        const next = selectOrCreateFolderMemberSession(activated, folderId, {
          space,
          projectRef,
          title: resolveWorkspaceBaseTitle(space, projectRef),
          // 系统工作区无区分键：强制新建以支持一个 folder 内多个系统工作区。
          forceNew: space === WorkspaceSpaceKind.System,
        })
        memberId = toNullable(getActiveSession(next))?.id ?? ''
        return next
      })
      bumpConversationVersion()
      if (!memberId) return false
      flushSessionCache(memberId)

      if (space === WorkspaceSpaceKind.Project && projectRef) {
        try {
          Result.unwrap(await rendererIpc.workspace.addWorkspaceRoot(memberId, projectRef))
        } catch {
          // 挂载失败不阻断工作区切换：保持已创建的成员，用户可重试。
        }
        void syncWorkspaceRootForSelectedWorkspaceContext(folderId, projectRef, rendererIpc.workspace)
      } else if (space === WorkspaceSpaceKind.Browser) {
        void syncBrowserWorkspaceForSelectedWorkspaceContext(folderId, null, rendererIpc.workspace)
      } else {
        void syncSystemWorkspaceForSelectedWorkspaceContext(folderId, rendererIpc.workspace)
      }
      return true
    },
    [bumpConversationVersion, flushSessionCache, setState, stateRef]
  )

  const setSessionGoalMode = useCallback(
    (goalMode: ChatSessionGoalMode): void => {
      setState((prev) => {
        const activeId = toNullable(getActiveSession(prev))?.id
        return {
          ...prev,
          sessions: prev.sessions.map((session) =>
            session.id === activeId && session.goalMode !== goalMode
              ? { ...session, goalMode, updatedAt: Date.now() }
              : session
          ),
        }
      })
    },
    [setState]
  )

  const setSessionPureChatMode = useCallback(
    (pureChatMode: ChatSessionPureChatMode): void => {
      // pureChatMode 与 space 正交：只切换当前成员会话的纯聊天开关，不改 space。
      setState((prev) => {
        const activeId = toNullable(getActiveSession(prev))?.id
        return {
          ...prev,
          sessions: prev.sessions.map((session) =>
            session.id === activeId && session.pureChatMode !== pureChatMode
              ? { ...session, pureChatMode, updatedAt: Date.now() }
              : session
          ),
        }
      })
    },
    [setState]
  )

  const setSessionModel = useCallback(
    (model: string, defaultModel: string): void => {
      const normalizedModel = model.trim()
      const normalizedDefaultModel = defaultModel.trim()
      const nextSelectedModel =
        normalizedModel.isBlank || normalizedModel === normalizedDefaultModel ? '' : normalizedModel

      setState((prev) => {
        const activeId = toNullable(getActiveSession(prev))?.id
        return {
          ...prev,
          sessions: prev.sessions.map((session) => {
            const shouldUpdateSession =
              session.id === activeId &&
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
        }
      })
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

      setState((prev) => {
        const activeId = toNullable(getActiveSession(prev))?.id
        return {
          ...prev,
          sessions: prev.sessions.map((session) =>
            session.id === activeId &&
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
        }
      })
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

  // sessionId = folder id（侧边栏删除一段对话 = 删整个 folder 及其全部成员会话）。
  const deleteSession = useCallback(
    async (sessionId: string): Promise<void> => {
      const currentState = stateRef.current
      const targetFolder = currentState.folders.find((folder) => folder.id === sessionId)
      if (!targetFolder) return
      const folderMembers = currentState.sessions.filter((session) => session.folderId === sessionId)
      if (folderMembers.some((member) => member.isStreaming)) {
        throw new AppError('VALIDATION', readMessage(locale, 'sidebar.deleteWhileStreaming'))
      }
      if (deletingSessionId) {
        throw new AppError('VALIDATION', readMessage(locale, 'sidebar.deleteAlreadyInProgress'))
      }

      setDeletingSessionId(sessionId)

      try {
        // 新模型：磁盘按成员会话 id 存储（没有 folder 条目）。按成员逐个清理，且容错——
        // 某成员未落盘/删除失败不应阻断整段对话的删除（否则会出现「文件夹没法删除」）。
        for (const member of folderMembers) {
          const evicted = collectSessionWorkspaceSnapshots(member)
          if (!evicted.isEmpty) {
            await deleteWorkspaceCheckpoints(member.id, evicted).catch(() => undefined)
          }
          await deletePersistedChatSession(member.id).catch(() => undefined)
          clearPersistedSessionWorkspace(member.id)
        }

        const shouldRefreshConversation = stateRef.current.activeFolderId === sessionId

        setState((prev) => {
          const remainingFolders = prev.folders.filter((folder) => folder.id !== sessionId)
          const remainingSessions = prev.sessions.filter((session) => session.folderId !== sessionId)

          // 删到空就保持空（不再自动补建一段对话）：右侧由 useChat 的占位会话渲染欢迎页，
          // 用户输入/发送时再实体化为真实对话。
          if (remainingFolders.isEmpty) return { folders: [], sessions: [], activeFolderId: '' }

          return {
            ...prev,
            folders: remainingFolders,
            sessions: remainingSessions,
            activeFolderId:
              prev.activeFolderId === sessionId ? remainingFolders[0]!.id : prev.activeFolderId,
          }
        })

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
    addWorkspaceToFolder,
    bindActiveSessionProject,
    reorderSidebarFolders: reorderSidebarFolderGroups,
    setSidebarFolderPinned: setSidebarFolderPinnedState,
    setSessionGoalMode,
    setSessionPureChatMode,
    setSessionModel,
    setSessionModelSelection,
    renameSession,
    deletingSessionId,
    deleteSession,
  }
}
