import { useCallback, useState } from 'react'

import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'
import { AppError } from '@velaros/core/error'
import { Result } from '@velaros/core/result'
import type { AppLocale, ChatProviderId } from '@velaros/core/types'

import { getWorkspaceLabel } from '@components/business/workspace/workspaceSessionControl.shared'
import { deleteWorkspaceCheckpoints } from '@hooks/chat/runtime/effects/chatExecutionCheckpointEffects'
import { normalizeManualSessionTitle } from '@hooks/chat/runtime/hooks/useChat/pure'
import { deletePersistedChatSession } from '@hooks/chat/runtime/ipc/chatSessionIpcEffects'
import { isWorkspaceSessionRenameAllowed } from '@hooks/chat/runtime/models/chatSessionRenamePolicy'
import { chatStore, getChatState, setChatState } from '@hooks/chat/runtime/models/chatStore'
import type {
  ChatFolderSurfaceScope,
  ChatSession,
  ChatSessionKind,
  ChatState,
} from '@hooks/chat/runtime/models/chatTypes'
import { saveFolderRegistryToDiskSync } from '@hooks/chat/state/session/chatSessionDiskIO'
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

import type { SidebarFolderMemberMoveRequest } from '../../state/session/chatSessionState'
import {
  archiveFolderInChatState,
  canSelectSessionWorkspaceContext,
  createEmptyFolderInChatState,
  createFreshFolder,
  deleteFolderFromChatState,
  getActiveFolder,
  getActiveSession,
  getChatFolderSurfaceActiveKey,
  isGlobalSessionKindFolder,
  moveSidebarFolderMember,
  reorderSidebarFolders,
  resolveFolderMemberSessionIdForKind,
  selectFolderMemberSession,
  selectOrCreateFolderMemberSession,
  selectOrCreateFolderMemoryMember,
  setSidebarFolderMemberPinned,
  setSidebarFolderPinned,
  sortSessions,
  unarchiveFolderInChatState,
} from '../../state/session/chatSessionState'

import type { StartNewChatOptions } from './useChat/chatContext'

type ChatSessionGoalMode = ChatSession['goalMode']
type ChatSessionPureChatMode = ChatSession['pureChatMode']

function areChatFolderSurfaceScopesEqual(
  left: LooseOptional<ChatFolderSurfaceScope>,
  right: LooseOptional<ChatFolderSurfaceScope>
): boolean {
  const normalizedLeft = toNullable(left)
  const normalizedRight = toNullable(right)
  if (!normalizedLeft || !normalizedRight) return false

  return (
    normalizedLeft.surface === normalizedRight.surface &&
    normalizedLeft.projectRoot === normalizedRight.projectRoot
  )
}

function chatSessionHasNoConversation(session: ChatSession): boolean {
  return session.messages.isEmpty && (session.messagePaging?.totalCount ?? 0) <= 0
}

function findUnstartedScopedFolder(
  state: ChatState,
  kind: ChatSessionKind,
  surfaceScope: LooseOptional<ChatFolderSurfaceScope>
): Nullable<string> {
  const normalizedSurfaceScope = toNullable(surfaceScope)
  if (!normalizedSurfaceScope) return null

  const folder = toNullable(
    state.folders.find((entry) => {
      if (entry.kind !== kind) return false
      if (!areChatFolderSurfaceScopesEqual(entry.surfaceScope, normalizedSurfaceScope)) return false
      const members = state.sessions.filter((session) => session.folderId === entry.id)
      return !members.isEmpty && members.every(chatSessionHasNoConversation)
    })
  )

  return toNullable(folder?.id)
}

function activateFolderInChatState(state: ChatState, folderId: string): ChatState {
  const folder = state.folders.find((entry) => entry.id === folderId)
  if (!folder || isPresent(folder.archivedAt)) return state

  if (!folder.surfaceScope) return state.activeFolderId === folderId ? state : { ...state, activeFolderId: folderId }

  const surfaceKey = getChatFolderSurfaceActiveKey(folder.surfaceScope)
  if (state.surfaceActiveFolderIds?.[surfaceKey] === folderId) return state

  return {
    ...state,
    surfaceActiveFolderIds: {
      ...(state.surfaceActiveFolderIds ?? {}),
      [surfaceKey]: folderId,
    },
  }
}

interface UseChatSessionActionsOptions {
  locale: AppLocale
  /**
   * 将某个 session 积压的后台事件全部 flush 到 UI。
   * 在 selectSession 切回时调用，重放切换期间缓存的 delta/event。
   */
  flushSessionCache: (sessionId: string) => void
  bumpConversationVersion: () => void
}

export interface UseChatSessionActionsReturn {
  startNewChat: (options?: StartNewChatOptions) => string
  startNewFolder: (kind: ChatSessionKind) => string
  clearActiveSessionSelection: () => void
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
    options?: { projectRef?: LooseOptional<string>; forceNew?: boolean }
  ) => Promise<boolean>
  openFolderMemory: (folderId: string, title: string) => void
  bindActiveSessionProject: (projectRef: string) => boolean
  reorderSidebarFolders: (orderedFolderIds: readonly string[]) => void
  moveSidebarFolderMember: (request: SidebarFolderMemberMoveRequest) => void
  setSidebarFolderPinned: (folderId: string, pinned: boolean) => void
  setSidebarFolderMemberPinned: (memberSessionId: string, pinned: boolean) => void
  setSessionGoalMode: (
    enabled: ChatSessionGoalMode,
    options?: { sessionId?: LooseOptional<string> }
  ) => void
  setSessionPureChatMode: (
    enabled: ChatSessionPureChatMode,
    options?: { sessionId?: LooseOptional<string> }
  ) => void
  setSessionModel: (
    model: string,
    defaultModel: string,
    options?: { sessionId?: LooseOptional<string> }
  ) => void
  setSessionModelSelection: (
    provider: ChatProviderId,
    model: string,
    defaultSelection: { provider: ChatProviderId; model: string },
    options?: { sessionId?: LooseOptional<string> }
  ) => void
  renameSession: (sessionId: string, title: string) => boolean
  deletingSessionId: Nullable<string>
  archiveSession: (sessionId: string) => Promise<void>
  unarchiveSession: (sessionId: string) => Promise<void>
  deleteSession: (sessionId: string) => Promise<void>
}

export function useChatSessionActions({
  locale,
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
    (
      kind: ChatSessionKind,
      options: {
        projectRef?: LooseOptional<string>
        surfaceScope?: LooseOptional<ChatFolderSurfaceScope>
      } = {}
    ): string => {
      let folderId = ''
      let changed = false
      setChatState((prev) => {
        const existingFolderId = findUnstartedScopedFolder(prev, kind, options.surfaceScope)
        if (existingFolderId) {
          folderId = existingFolderId
          const next = activateFolderInChatState(prev, existingFolderId)
          if (next === prev) return prev
          changed = true
          return next
        }

        // 显式「新建」= 新建一个 folder（目录）+ 一个默认 system 成员会话。
        // 成员（工作区）保留自己的身份名（系统工作区）；对话名由 folder 层按消息派生（空→新会话）。
        const { folder, session } = createFreshFolder({
          kind,
          projectRef: options.projectRef,
          surfaceScope: toNullable(options.surfaceScope),
          title: resolveWorkspaceBaseTitle(
            options.projectRef ? WorkspaceSpaceKind.Project : WorkspaceSpaceKind.System,
            options.projectRef
          ),
        })
        folderId = folder.id
        changed = true
        return activateFolderInChatState({
          ...prev,
          folders: [folder, ...prev.folders],
          sessions: sortSessions([session, ...prev.sessions]),
          activeFolderId: prev.activeFolderId,
          surfaceActiveFolderIds: prev.surfaceActiveFolderIds,
        }, folder.id)
      })
      if (changed) bumpConversationVersion()
      return folderId
    },
    [bumpConversationVersion, resolveWorkspaceBaseTitle]
  )

  const startNewChat = useCallback(
    (options?: StartNewChatOptions): string => startNewSession('chat', options),
    [startNewSession]
  )

  const startNewFolder = useCallback(
    (kind: ChatSessionKind): string => {
      let folderId = ''
      setChatState((prev) => {
        const result = createEmptyFolderInChatState(prev, kind)
        folderId = result.folder.id
        return result.state
      })
      bumpConversationVersion()
      return folderId
    },
    [bumpConversationVersion]
  )

  const clearActiveSessionSelection = useCallback((): void => {
    if (!getChatState().activeFolderId) return

    setChatState((prev) => (prev.activeFolderId ? { ...prev, activeFolderId: '' } : prev))
    bumpConversationVersion()
  }, [bumpConversationVersion])

  const ensureSessionKind = useCallback(
    (kind: ChatSessionKind): void => {
      const currentState = getChatState()
      const activeFolder = toNullable(getActiveFolder(currentState))
      if (activeFolder && isGlobalSessionKindFolder(activeFolder, kind)) {
        const activeSession = toNullable(getActiveSession(currentState))
        if (activeSession?.kind === kind) return

        const memberSessionId = resolveFolderMemberSessionIdForKind(
          currentState,
          activeFolder.id,
          kind
        )
        if (!memberSessionId) return
        setChatState((prev) => selectFolderMemberSession(prev, memberSessionId))
        bumpConversationVersion()
        flushSessionCache(memberSessionId)
        return
      }

      // 切换 folder 类型时：后台 execution 继续运行（不 abort），切回时 flushSessionCache 回放积压事件。
      const existingFolder = currentState.folders.find((folder) =>
        isGlobalSessionKindFolder(folder, kind)
      )
      if (existingFolder) {
        setChatState((prev) => activateFolderInChatState(prev, existingFolder.id))
        bumpConversationVersion()
        if (existingFolder.activeMemberSessionId) flushSessionCache(existingFolder.activeMemberSessionId)
        return
      }

      // 成员（工作区）保留自己的身份名（系统工作区）；对话名由 folder 层按消息派生（空→新会话）。
      const { folder, session } = createFreshFolder({
        kind,
        title: resolveWorkspaceBaseTitle(WorkspaceSpaceKind.System),
      })
      setChatState((prev) => {
        const inState = prev.folders.find((entry) => isGlobalSessionKindFolder(entry, kind))
        if (inState) return activateFolderInChatState(prev, inState.id)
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
    [bumpConversationVersion, flushSessionCache]
  )

  // sessionId 现在是 folder id；memberSessionId 是成员会话 id（成员即工作区）。
  const selectSession = useCallback(
    (sessionId: string, memberSessionId?: LooseOptional<string>): void => {
      const state = getChatState()
      const memberId = memberSessionId?.trim()

      if (memberId) {
        const target = state.sessions.find((session) => session.id === memberId)
        if (!target) return
        const folder = state.folders.find((entry) => entry.id === target.folderId)
        if (!folder || isPresent(folder.archivedAt)) return
        if (state.activeFolderId === target.folderId && folder?.activeMemberSessionId === memberId)
          return
        setChatState((prev) => selectFolderMemberSession(prev, memberId))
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
      if (!folder || isPresent(folder.archivedAt)) return
      setChatState((prev) => activateFolderInChatState(prev, sessionId))
      bumpConversationVersion()
      if (folder.activeMemberSessionId) flushSessionCache(folder.activeMemberSessionId)
    },
    [bumpConversationVersion, flushSessionCache]
  )

  const bindActiveSessionProject = useCallback(
    (projectRef: string): boolean => {
      const normalizedProjectRef = projectRef.trim()
      if (!normalizedProjectRef) return false
      const folder = toNullable(getActiveFolder(getChatState()))
      if (!folder) return false

      persistProjectBindingWorkspace(folder.id, normalizedProjectRef)
      setChatState((prev) =>
        selectOrCreateFolderMemberSession(prev, folder.id, {
          space: WorkspaceSpaceKind.Project,
          projectRef: normalizedProjectRef,
          title: resolveWorkspaceBaseTitle(WorkspaceSpaceKind.Project, normalizedProjectRef),
        })
      )
      bumpConversationVersion()
      return true
    },
    [bumpConversationVersion, persistProjectBindingWorkspace]
  )

  const reorderSidebarFolderGroups = useCallback(
    (orderedFolderIds: readonly string[]): void => {
      setChatState((prev) => reorderSidebarFolders(prev, orderedFolderIds))
    },
    []
  )

  const setSidebarFolderPinnedState = useCallback(
    (folderId: string, pinned: boolean): void => {
      setChatState((prev) => setSidebarFolderPinned(prev, folderId, pinned))
    },
    []
  )

  const moveSidebarFolderMemberState = useCallback(
    (request: SidebarFolderMemberMoveRequest): void => {
      let changed = false
      setChatState((prev) => {
        const next = moveSidebarFolderMember(prev, request)
        changed = next !== prev
        return next
      })
      if (changed) bumpConversationVersion()
    },
    [bumpConversationVersion]
  )

  const setSidebarFolderMemberPinnedState = useCallback(
    (memberSessionId: string, pinned: boolean): void => {
      setChatState((prev) => setSidebarFolderMemberPinned(prev, memberSessionId, pinned))
    },
    []
  )

  // contextId 现在就是「成员会话 id」（成员即工作区会话）。
  const selectActiveSessionWorkspaceContext = useCallback(
    (contextId: string): boolean => {
      const normalizedId = contextId.trim()
      if (!normalizedId) return false
      const target = getChatState().sessions.find((session) => session.id === normalizedId)
      if (!target) return false

      setChatState((prev) => selectFolderMemberSession(prev, normalizedId))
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
    [bumpConversationVersion, flushSessionCache]
  )

  const selectOrCreateActiveSessionProjectWorkspaceContext = useCallback(
    (projectRef: string): boolean => {
      const normalizedProjectRef = projectRef.trim()
      if (!normalizedProjectRef) return false
      const folder = toNullable(getActiveFolder(getChatState()))
      if (!folder || !canSelectSessionWorkspaceContext(folder.id)) return false

      const existing = getChatState().sessions.find(
        (session) =>
          session.folderId === folder.id &&
          session.space === WorkspaceSpaceKind.Project &&
          session.rootPath?.trim() === normalizedProjectRef
      )
      persistProjectBindingWorkspace(folder.id, normalizedProjectRef)
      setChatState((prev) =>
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
    [bumpConversationVersion, flushSessionCache, persistProjectBindingWorkspace]
  )

  const selectOrCreateActiveSessionBrowserWorkspaceContext = useCallback(
    (url?: LooseOptional<string>, contextId?: LooseOptional<string>): boolean => {
      const folder = toNullable(getActiveFolder(getChatState()))
      if (!folder || !canSelectSessionWorkspaceContext(folder.id)) return false
      const normalizedContextId = contextId?.trim()
      const targetMember = normalizedContextId
        ? getChatState().sessions.find(
            (session) =>
              session.id === normalizedContextId &&
              session.folderId === folder.id &&
              session.space === WorkspaceSpaceKind.Browser
          )
        : null

      setChatState((prev) =>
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
    [bumpConversationVersion, flushSessionCache]
  )

  const selectOrCreateActiveSessionSystemWorkspaceContext = useCallback((): boolean => {
    const folder = toNullable(getActiveFolder(getChatState()))
    if (!folder || !canSelectSessionWorkspaceContext(folder.id)) return false
    const existing = getChatState().sessions.find(
      (session) =>
        session.folderId === folder.id && session.space === WorkspaceSpaceKind.System
    )
    setChatState((prev) =>
      selectOrCreateFolderMemberSession(prev, folder.id, {
        space: WorkspaceSpaceKind.System,
        title: resolveWorkspaceBaseTitle(WorkspaceSpaceKind.System),
      })
    )
    bumpConversationVersion()
    if (existing) flushSessionCache(existing.id)
    return true
  }, [bumpConversationVersion, flushSessionCache])

  /**
   * 在指定 folder（不必是当前活跃 folder）上新增一个工作区成员并切过去：原子地激活该 folder +
   * selectOrCreate 成员，再触发对应工作区同步。项目工作区先选目录并挂载根。供侧边栏 folder「+」用。
   */
  const addWorkspaceToFolder = useCallback(
    async (
      folderId: string,
      space: WorkspaceSpaceKind,
      options?: { projectRef?: LooseOptional<string>; forceNew?: boolean }
    ): Promise<boolean> => {
      const folder = getChatState().folders.find((entry) => entry.id === folderId)
      if (!folder || !canSelectSessionWorkspaceContext(folderId)) return false

      let projectRef: Nullable<string> = toNullable(options?.projectRef?.trim())
      if (space === WorkspaceSpaceKind.Project && !projectRef) {
        projectRef = toNullable(
          toNullable(Result.unwrap(await rendererIpc.workspace.pickDirectory()))?.trim()
        )
        if (!projectRef) return false
      }

      let memberId = ''
      setChatState((prev) => {
        const activated = activateFolderInChatState(prev, folderId)
        const next = selectOrCreateFolderMemberSession(activated, folderId, {
          space,
          projectRef,
          title: resolveWorkspaceBaseTitle(space, projectRef),
          // 系统工作区无区分键：强制新建以支持一个 folder 内多个系统工作区。
          forceNew: !!options?.forceNew || space === WorkspaceSpaceKind.System,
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
    [bumpConversationVersion, flushSessionCache]
  )

  const openFolderMemory = useCallback(
    (folderId: string, title: string): void => {
      setChatState((prev) => selectOrCreateFolderMemoryMember(prev, folderId, title))
      bumpConversationVersion()
    },
    [bumpConversationVersion]
  )

  const setSessionGoalMode = useCallback(
    (
      goalMode: ChatSessionGoalMode,
      options?: { sessionId?: LooseOptional<string> }
    ): void => {
      setChatState((prev) => {
        const activeId = toNullable(options?.sessionId?.trim()) ?? toNullable(getActiveSession(prev))?.id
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
    []
  )

  const setSessionPureChatMode = useCallback(
    (
      pureChatMode: ChatSessionPureChatMode,
      options?: { sessionId?: LooseOptional<string> }
    ): void => {
      // pureChatMode 与 space 正交：只切换当前成员会话的纯聊天开关，不改 space。
      setChatState((prev) => {
        const activeId = toNullable(options?.sessionId?.trim()) ?? toNullable(getActiveSession(prev))?.id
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
    []
  )

  const setSessionModel = useCallback(
    (
      model: string,
      defaultModel: string,
      options?: { sessionId?: LooseOptional<string> }
    ): void => {
      const normalizedModel = model.trim()
      const normalizedDefaultModel = defaultModel.trim()
      const nextSelectedModel =
        normalizedModel.isBlank || normalizedModel === normalizedDefaultModel ? '' : normalizedModel

      setChatState((prev) => {
        const activeId = toNullable(options?.sessionId?.trim()) ?? toNullable(getActiveSession(prev))?.id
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
    []
  )

  const setSessionModelSelection = useCallback(
    (
      provider: ChatProviderId,
      model: string,
      defaultSelection: { provider: ChatProviderId; model: string },
      options?: { sessionId?: LooseOptional<string> }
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

      setChatState((prev) => {
        const activeId = toNullable(options?.sessionId?.trim()) ?? toNullable(getActiveSession(prev))?.id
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
    []
  )

  const renameSession = useCallback(
    (sessionId: string, title: string): boolean => {
      const normalizedTitle = normalizeManualSessionTitle(title)
      if (!normalizedTitle) return false

      const targetSession = getChatState().sessions.find((session) => session.id === sessionId)
      if (!targetSession || !isWorkspaceSessionRenameAllowed(targetSession)) return false

      setChatState((prev) => ({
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
    []
  )

  const archiveSession = useCallback(
    (sessionId: string): Promise<void> => {
      const currentState = getChatState()
      const targetFolder = currentState.folders.find((folder) => folder.id === sessionId)
      if (!targetFolder || isPresent(targetFolder.archivedAt)) return Promise.resolve()
      const folderMembers = currentState.sessions.filter((session) => session.folderId === sessionId)
      if (folderMembers.some((member) => member.isStreaming)) {
        throw new AppError('VALIDATION', readMessage(locale, 'sidebar.archiveWhileStreaming'))
      }
      if (deletingSessionId) {
        throw new AppError('VALIDATION', readMessage(locale, 'sidebar.archiveAlreadyInProgress'))
      }

      setDeletingSessionId(sessionId)
      const shouldRefreshConversation =
        currentState.activeFolderId === sessionId ||
        Object.values(currentState.surfaceActiveFolderIds ?? {}).includes(sessionId)
      let nextChatState = currentState
      setChatState((prev) => {
        nextChatState = archiveFolderInChatState(prev, sessionId)
        return nextChatState
      })
      if (chatStore.getState().diskSessionHydrated) saveFolderRegistryToDiskSync(nextChatState)
      if (shouldRefreshConversation) bumpConversationVersion()
      setDeletingSessionId((current) => (current === sessionId ? null : current))
      return Promise.resolve()
    },
    [bumpConversationVersion, deletingSessionId, locale]
  )

  const unarchiveSession = useCallback(
    (sessionId: string): Promise<void> => {
      if (deletingSessionId) {
        throw new AppError('VALIDATION', readMessage(locale, 'sidebar.archiveAlreadyInProgress'))
      }
      let nextChatState = getChatState()
      setDeletingSessionId(sessionId)
      setChatState((prev) => {
        nextChatState = unarchiveFolderInChatState(prev, sessionId)
        return nextChatState
      })
      if (chatStore.getState().diskSessionHydrated) saveFolderRegistryToDiskSync(nextChatState)
      setDeletingSessionId((current) => (current === sessionId ? null : current))
      return Promise.resolve()
    },
    [deletingSessionId, locale]
  )

  // 真删除仅供归档管理页调用：删整个 folder 及其全部成员会话。
  const deleteSession = useCallback(
    async (sessionId: string): Promise<void> => {
      const currentState = getChatState()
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

        const shouldRefreshConversation = getChatState().activeFolderId === sessionId

        // 删除当前 folder 时清空 activeFolderId，让右侧回到占位页；不要自动跳到剩余第一项。
        let nextChatState = currentState
        setChatState((prev) => {
          nextChatState = deleteFolderFromChatState(prev, sessionId)
          return nextChatState
        })
        if (chatStore.getState().diskSessionHydrated) {
          saveFolderRegistryToDiskSync(nextChatState)
        }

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
    ]
  )

  return {
    startNewChat,
    startNewFolder,
    clearActiveSessionSelection,
    ensureSessionKind,
    selectSession,
    selectActiveSessionWorkspaceContext,
    selectOrCreateActiveSessionProjectWorkspaceContext,
    selectOrCreateActiveSessionBrowserWorkspaceContext,
    selectOrCreateActiveSessionSystemWorkspaceContext,
    addWorkspaceToFolder,
    openFolderMemory,
    bindActiveSessionProject,
    reorderSidebarFolders: reorderSidebarFolderGroups,
    moveSidebarFolderMember: moveSidebarFolderMemberState,
    setSidebarFolderPinned: setSidebarFolderPinnedState,
    setSidebarFolderMemberPinned: setSidebarFolderMemberPinnedState,
    setSessionGoalMode,
    setSessionPureChatMode,
    setSessionModel,
    setSessionModelSelection,
    renameSession,
    deletingSessionId,
    archiveSession,
    unarchiveSession,
    deleteSession,
  }
}
