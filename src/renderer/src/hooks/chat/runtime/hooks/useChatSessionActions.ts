import { useCallback, useSyncExternalStore } from 'react'
import type { AppLocale } from '@velaros/ipc/protocol'

import { isPresent, toNullable } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import type { ChatProviderId } from '@velaros-ai/velaros/model/contracts'

import { discardCodeViewerTabs } from '@/features/codeViewer/useCodeViewerTabs'
import { queuedComposerDraftStore } from '@/hooks/chat/composer/QueuedComposerDraftStore'
import { normalizeManualSessionTitle } from '@/hooks/chat/runtime/hooks/useChat/pure'
import { deletePersistedChatSession } from '@/hooks/chat/runtime/ipc/chatSessionIpcEffects'
import { chatSessionLifecycleOperations } from '@/hooks/chat/runtime/models/chatSessionLifecycleOperations'
import {
  chatStore,
  clearChatSessionSelection,
  ensureCurrentChatSession as ensureCurrentSession,
  getChatState,
  getDisplayedChatSession,
  setChatState,
  updateChatSession,
} from '@/hooks/chat/runtime/models/chatStore'
import type { ChatSession } from '@/hooks/chat/runtime/models/chatTypes'
import { readMessage } from '@/i18n/core/i18n.shared'

import {
  discardComposerDraft,
  inheritComposerConfiguration,
} from '../../composer/useChatComposerDraftState'
import type { SidebarFolderMemberMoveRequest } from '../../state/session/chatFolderState'
import {
  archiveFolderInChatState,
  archiveFolderMemberInChatState,
  createEmptyFolderInChatState,
  deleteFolderFromChatState,
  deleteFolderMemberFromChatState,
  moveSidebarFolderMember,
  reorderSidebarFolders,
  restoreSingleMemberFromArchivedFolderInChatState,
  selectFolderMemberSession,
  setSidebarFolderMemberPinned,
  setSidebarFolderPinned,
  sortSessions,
  unarchiveFolderInChatState,
  unarchiveFolderMemberInChatState,
} from '../../state/session/chatFolderState'
import {
  createSession,
  inheritChatSessionConfiguration,
} from '../../state/session/chatSessionFactories'

import type { StartNewChatOptions } from './useChat/chatContext'

type ChatSessionGoalMode = ChatSession['goalMode']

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
  startNewFolder: (options: { readonly title: string }) => string
  clearActiveSessionSelection: () => void
  selectSession: (sessionId: string) => void
  ensureCurrentSession: () => string
  setSessionPersonId: (personId: Nullable<string>, expectedSessionId?: string) => boolean
  reorderSidebarFolders: (orderedFolderIds: readonly string[]) => void
  moveSidebarFolderMember: (request: SidebarFolderMemberMoveRequest) => void
  setSidebarFolderPinned: (folderId: string, pinned: boolean) => void
  setSidebarFolderMemberPinned: (memberSessionId: string, pinned: boolean) => void
  setSessionGoalMode: (
    enabled: ChatSessionGoalMode,
    options?: { sessionId?: LooseOptional<string> }
  ) => void
  setSessionModelSelection: (
    provider: ChatProviderId,
    model: string,
    options?: { sessionId?: LooseOptional<string> }
  ) => void
  renameSession: (sessionId: string, title: string) => boolean
  pendingOperationIds: ReadonlySet<string>
  archiveSession: (sessionId: string) => Promise<void>
  unarchiveSession: (sessionId: string) => Promise<void>
  deleteSession: (sessionId: string) => Promise<void>
  deleteSidebarSession: (sessionId: string) => Promise<void>
  archiveWorkspace: (memberSessionId: string) => Promise<void>
  unarchiveWorkspace: (memberSessionId: string) => Promise<void>
  unarchiveWorkspaceOnlyFromArchivedFolder: (memberSessionId: string) => Promise<void>
  deleteWorkspace: (memberSessionId: string) => Promise<void>
}

export function useChatSessionActions({
  locale,
  flushSessionCache,
  bumpConversationVersion,
}: UseChatSessionActionsOptions): UseChatSessionActionsReturn {
  const pendingOperationIds = useSyncExternalStore(
    chatSessionLifecycleOperations.subscribe,
    chatSessionLifecycleOperations.snapshot,
    chatSessionLifecycleOperations.snapshot
  )
  const startNewChat = useCallback(
    ({ initialInput, ...options }: StartNewChatOptions = {}): string => {
      const previous = getDisplayedChatSession()
      const session = createSession({ ...inheritChatSessionConfiguration(previous), ...options })
      inheritComposerConfiguration(
        previous.id,
        session.id,
        session.goalMode,

        initialInput
      )
      setChatState((state) => ({
        ...state,
        sessions: sortSessions([session, ...state.sessions]),
        activeSessionId: session.id,
        folders: state.folders.map((folder) =>
          folder.id === session.folderId
            ? {
                ...folder,
                memberSessionIds: [...folder.memberSessionIds, session.id],
              }
            : folder
        ),
      }))
      bumpConversationVersion()
      return session.id
    },
    [bumpConversationVersion]
  )

  const setSessionPersonId = useCallback(
    (personId: Nullable<string>, expectedSessionId?: string): boolean => {
      const current = getDisplayedChatSession()
      if (expectedSessionId !== undefined && current.id !== expectedSessionId) return false
      if (current.personId !== personId) {
        updateChatSession(current.id, (session) => ({
          ...session,
          personId,
          updatedAt: Date.now(),
        }))
      }
      return true
    },
    []
  )

  const startNewFolder = useCallback((options: { readonly title: string }): string => {
    let folderId = ''
    setChatState((prev) => {
      const result = createEmptyFolderInChatState(prev, options)
      folderId = result.folder.id
      return result.state
    })
    return folderId
  }, [])

  const clearActiveSessionSelection = useCallback((): void => {
    if (!getChatState().activeSessionId) return

    const previous = getDisplayedChatSession()
    const sessionId = clearChatSessionSelection(previous)
    inheritComposerConfiguration(previous.id, sessionId, previous.goalMode)
    bumpConversationVersion()
  }, [bumpConversationVersion])

  const selectSession = useCallback(
    (sessionId: string): void => {
      const state = getChatState()
      const target = state.sessions.find((session) => session.id === sessionId)
      if (!target || state.activeSessionId === sessionId) return
      const next = selectFolderMemberSession(state, sessionId)
      if (next === state) return
      setChatState(next)
      bumpConversationVersion()
      flushSessionCache(sessionId)
    },
    [bumpConversationVersion, flushSessionCache]
  )

  const reorderSidebarFolderGroups = useCallback((orderedFolderIds: readonly string[]): void => {
    setChatState((prev) => reorderSidebarFolders(prev, orderedFolderIds))
  }, [])

  const setSidebarFolderPinnedState = useCallback((folderId: string, pinned: boolean): void => {
    setChatState((prev) => setSidebarFolderPinned(prev, folderId, pinned))
  }, [])

  const moveSidebarFolderMemberState = useCallback(
    (request: SidebarFolderMemberMoveRequest): void => {
      const pending = chatSessionLifecycleOperations.snapshot()
      if (
        pending.has(request.memberSessionId) ||
        (request.targetFolderId !== null && pending.has(request.targetFolderId))
      )
        return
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

  const setSessionGoalMode = useCallback(
    (goalMode: ChatSessionGoalMode, options?: { sessionId?: LooseOptional<string> }): void => {
      const id = toNullable(options?.sessionId?.trim()) ?? getDisplayedChatSession().id
      updateChatSession(
        id,
        (session) =>
          session.goalMode === goalMode ? session : { ...session, goalMode, updatedAt: Date.now() },
        { materializePlaceholder: false }
      )
    },
    []
  )

  const setSessionModelSelection = useCallback(
    (
      provider: ChatProviderId,
      model: string,
      options?: { sessionId?: LooseOptional<string> }
    ): void => {
      const id = toNullable(options?.sessionId?.trim()) ?? getDisplayedChatSession().id
      const selectedModel = model.trim()
      updateChatSession(
        id,
        (session) =>
          session.selectedProvider === provider && session.selectedModel === selectedModel
            ? session
            : { ...session, selectedProvider: provider, selectedModel, updatedAt: Date.now() },
        { materializePlaceholder: false }
      )
    },
    []
  )

  const renameSession = useCallback((sessionId: string, title: string): boolean => {
    const normalizedTitle = normalizeManualSessionTitle(title)
    if (!normalizedTitle) return false

    const targetSession = getChatState().sessions.find((session) => session.id === sessionId)
    if (!targetSession) return false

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
  }, [])

  const archiveSession = useCallback(
    async (sessionId: string): Promise<void> => {
      const state = getChatState()
      const folder = state.folders.find((entry) => entry.id === sessionId)
      if (!folder || isPresent(folder.archivedAt)) return
      const release = chatSessionLifecycleOperations.begin(
        [sessionId],
        readMessage(locale, 'sidebar.archiveAlreadyInProgress')
      )
      try {
        setChatState((current) => archiveFolderInChatState(current, sessionId))
        if (
          state.sessions.find((session) => session.id === state.activeSessionId)?.folderId ===
          sessionId
        )
          bumpConversationVersion()
      } finally {
        release()
      }
    },
    [bumpConversationVersion, locale]
  )

  const unarchiveSession = useCallback(
    async (sessionId: string): Promise<void> => {
      const release = chatSessionLifecycleOperations.begin(
        [sessionId],
        readMessage(locale, 'sidebar.archiveAlreadyInProgress')
      )
      try {
        setChatState((state) => unarchiveFolderInChatState(state, sessionId))
      } finally {
        release()
      }
    },
    [locale]
  )

  const archiveWorkspace = useCallback(
    async (memberSessionId: string): Promise<void> => {
      const state = getChatState()
      const target = state.sessions.find((session) => session.id === memberSessionId)
      const folder = target ? state.folders.find((entry) => entry.id === target.folderId) : null
      if (!target || isPresent(target.archivedAt) || isPresent(folder?.archivedAt)) return
      const release = chatSessionLifecycleOperations.begin(
        [memberSessionId],
        readMessage(locale, 'sidebar.archiveAlreadyInProgress')
      )
      try {
        setChatState((current) => archiveFolderMemberInChatState(current, memberSessionId))
        if (state.activeSessionId === memberSessionId) bumpConversationVersion()
      } finally {
        release()
      }
    },
    [bumpConversationVersion, locale]
  )

  const unarchiveWorkspace = useCallback(
    async (memberSessionId: string): Promise<void> => {
      const release = chatSessionLifecycleOperations.begin(
        [memberSessionId],
        readMessage(locale, 'sidebar.archiveAlreadyInProgress')
      )
      try {
        setChatState((state) => unarchiveFolderMemberInChatState(state, memberSessionId))
      } finally {
        release()
      }
    },
    [locale]
  )

  /** 将归档文件夹中的会话恢复到根层，不改变其他成员。 */
  const unarchiveWorkspaceOnlyFromArchivedFolder = useCallback(
    async (memberSessionId: string): Promise<void> => {
      const release = chatSessionLifecycleOperations.begin(
        [memberSessionId],
        readMessage(locale, 'sidebar.archiveAlreadyInProgress')
      )
      try {
        setChatState((state) =>
          restoreSingleMemberFromArchivedFolderInChatState(state, memberSessionId)
        )
      } finally {
        release()
      }
    },
    [locale]
  )

  const deleteMember = useCallback(
    async (member: ChatSession): Promise<void> => {
      await deletePersistedChatSession(member.id)
      const wasActive = getChatState().activeSessionId === member.id
      setChatState((state) => deleteFolderMemberFromChatState(state, member.id))
      queuedComposerDraftStore.discardScope(member.id)
      discardComposerDraft(member.id)
      discardCodeViewerTabs(member.id)
      if (wasActive) bumpConversationVersion()
    },
    [bumpConversationVersion]
  )

  const deleteWorkspace = useCallback(
    async (memberSessionId: string): Promise<void> => {
      const state = getChatState()
      const target = state.sessions.find((session) => session.id === memberSessionId)
      const folder = target ? state.folders.find((entry) => entry.id === target.folderId) : null
      if (
        !target ||
        (folder
          ? !isPresent(target.archivedAt) && !isPresent(folder.archivedAt)
          : !isPresent(target.archivedAt))
      )
        return
      if (!chatStore.getState().diskSessionHydrated)
        throw new AppError('UNAVAILABLE', readMessage(locale, 'sidebar.lifecycleRestoring'))
      const release = chatSessionLifecycleOperations.begin(
        [memberSessionId],
        readMessage(locale, 'sidebar.deleteAlreadyInProgress')
      )
      try {
        await deleteMember(target)
      } finally {
        release()
      }
    },
    [deleteMember, locale]
  )

  /** 真删除按成员结算：部分失败时，已确认成员移除，剩余任务继续提供重试入口。 */
  const deleteSession = useCallback(
    async (sessionId: string): Promise<void> => {
      const state = getChatState()
      if (!state.folders.some((folder) => folder.id === sessionId)) return
      if (!chatStore.getState().diskSessionHydrated)
        throw new AppError('UNAVAILABLE', readMessage(locale, 'sidebar.lifecycleRestoring'))
      const members = state.sessions.filter((session) => session.folderId === sessionId)
      const release = chatSessionLifecycleOperations.begin(
        [sessionId, ...members.map((member) => member.id)],
        readMessage(locale, 'sidebar.deleteAlreadyInProgress')
      )
      try {
        for (const member of members) {
          const current = getChatState().sessions.find((session) => session.id === member.id)
          if (!current || current.folderId !== sessionId) continue
          await deleteMember(current)
        }
        // 空任务本身也有删除入口；异步清理期间新出现的成员不会被未清盘的整表删除吞掉。
        if (!getChatState().sessions.some((session) => session.folderId === sessionId))
          setChatState((current) => deleteFolderFromChatState(current, sessionId))
      } finally {
        release()
      }
    },
    [deleteMember, locale]
  )

  /** 侧边栏直接删除单个成员：校验运行态与恢复态后复用成员删除。 */
  const deleteSidebarSession = useCallback(
    async (sessionId: string): Promise<void> => {
      const target = getChatState().sessions.find((session) => session.id === sessionId)
      if (!target) return
      if (target.runtime.status === 'running')
        throw new AppError('VALIDATION', readMessage(locale, 'sidebar.deleteSessionRunning'))
      if (!chatStore.getState().diskSessionHydrated)
        throw new AppError('UNAVAILABLE', readMessage(locale, 'sidebar.lifecycleRestoring'))
      const release = chatSessionLifecycleOperations.begin(
        [sessionId],
        readMessage(locale, 'sidebar.deleteAlreadyInProgress')
      )
      try {
        await deleteMember(target)
      } finally {
        release()
      }
    },
    [deleteMember, locale]
  )

  return {
    startNewChat,
    ensureCurrentSession,
    setSessionPersonId,
    startNewFolder,
    clearActiveSessionSelection,
    selectSession,
    reorderSidebarFolders: reorderSidebarFolderGroups,
    moveSidebarFolderMember: moveSidebarFolderMemberState,
    setSidebarFolderPinned: setSidebarFolderPinnedState,
    setSidebarFolderMemberPinned: setSidebarFolderMemberPinnedState,
    setSessionGoalMode,
    setSessionModelSelection,
    renameSession,
    pendingOperationIds,
    archiveSession,
    unarchiveSession,
    deleteSession,
    deleteSidebarSession,
    archiveWorkspace,
    unarchiveWorkspace,
    unarchiveWorkspaceOnlyFromArchivedFolder,
    deleteWorkspace,
  }
}
