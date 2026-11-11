import { useCallback, useSyncExternalStore } from 'react'
import type { AppLocale } from '@velaros/ipc/protocol'

import { isPresent, toNullable } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import type { ChatProviderId } from '@velaros-ai/velaros/model/contracts'

import { queuedComposerDraftStore } from '@/hooks/chat/composer/QueuedComposerDraftStore'
import { normalizeManualSessionTitle } from '@/hooks/chat/runtime/hooks/useChat/pure'
import { deletePersistedChatSession } from '@/hooks/chat/runtime/ipc/chatSessionIpcEffects'
import { isChatSessionBusy } from '@/hooks/chat/runtime/models/chatRuntimeLifecycle'
import { chatSessionLifecycleOperations } from '@/hooks/chat/runtime/models/chatSessionLifecycleOperations'
import {
  chatStore,
  getChatState,
  getDisplayedChatSession,
  setChatState,
  updateChatSession,
} from '@/hooks/chat/runtime/models/chatStore'
import type { ChatSession, ChatState } from '@/hooks/chat/runtime/models/chatTypes'
import {
  saveFolderRegistryToDiskSync,
  saveSessionToDiskSync,
} from '@/hooks/chat/state/session/chatSessionDiskIO'
import { readMessage } from '@/i18n/core/i18n.shared'

import { discardComposerDraft } from '../../composer/useChatComposerDraftState'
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
import { createSession } from '../../state/session/chatSessionFactories'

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
  setSessionPersonId: (personId: Nullable<string>) => void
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
  deletingSessionId: Nullable<string>
  archiveSession: (sessionId: string) => Promise<void>
  unarchiveSession: (sessionId: string) => Promise<void>
  deleteSession: (sessionId: string) => Promise<void>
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
  const deletingSessionId = useSyncExternalStore(
    chatSessionLifecycleOperations.subscribe,
    chatSessionLifecycleOperations.snapshot,
    chatSessionLifecycleOperations.snapshot
  )
  const commitLifecycleChange = useCallback((mutate: (state: ChatState) => ChatState): void => {
    const current = getChatState()
    const next = mutate(current)
    if (next === current) return
    // 同步注册表提交成功后才发布结构变化；写盘失败仍保留可重试的原状态。
    if (chatStore.getState().diskSessionHydrated) {
      for (const session of next.sessions) {
        const previous = current.sessions.find((entry) => entry.id === session.id)
        if (previous !== session) saveSessionToDiskSync(session)
      }
      saveFolderRegistryToDiskSync(next)
    }
    setChatState(next)
  }, [])

  const startNewChat = useCallback(
    (options: StartNewChatOptions = {}): string => {
      const session = createSession({ folderId: options.folderId ?? null })
      commitLifecycleChange((state) => ({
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
    [bumpConversationVersion, commitLifecycleChange]
  )

  const ensureCurrentSession = useCallback((): string => {
    const session = getDisplayedChatSession()
    if (getChatState().sessions.some((entry) => entry.id === session.id)) return session.id
    commitLifecycleChange((state) => ({
      ...state,
      sessions: sortSessions([session, ...state.sessions]),
      activeSessionId: session.id,
    }))
    return session.id
  }, [commitLifecycleChange])

  const setSessionPersonId = useCallback(
    (personId: Nullable<string>): void => {
      if (getDisplayedChatSession().personId === personId) return
      const id = ensureCurrentSession()
      commitLifecycleChange((state) => ({
        ...state,
        sessions: state.sessions.map((session) =>
          session.id === id
            ? { ...session, personId, nextStepSuggestionCache: null, updatedAt: Date.now() }
            : session
        ),
      }))
    },
    [commitLifecycleChange, ensureCurrentSession]
  )

  const startNewFolder = useCallback(
    (options: { readonly title: string }): string => {
      let folderId = ''
      commitLifecycleChange((prev) => {
        const result = createEmptyFolderInChatState(prev, options)
        folderId = result.folder.id
        return result.state
      })
      return folderId
    },
    [commitLifecycleChange]
  )

  const clearActiveSessionSelection = useCallback((): void => {
    if (!getChatState().activeSessionId) return

    setChatState((prev) => (prev.activeSessionId ? { ...prev, activeSessionId: null } : prev))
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
      if (chatSessionLifecycleOperations.snapshot()) return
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
      if (
        state.sessions.some((member) => member.folderId === sessionId && isChatSessionBusy(member))
      )
        throw new AppError('VALIDATION', readMessage(locale, 'sidebar.archiveWhileStreaming'))
      const release = chatSessionLifecycleOperations.begin(
        sessionId,
        readMessage(locale, 'sidebar.archiveAlreadyInProgress')
      )
      try {
        commitLifecycleChange((current) => archiveFolderInChatState(current, sessionId))
        if (
          state.sessions.find((session) => session.id === state.activeSessionId)?.folderId ===
          sessionId
        )
          bumpConversationVersion()
      } finally {
        release()
      }
    },
    [bumpConversationVersion, commitLifecycleChange, locale]
  )

  const unarchiveSession = useCallback(
    async (sessionId: string): Promise<void> => {
      const release = chatSessionLifecycleOperations.begin(
        sessionId,
        readMessage(locale, 'sidebar.archiveAlreadyInProgress')
      )
      try {
        commitLifecycleChange((state) => unarchiveFolderInChatState(state, sessionId))
      } finally {
        release()
      }
    },
    [commitLifecycleChange, locale]
  )

  const archiveWorkspace = useCallback(
    async (memberSessionId: string): Promise<void> => {
      const state = getChatState()
      const target = state.sessions.find((session) => session.id === memberSessionId)
      const folder = target ? state.folders.find((entry) => entry.id === target.folderId) : null
      if (!target || isPresent(target.archivedAt) || isPresent(folder?.archivedAt)) return
      if (isChatSessionBusy(target))
        throw new AppError('VALIDATION', readMessage(locale, 'sidebar.archiveWhileStreaming'))
      const release = chatSessionLifecycleOperations.begin(
        memberSessionId,
        readMessage(locale, 'sidebar.archiveAlreadyInProgress')
      )
      try {
        commitLifecycleChange((current) => archiveFolderMemberInChatState(current, memberSessionId))
        if (state.activeSessionId === memberSessionId) bumpConversationVersion()
      } finally {
        release()
      }
    },
    [bumpConversationVersion, commitLifecycleChange, locale]
  )

  const unarchiveWorkspace = useCallback(
    async (memberSessionId: string): Promise<void> => {
      const release = chatSessionLifecycleOperations.begin(
        memberSessionId,
        readMessage(locale, 'sidebar.archiveAlreadyInProgress')
      )
      try {
        commitLifecycleChange((state) => unarchiveFolderMemberInChatState(state, memberSessionId))
      } finally {
        release()
      }
    },
    [commitLifecycleChange, locale]
  )

  /** 将归档文件夹中的会话恢复到根层，不改变其他成员。 */
  const unarchiveWorkspaceOnlyFromArchivedFolder = useCallback(
    async (memberSessionId: string): Promise<void> => {
      const release = chatSessionLifecycleOperations.begin(
        memberSessionId,
        readMessage(locale, 'sidebar.archiveAlreadyInProgress')
      )
      try {
        commitLifecycleChange((state) =>
          restoreSingleMemberFromArchivedFolderInChatState(state, memberSessionId)
        )
      } finally {
        release()
      }
    },
    [commitLifecycleChange, locale]
  )

  const deleteMember = useCallback(
    async (member: ChatSession): Promise<void> => {
      await deletePersistedChatSession(member.id)
      const wasActive = getChatState().activeSessionId === member.id
      commitLifecycleChange((state) => deleteFolderMemberFromChatState(state, member.id))
      queuedComposerDraftStore.discardScope(member.id)
      discardComposerDraft(member.id)
      if (wasActive) bumpConversationVersion()
    },
    [bumpConversationVersion, commitLifecycleChange]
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
      if (isChatSessionBusy(target))
        throw new AppError('VALIDATION', readMessage(locale, 'sidebar.deleteWhileStreaming'))
      const release = chatSessionLifecycleOperations.begin(
        memberSessionId,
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
      if (members.some(isChatSessionBusy))
        throw new AppError('VALIDATION', readMessage(locale, 'sidebar.deleteWhileStreaming'))
      const release = chatSessionLifecycleOperations.begin(
        sessionId,
        readMessage(locale, 'sidebar.deleteAlreadyInProgress')
      )
      try {
        for (const member of members) {
          const current = getChatState().sessions.find((session) => session.id === member.id)
          if (!current || current.folderId !== sessionId) continue
          if (isChatSessionBusy(current))
            throw new AppError('VALIDATION', readMessage(locale, 'sidebar.deleteWhileStreaming'))
          await deleteMember(current)
        }
        // 空任务本身也有删除入口；异步清理期间新出现的成员不会被未清盘的整表删除吞掉。
        if (!getChatState().sessions.some((session) => session.folderId === sessionId))
          commitLifecycleChange((current) => deleteFolderFromChatState(current, sessionId))
      } finally {
        release()
      }
    },
    [commitLifecycleChange, deleteMember, locale]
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
    deletingSessionId,
    archiveSession,
    unarchiveSession,
    deleteSession,
    archiveWorkspace,
    unarchiveWorkspace,
    unarchiveWorkspaceOnlyFromArchivedFolder,
    deleteWorkspace,
  }
}
