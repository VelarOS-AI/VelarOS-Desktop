/**
 * 聊天 Provider 与门面 hook。
 *
 * 状态一律在 chatStore（zustand，模块级、跨 HMR 保留），组件经 selector 订阅；
 * Provider 只做两件事：装配需要 React 编排的动作（流式/执行/会话管理），经单一
 * ChatRuntimeActionsContext 下发；挂接副作用（磁盘水合、持久化、压缩看门、网关桥接）。
 */
import React, { useContext, useMemo } from 'react'
import { useLatest } from 'ahooks'
import { useStoreWithEqualityFn } from 'zustand/traditional'

import { isPresent, toNullable } from '@velaros-ai/velaros/core'

import { useAppConfig } from '@/hooks/app/provider/AppConfigProvider'
import { useChatConfig } from '@/hooks/chat/config/useChatConfig'
import { useChatExecutionActions } from '@/hooks/chat/runtime/hooks/useChatExecutionActions'
import { useChatMessagePaging } from '@/hooks/chat/runtime/hooks/useChatMessagePaging'
import { useChatPersistence } from '@/hooks/chat/runtime/hooks/useChatPersistence'
import { useChatSessionActions } from '@/hooks/chat/runtime/hooks/useChatSessionActions'
import { useChatStreaming } from '@/hooks/chat/runtime/hooks/useChatStreaming'
import { resolveChatSessionInteractionState } from '@/hooks/chat/runtime/models/chatRuntimeLifecycle'
import {
  bumpChatConversationVersion,
  chatStore,
  type ChatStoreState,
  enqueueDeferredChatSubmission,
  getDisplayedChatSession,
  setChatQueueDrainVersion,
  setQueuedChatSubmissionsBySession,
  useChatStore,
} from '@/hooks/chat/runtime/models/chatStore'
import type { ChatSession } from '@/hooks/chat/runtime/models/chatTypes'
import { useI18n } from '@/i18n/core/I18nContext'

import {
  type ChatContextSessionActionSlice,
  ChatRuntimeActionsContext,
  type ChatRuntimeActionsContextValue,
  type ChatSessionListContextValue,
  type UseChatReturn,
} from './chatContext'
import {
  areChatSessionListStateSlicesEqual,
  type ChatSessionListStateSlice,
  toChatSessionListItem,
  toSidebarFolderGroups,
  toVisibleChatSessionListItems,
} from './chatSessionListItems.pure'
import { useChatDiskHydrateEffect } from './useChatDiskHydrate'
import { useChatGatewayBridges } from './useChatGatewayBridges'
import {
  selectQueuedSubmissionsForSession,
  useChatQueuedSubmissionDrainEffect,
} from './useChatQueuedSubmissionDrain'
import { useChatSupportedModelsGateEffect } from './useChatSupportedModelsGate'
import { useChatThinkingTranslation } from './useChatThinkingTranslation'

/**
 * 当前会话的外壳：身份、运行状态与工作区坐标——ChatProvider 只看这些。订阅整份会话的话，流式输出
 * 每一帧改消息内容，Provider 都要把全部 hook 重跑一遍、多出一次提交；逐字段取原始值，内容变化
 * 不再唤醒它。
 */
function useCurrentChatSessionShell(): { id: string; status: ChatSession['runtime']['status'] } {
  const id = useChatStore((state) => getDisplayedChatSession(state).id)
  const status = useChatStore((state) => getDisplayedChatSession(state).runtime.status)
  return { id, status }
}

function ChatProvider({ children }: { children: React.ReactNode }): React.ReactElement {
  const { locale } = useI18n()
  const { modelProvider } = useAppConfig()
  const { config: chatConfig } = useChatConfig()

  useChatDiskHydrateEffect()

  const {
    prepareSessionStreamStart,
    interruptActiveStream,
    discardSessionStreamState,
    flushSessionCache,
    markSessionStreaming,
    isSessionStreaming,
    flushAllPendingEvents,
  } = useChatStreaming({ locale })

  useChatPersistence(flushAllPendingEvents)

  const { sendMessage, answerInteraction, stopStreaming } = useChatExecutionActions({
    locale,
    prepareSessionStreamStart,
    interruptActiveStream,
    discardSessionStreamState,
    enqueueDeferredSubmission: enqueueDeferredChatSubmission,
    markSessionStreaming,
    isSessionStreaming,
  })
  const sendMessageRef = useLatest(sendMessage)

  useChatGatewayBridges({
    locale,
    prepareSessionStreamStart,
    markSessionStreaming,
    discardSessionStreamState,
    flushSessionCache,
  })

  const translateThinkingBlock = useChatThinkingTranslation({ locale })

  const sessionActions = useChatSessionActions({
    locale,
    flushSessionCache,
    bumpConversationVersion: bumpChatConversationVersion,
  })

  const currentSession = useCurrentChatSessionShell()
  const queuedSubmissionsBySession = useChatStore((state) => state.queuedSubmissionsBySession)
  const queueDrainVersion = useChatStore((state) => state.queueDrainVersion)
  const nextQueuedSubmission = toNullable(
    selectQueuedSubmissionsForSession(queuedSubmissionsBySession, currentSession.id)[0]
  )

  const { isLoading: isLoadingOlderMessages, loadOlderMessages } = useChatMessagePaging({
    sessionId: currentSession.id,
  })

  useChatQueuedSubmissionDrainEffect({
    nextQueuedSubmission,
    currentSessionId: currentSession.id,
    runtimeStatus: currentSession.status,
    activeWorkspaceContextStreamActive: isSessionStreaming(currentSession.id),
    sendMessageRef,
    queueDrainVersion,
    setQueuedSubmissionsBySession: setQueuedChatSubmissionsBySession,
    setQueueDrainVersion: setChatQueueDrainVersion,
  })

  useChatSupportedModelsGateEffect({
    config: chatConfig,
    isProviderDirectoryReady: modelProvider.isReady,
    providerRuntimeConfigs: modelProvider.providerRuntimeConfigs,
  })

  // @arch-guard:suspend code-style/prefer-meaningful-use-memo 理由：Context value 需要引用稳定；Provider 随 store 每次变更重渲染，不缓存会击穿全部动作消费方。
  const actionsValue = useMemo<ChatRuntimeActionsContextValue>(
    () => ({
      sendMessage,
      answerInteraction,
      stopStreaming,
      translateThinkingBlock,
      startNewChat: sessionActions.startNewChat,
      ensureCurrentSession: sessionActions.ensureCurrentSession,
      setSessionPersonId: sessionActions.setSessionPersonId,
      startNewFolder: sessionActions.startNewFolder,
      clearActiveSessionSelection: sessionActions.clearActiveSessionSelection,
      selectSession: sessionActions.selectSession,
      reorderSidebarFolders: sessionActions.reorderSidebarFolders,
      moveSidebarFolderMember: sessionActions.moveSidebarFolderMember,
      setSidebarFolderPinned: sessionActions.setSidebarFolderPinned,
      setSidebarFolderMemberPinned: sessionActions.setSidebarFolderMemberPinned,
      setSessionGoalMode: sessionActions.setSessionGoalMode,
      setSessionModelSelection: sessionActions.setSessionModelSelection,
      renameSession: sessionActions.renameSession,
      archiveSession: sessionActions.archiveSession,
      unarchiveSession: sessionActions.unarchiveSession,
      deleteSession: sessionActions.deleteSession,
      archiveWorkspace: sessionActions.archiveWorkspace,
      unarchiveWorkspace: sessionActions.unarchiveWorkspace,
      unarchiveWorkspaceOnlyFromArchivedFolder:
        sessionActions.unarchiveWorkspaceOnlyFromArchivedFolder,
      deleteWorkspace: sessionActions.deleteWorkspace,
      pendingOperationIds: sessionActions.pendingOperationIds,
      isLoadingOlderMessages,
      loadOlderMessages,
    }),
    [
      answerInteraction,
      isLoadingOlderMessages,
      loadOlderMessages,
      sendMessage,
      sessionActions.archiveSession,
      sessionActions.archiveWorkspace,
      sessionActions.clearActiveSessionSelection,
      sessionActions.deleteSession,
      sessionActions.deleteWorkspace,
      sessionActions.pendingOperationIds,
      sessionActions.renameSession,
      sessionActions.reorderSidebarFolders,
      sessionActions.moveSidebarFolderMember,
      sessionActions.selectSession,
      sessionActions.setSessionGoalMode,
      sessionActions.setSidebarFolderPinned,
      sessionActions.setSidebarFolderMemberPinned,
      sessionActions.setSessionModelSelection,
      sessionActions.startNewChat,
      sessionActions.ensureCurrentSession,
      sessionActions.setSessionPersonId,
      sessionActions.startNewFolder,
      sessionActions.unarchiveSession,
      sessionActions.unarchiveWorkspace,
      sessionActions.unarchiveWorkspaceOnlyFromArchivedFolder,
      stopStreaming,
      translateThinkingBlock,
    ]
  )

  return (
    <ChatRuntimeActionsContext.Provider value={actionsValue}>
      {children}
    </ChatRuntimeActionsContext.Provider>
  )
}

function useRequiredChatActions(): ChatRuntimeActionsContextValue {
  const value = useContext(ChatRuntimeActionsContext)

  if (!value) {
    throw new RendererError('useChat must be used within ChatProvider')
  }

  return value
}

/**
 * 侧边栏低频切片：派生列表项/分组后按值比较，消息级高频变更（流式 delta 等）不触发
 * 消费方重渲染，仅列表结构/标题/流式标记变化时更新。
 */
/** 会话列表切片：列出全部 folder 与成员。 */
function selectChatSessionListStateSlice(state: ChatStoreState): ChatSessionListStateSlice {
  const folders = state.chat.folders
  const visibleFolderIds = new Set(folders.map((folder) => folder.id))
  const sessions = state.chat.sessions.filter(
    (session) => session.folderId === null || visibleFolderIds.has(session.folderId)
  )
  const items = toVisibleChatSessionListItems(sessions, folders)
  const allFolderGroups = toSidebarFolderGroups(sessions, folders)
  const activeSessionId = state.chat.activeSessionId
  return {
    sessions: items,
    folderGroups: allFolderGroups
      .filter((group) => !isPresent(group.archivedAt))
      .map((group) => ({
        ...group,
        members: group.members.filter((session) => !isPresent(session.archivedAt)),
      })),
    archivedFolderGroups: allFolderGroups.filter((group) => isPresent(group.archivedAt)),
    archivedSessions: sessions
      .filter(
        (session) =>
          isPresent(session.archivedAt) &&
          !folders.some((folder) => folder.id === session.folderId && isPresent(folder.archivedAt))
      )
      .map(toChatSessionListItem),
    activeSessionId: activeSessionId ?? '',
    diskSessionHydrated: state.diskSessionHydrated,
    isStreaming: sessions.some((session) => session.id === activeSessionId && session.isStreaming),
  }
}

function useChatSessionList(): ChatSessionListContextValue & ChatContextSessionActionSlice {
  const actions = useRequiredChatActions()
  const listSlice = useStoreWithEqualityFn(
    chatStore,
    selectChatSessionListStateSlice,
    areChatSessionListStateSlicesEqual
  )

  return {
    ...actions,
    ...listSlice,
    pendingOperationIds: actions.pendingOperationIds,
  }
}

/** App 外壳需要的低频会话字段；值比较后流式 delta 不再触发根组件重渲染。 */
interface ChatAppShellSlice {
  currentSessionId: string
  personId: Nullable<string>
  hasStartedChatSession: boolean
  hasConversation: boolean
  conversationVersion: number
}
function selectChatAppShellSlice(state: ChatStoreState): ChatAppShellSlice {
  const session = getDisplayedChatSession(state)
  return {
    currentSessionId: session.id,
    personId: session.personId,
    hasStartedChatSession:
      session.messages.length > 0 || (session.messagePaging?.totalCount ?? 0) > 0,
    hasConversation: state.chat.sessions.some((entry) => entry.id === session.id),
    conversationVersion: state.conversationVersion,
  }
}
function areChatAppShellSlicesEqual(left: ChatAppShellSlice, right: ChatAppShellSlice): boolean {
  return (
    left.currentSessionId === right.currentSessionId &&
    left.personId === right.personId &&
    left.hasStartedChatSession === right.hasStartedChatSession &&
    left.hasConversation === right.hasConversation &&
    left.conversationVersion === right.conversationVersion
  )
}

/** App 外壳门面：按域分组返回（session=低频切片，actions=动作集），避免扁平总线式解构。 */
function useChatAppShell(): {
  session: ChatAppShellSlice
  actions: ChatRuntimeActionsContextValue
} {
  const actions = useRequiredChatActions()
  const session = useStoreWithEqualityFn(
    chatStore,
    selectChatAppShellSlice,
    areChatAppShellSlicesEqual
  )

  return { session, actions }
}

function useChat(): UseChatReturn {
  const actions = useRequiredChatActions()
  const chat = useChatStore((state) => state.chat)
  const conversationVersion = useChatStore((state) => state.conversationVersion)
  const queuedSubmissionsBySession = useChatStore((state) => state.queuedSubmissionsBySession)
  const currentSession = useChatStore(getDisplayedChatSession)
  const activeSessionId = chat.activeSessionId
  const queuedMessages = useMemo(
    () =>
      selectQueuedSubmissionsForSession(queuedSubmissionsBySession, currentSession.id).map(
        (item) => item.message
      ),
    [currentSession.id, queuedSubmissionsBySession]
  )

  return {
    ...actions,
    sessions: chat.sessions,
    activeSessionId: activeSessionId ?? '',
    currentSession,
    hasConversation: chat.sessions.some((session) => session.id === currentSession.id),
    messages: currentSession.messages,
    queuedMessages,
    isStreaming: currentSession.isStreaming,
    interactionState: resolveChatSessionInteractionState(currentSession),
    runtime: currentSession.runtime,
    trace: currentSession.trace,
    turnContexts: currentSession.turnContexts,
    conversationVersion,
    hasOlderMessages: (currentSession.messagePaging?.loadedFromIndex ?? 0) > 0,
  }
}

export { ChatProvider, useChat, useChatAppShell, useChatSessionList }
export type { ChatSessionListItem } from './chatContext'
export type { ChatSessionInteractionState } from '@/hooks/chat/runtime/models/chatRuntimeLifecycle'
export {
  isChatInteractionAwaiting,
  isChatInteractionBusy,
  isChatInteractionRunActive,
  resolveChatInteractionState,
  resolveChatSessionInteractionState,
} from '@/hooks/chat/runtime/models/chatRuntimeLifecycle'
export type {
  ChatMessageRunMarker,
  ChatMessageRunMarkerStatus,
  ChatMessageRunMarkerTurnKind,
  ChatRunStatus,
  ChatRuntimeState,
  ChatSession,
  ChatState,
  ChatTraceEvent,
  ChatTraceEventKind,
  ChatTurnContextSnapshot,
} from '@/hooks/chat/runtime/models/chatTypes'
