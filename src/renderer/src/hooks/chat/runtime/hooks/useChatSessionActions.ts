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
import { isWorkspaceSessionRenameAllowed } from '@/hooks/chat/runtime/models/chatSessionRenamePolicy'
import {
  chatStore,
  getChatState,
  getDisplayedChatSession,
  selectTeamExecution,
  setChatState,
} from '@/hooks/chat/runtime/models/chatStore'
import type { ChatSession, ChatState } from '@/hooks/chat/runtime/models/chatTypes'
import { saveFolderRegistryToDiskSync } from '@/hooks/chat/state/session/chatSessionDiskIO'
import { syncSelectedWorkspaceContextForSpace } from '@/hooks/workspace/sessionWorkspace/chatSessionWorkspaceBridge'
import { clearPersistedSessionWorkspace } from '@/hooks/workspace/sessionWorkspace/persistedWorkspace'
import { readMessage } from '@/i18n/core/i18n.shared'
import { rendererIpc } from '@/ipc'

import { discardComposerDraft } from '../../composer/useChatComposerDraftState'
import { findArchivedFolderMember } from '../../state/session/chatFolderArchiveState.pure'
import { type SidebarFolderMemberMoveRequest } from '../../state/session/chatFolderState'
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
  unarchiveFolderInChatState,
  unarchiveFolderMemberInChatState,
} from '../../state/session/chatFolderState'

type ChatSessionGoalMode = ChatSession['goalMode']

function activateFolderInChatState(state: ChatState, folderId: string): ChatState {
  const folder = state.folders.find((entry) => entry.id === folderId)
  if (!folder || isPresent(folder.archivedAt)) return state

  return state.activeFolderId === folderId ? state : { ...state, activeFolderId: folderId }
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
  startNewFolder: (options?: { readonly title?: string }) => string
  clearActiveSessionSelection: () => void
  selectSession: (sessionId: string, memberSessionId?: LooseOptional<string>) => void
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
    if (chatStore.getState().diskSessionHydrated) saveFolderRegistryToDiskSync(next)
    setChatState(next)
  }, [])

  const startNewFolder = useCallback(
    (options: { readonly title?: string } = {}): string => {
      selectTeamExecution(null)
      let folderId = ''
      commitLifecycleChange((prev) => {
        const result = createEmptyFolderInChatState(prev, options)
        folderId = result.folder.id
        return result.state
      })
      bumpConversationVersion()
      return folderId
    },
    [bumpConversationVersion, commitLifecycleChange]
  )

  const clearActiveSessionSelection = useCallback((): void => {
    selectTeamExecution(null)
    if (!getChatState().activeFolderId) return

    setChatState((prev) => (prev.activeFolderId ? { ...prev, activeFolderId: '' } : prev))
    bumpConversationVersion()
  }, [bumpConversationVersion])

  // 此入口的 sessionId 表示团队 id，memberSessionId 表示团队已登记的工作会话 id。
  const selectSession = useCallback(
    (sessionId: string, memberSessionId?: LooseOptional<string>): void => {
      selectTeamExecution(null)
      const state = getChatState()
      const memberId = memberSessionId?.trim()

      if (memberId) {
        const target = state.sessions.find((session) => session.id === memberId)
        if (!target || target.folderId !== sessionId) return
        const folder = state.folders.find((entry) => entry.id === target.folderId)
        if (
          !folder ||
          !folder.memberSessionIds.includes(memberId) ||
          isPresent(folder.archivedAt) ||
          findArchivedFolderMember(folder, memberId)
        )
          return
        if (state.activeFolderId === target.folderId && folder?.activeMemberSessionId === memberId)
          return
        setChatState((prev) => selectFolderMemberSession(prev, memberId))
        bumpConversationVersion()
        flushSessionCache(memberId)
        // 声明空间 → 运行态同步按绑定语义分派（宪章 §2 查表化）。
        void syncSelectedWorkspaceContextForSpace(target, rendererIpc)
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
      setChatState((prev) => {
        const activeId = toNullable(options?.sessionId?.trim()) ?? getDisplayedChatSession().id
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

  const setSessionModelSelection = useCallback(
    (
      provider: ChatProviderId,
      model: string,
      options?: { sessionId?: LooseOptional<string> }
    ): void => {
      // 显式选择固定到会话，即使等于当前默认值也不能折叠成「跟随默认」。
      const nextSelectedProvider = provider
      const nextSelectedModel = model.trim()

      setChatState((prev) => {
        const activeId = toNullable(options?.sessionId?.trim()) ?? getDisplayedChatSession().id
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
                  updatedAt: Date.now(),
                }
              : session
          ),
        }
      })
    },
    []
  )

  const renameSession = useCallback((sessionId: string, title: string): boolean => {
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
        if (state.activeFolderId === sessionId) bumpConversationVersion()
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
      if (
        !target ||
        !folder ||
        !folder.memberSessionIds.includes(memberSessionId) ||
        findArchivedFolderMember(folder, memberSessionId)
      )
        return
      if (isChatSessionBusy(target))
        throw new AppError('VALIDATION', readMessage(locale, 'sidebar.archiveWhileStreaming'))
      const release = chatSessionLifecycleOperations.begin(
        memberSessionId,
        readMessage(locale, 'sidebar.archiveAlreadyInProgress')
      )
      try {
        commitLifecycleChange((current) => archiveFolderMemberInChatState(current, memberSessionId))
        if (folder.activeMemberSessionId === memberSessionId && state.activeFolderId === folder.id)
          bumpConversationVersion()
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

  /** 显式恢复整条归档任务中的一个成员，沿用既有两轴归档语义。 */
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
      const wasActive = getChatState().activeFolderId === member.folderId
      commitLifecycleChange((state) => deleteFolderMemberFromChatState(state, member.id))
      clearPersistedSessionWorkspace(member.id)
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
        !folder ||
        (!findArchivedFolderMember(folder, memberSessionId) && !isPresent(folder.archivedAt))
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
