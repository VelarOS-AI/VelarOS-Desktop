/**
 * 聊天 Provider 与门面 hook。
 *
 * 状态一律在 chatStore（zustand，模块级、跨 HMR 保留），组件经 selector 订阅；
 * Provider 只做两件事：装配需要 React 编排的动作（流式/执行/会话管理），经单一
 * ChatRuntimeActionsContext 下发；挂接副作用（磁盘水合、持久化、压缩看门、网关桥接）。
 */
import React, { useCallback, useContext, useEffect, useMemo } from 'react'
import { isEmpty, isPresent, toNullable } from '@velaros-ai/core'
import { useStoreWithEqualityFn } from 'zustand/traditional'

import { useAppConfig } from '@hooks/app/provider/AppConfigProvider'
import { useChatConfig } from '@hooks/chat/config/useChatConfig'
import { useChatExecutionActions } from '@hooks/chat/runtime/hooks/useChatExecutionActions'
import { useChatMessagePaging } from '@hooks/chat/runtime/hooks/useChatMessagePaging'
import { useChatPersistence } from '@hooks/chat/runtime/hooks/useChatPersistence'
import { useChatSessionActions } from '@hooks/chat/runtime/hooks/useChatSessionActions'
import { useChatStreaming } from '@hooks/chat/runtime/hooks/useChatStreaming'
import { resolveChatSessionInteractionState } from '@hooks/chat/runtime/models/chatRuntimeLifecycle'
import {
  bumpChatConversationVersion,
  chatStore,
  type ChatStoreState,
  clearQueuedChatSubmissionsForSession,
  enqueueDeferredChatSubmission,
  getChatState,
  getCurrentChatSession,
  hasSelectedChatFolder,
  resolveSelectedChatSession,
  setChatQueueDrainVersion,
  setQueuedChatSubmissionsBySession,
  updateChatSession,
  useChatStore,
} from '@hooks/chat/runtime/models/chatStore'
import type { ChatMessage, ChatSession } from '@hooks/chat/runtime/models/chatTypes'
import { registerDebugTracePersistenceSink } from '@hooks/debug/debugTracePersistence'
import { exportDebugTraceStoreForSession } from '@hooks/debug/debugTraceSessionStore'
import { useLatest, useMemoizedFn } from '@hooks/generic'
import { useClosedSpaceRuntimeGateResolver } from '@hooks/workspace/useSpaceRuntimeGates'
import { useI18n } from '@/i18n'
import { rendererIpc } from '@/ipc'

import {
  getActiveFolder,
  getActiveFolderOrNull,
  getActiveSession,
  getActiveSessionOrNull,
  isFolderMemberArchived,
} from '../../../state/session/chatSessionState'
import { persistChatSessionToDiskNow } from '../useChatPersistence'
import { useWorkspaceMutationLock } from '../workspaceMutationLock'

import {
  type ChatContextSessionActionSlice,
  ChatRuntimeActionsContext,
  type ChatRuntimeActionsContextValue,
  type ChatSessionListContextValue,
  type UseChatReturn,
} from './chatContext'
import {
  aggregateFolderListItems,
  areChatSessionListStateSlicesEqual,
  type ChatSessionListStateSlice,
  type SidebarWorkspaceRuntimeGateResolver,
  toSidebarFolderGroups,
} from './chatSessionListItems.pure'
import { useChatDiskHydrateEffect } from './useChatDiskHydrate'
import { useChatGatewayBridges } from './useChatGatewayBridges'
import { useChatHandoffSuggestion } from './useChatHandoffSuggestion'
import { useChatPromptFeatureCallbacks } from './useChatPromptFeatureCallbacks'
import {
  selectQueuedSubmissionsForSession,
  useChatQueuedSubmissionDrainEffect,
} from './useChatQueuedSubmissionDrain'
import { useChatSupportedModelsGateEffect } from './useChatSupportedModelsGate'
import { useChatThinkingTranslation } from './useChatThinkingTranslation'
import { useChatWorkspaceFilesChangedSyncEffect } from './useChatWorkspaceFilesChangedSync'
import { useChatWorkspaceSessionSyncEffect } from './useChatWorkspaceSessionSync'
import { useEnsureSessionWorkspacePayloadsHydrated } from './useWorkspacePayloadHydration'

/** 当前会话 = 活跃 folder 的活跃成员；无真实会话时回落占位会话（占位不变式保证非空）。 */
function useCurrentChatSession(): ChatSession {
  const chat = useChatStore((state) => state.chat)
  const placeholder = useChatStore((state) => state.placeholder)

  return getActiveSessionOrNull(chat) ?? placeholder!.session
}

function selectCurrentChatSession(state: {
  chat: Parameters<typeof getActiveSessionOrNull>[0]
  placeholder: Nullable<{ session: ChatSession }>
}): ChatSession {
  return getActiveSessionOrNull(state.chat) ?? state.placeholder!.session
}

/**
 * 当前会话的外壳：身份、运行状态与工作区坐标——ChatProvider 只看这些。订阅整份会话的话，流式输出
 * 每一帧改消息内容，Provider 都要把全部 hook 重跑一遍、多出一次提交；逐字段取原始值，内容变化
 * 不再唤醒它。
 */
function useCurrentChatSessionShell(): {
  id: string
  status: ChatSession['runtime']['status']
  workspaceVersion: ChatSession['workspaceVersion']
  rootPath: ChatSession['rootPath']
  browserSiteUrl: ChatSession['browserSiteUrl']
  space: ChatSession['space']
} {
  const id = useChatStore((state) => selectCurrentChatSession(state).id)
  const status = useChatStore((state) => selectCurrentChatSession(state).runtime.status)
  const workspaceVersion = useChatStore((state) => selectCurrentChatSession(state).workspaceVersion)
  const rootPath = useChatStore((state) => selectCurrentChatSession(state).rootPath)
  const browserSiteUrl = useChatStore((state) => selectCurrentChatSession(state).browserSiteUrl)
  const space = useChatStore((state) => selectCurrentChatSession(state).space)
  return { id, status, workspaceVersion, rootPath, browserSiteUrl, space }
}

function ChatProvider({ children }: { children: React.ReactNode }): React.ReactElement {
  const { locale } = useI18n()
  const { execution, modelProvider } = useAppConfig()
  const defaultRunStrategy = execution.defaultRunStrategy
  const { config: chatConfig, isReady: isChatConfigReady } = useChatConfig()

  const isDiskSessionHydrated = useChatDiskHydrateEffect(defaultRunStrategy)

  const ensureSessionWorkspacePayloadsHydrated = useEnsureSessionWorkspacePayloadsHydrated()

  const { emitPromptFeaturesEnabled } = useChatPromptFeatureCallbacks()
  const workspaceMutationLock = useWorkspaceMutationLock(locale)

  const {
    pendingClientRequestRef,
    prepareSessionStreamStart,
    interruptActiveStream,
    discardSessionStreamState,
    flushSessionCache,
    markSessionStreaming,
    isSessionStreaming,
    setPendingClientRequest,
    flushAllPendingText,
  } = useChatStreaming({
    locale,
    runWorkspaceMutationQueued: workspaceMutationLock.runQueued,
    onPromptFeaturesEnabled: emitPromptFeaturesEnabled,
  })

  useChatPersistence(flushAllPendingText)

  useEffect(
    () =>
      registerDebugTracePersistenceSink(
        (sessionId, snapshot) => {
          updateChatSession(sessionId, (session) => {
            const nextSession: ChatSession = {
              ...session,
              debugNetworkTrace: snapshot.debugNetworkTrace,
              debugIpcTrace: snapshot.debugIpcTrace,
              updatedAt: Date.now(),
            }
            persistChatSessionToDiskNow(nextSession)
            return nextSession
          })
        },
        exportDebugTraceStoreForSession
      ),
    []
  )

  const {
    sendMessage,
    resolveConfirmation,
    stopStreaming,
    buildRewindPlanForMessage,
    rewindToMessage: rewindSessionToMessage,
  } = useChatExecutionActions({
    locale,
    pendingClientRequestRef,
    prepareSessionStreamStart,
    interruptActiveStream,
    discardSessionStreamState,
    enqueueDeferredSubmission: enqueueDeferredChatSubmission,
    ensureSessionWorkspacePayloadsHydrated,
    bumpConversationVersion: bumpChatConversationVersion,
    runWorkspaceMutationQueued: workspaceMutationLock.runQueued,
    runWorkspaceMutationExclusive: workspaceMutationLock.runExclusive,
    markSessionStreaming,
    isSessionStreaming,
    setPendingClientRequest,
  })
  const sendMessageRef = useLatest(sendMessage)

  useChatGatewayBridges({
    locale,
    prepareSessionStreamStart,
    markSessionStreaming,
    setPendingClientRequest,
    discardSessionStreamState,
    flushSessionCache,
    ensureSessionWorkspacePayloadsHydrated,
  })

  const rewindToMessage = useCallback(
    async (
      messageId: string,
      options?: { restoreFiles?: boolean; sessionId?: LooseOptional<string> }
    ): Promise<Nullable<ChatMessage>> => {
      // 排队提交是按**成员会话 id**存的（enqueue 时用的是 session.id），
      // 拿 activeFolderId 当 key 永远清不掉——回溯后那条排队消息还会照发。
      const sessionId = options?.sessionId?.trim() || getActiveSession(getChatState()).id
      const rewoundMessage = await rewindSessionToMessage(messageId, options)
      clearQueuedChatSubmissionsForSession(sessionId)

      return rewoundMessage
    },
    [rewindSessionToMessage]
  )

  const translateThinkingBlock = useChatThinkingTranslation({ locale, defaultRunStrategy })

  const sessionActions = useChatSessionActions({
    locale,
    flushSessionCache,
    bumpConversationVersion: bumpChatConversationVersion,
  })

  useChatHandoffSuggestion({
    locale,
    sessionActions,
    ensureSessionWorkspacePayloadsHydrated,
  })

  const dismissConversationCard = useMemoizedFn((itemId: string) => {
    const session = getActiveSession(getChatState())
    // 转交建议卡被「X」关闭等同于「暂不」：置 snoozed，本会话不再重弹。
    // 身份读会话卡自己的 kind（声明式闭集），不从 id 上嗅前缀。
    const isHandoffCard = session.runtime.conversationCards.some(
      (item) => item.id === itemId && item.kind === 'handoff-suggestion'
    )
    updateChatSession(session.id, (current) => ({
      ...current,
      runtime: {
        ...current.runtime,
        handoffSuggestion: isHandoffCard
          ? {
              ...current.runtime.handoffSuggestion,
              status: 'snoozed',
              armedCardId: null,
              snoozedAtEpoch: current.runtime.handoffSuggestion.governanceEpoch,
              snoozedAtMessageCount: current.messages.length,
              updatedAt: Date.now(),
            }
          : current.runtime.handoffSuggestion,
        conversationCards: current.runtime.conversationCards.filter((item) => item.id !== itemId),
      },
    }))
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
    chatProvider: chatConfig.provider,
    chatModel: chatConfig.model,
    isChatConfigReady,
    providerRuntimeConfigs: modelProvider.providerRuntimeConfigs,
  })

  // 等磁盘会话水合完成再同步 workspace root，否则启动期的占位会话会被当成用户切换会话，
  // 触发一次完整的项目发现扫描。
  useChatWorkspaceSessionSyncEffect({
    enabled: isDiskSessionHydrated,
    sessionId: currentSession.id,
    workspaceVersion: currentSession.workspaceVersion,
    activeWorkspaceContextRootPath: currentSession.rootPath,
    activeWorkspaceContextBrowserSiteUrl: currentSession.browserSiteUrl,
    activeWorkspaceContextSpace: currentSession.space,
    spaceSelectionApi: rendererIpc,
    ensureSessionWorkspacePayloadsHydrated,
  })
  useChatWorkspaceFilesChangedSyncEffect({
    enabled: isDiskSessionHydrated,
  })

  // @arch-guard:suspend code-style/prefer-meaningful-use-memo 理由：Context value 需要引用稳定；Provider 随 store 每次变更重渲染，不缓存会击穿全部动作消费方。
  const actionsValue = useMemo<ChatRuntimeActionsContextValue>(
    () => ({
      sendMessage,
      resolveConfirmation,
      stopStreaming,
      translateThinkingBlock,
      buildRewindPlanForMessage,
      rewindToMessage,
      dismissConversationCard,
      startNewChat: sessionActions.startNewChat,
      startNewEngineFolder: sessionActions.startNewEngineFolder,
      startNewFolder: sessionActions.startNewFolder,
      clearActiveSessionSelection: sessionActions.clearActiveSessionSelection,
      ensureSessionKind: sessionActions.ensureSessionKind,
      selectSession: sessionActions.selectSession,
      selectActiveSessionWorkspaceContext: sessionActions.selectActiveSessionWorkspaceContext,
      selectOrCreateActiveSessionProjectWorkspaceContext:
        sessionActions.selectOrCreateActiveSessionProjectWorkspaceContext,
      selectOrCreateActiveSessionBrowserWorkspaceContext:
        sessionActions.selectOrCreateActiveSessionBrowserWorkspaceContext,
      selectOrCreateActiveSessionSystemWorkspaceContext:
        sessionActions.selectOrCreateActiveSessionSystemWorkspaceContext,
      addWorkspaceToFolder: sessionActions.addWorkspaceToFolder,
      bindActiveSessionProject: sessionActions.bindActiveSessionProject,
      reorderSidebarFolders: sessionActions.reorderSidebarFolders,
      moveSidebarFolderMember: sessionActions.moveSidebarFolderMember,
      setSidebarFolderPinned: sessionActions.setSidebarFolderPinned,
      setSidebarFolderMemberPinned: sessionActions.setSidebarFolderMemberPinned,
      setSessionGoalMode: sessionActions.setSessionGoalMode,
      setSessionPureChatMode: sessionActions.setSessionPureChatMode,
      setSessionModel: sessionActions.setSessionModel,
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
      deletingSessionId: sessionActions.deletingSessionId,
      isLoadingOlderMessages,
      loadOlderMessages,
    }),
    [
      buildRewindPlanForMessage,
      dismissConversationCard,
      isLoadingOlderMessages,
      loadOlderMessages,
      resolveConfirmation,
      rewindToMessage,
      sendMessage,
      sessionActions.addWorkspaceToFolder,
      sessionActions.archiveSession,
      sessionActions.archiveWorkspace,
      sessionActions.bindActiveSessionProject,
      sessionActions.clearActiveSessionSelection,
      sessionActions.deleteSession,
      sessionActions.deleteWorkspace,
      sessionActions.deletingSessionId,
      sessionActions.ensureSessionKind,
      sessionActions.renameSession,
      sessionActions.reorderSidebarFolders,
      sessionActions.moveSidebarFolderMember,
      sessionActions.selectActiveSessionWorkspaceContext,
      sessionActions.selectOrCreateActiveSessionBrowserWorkspaceContext,
      sessionActions.selectOrCreateActiveSessionProjectWorkspaceContext,
      sessionActions.selectOrCreateActiveSessionSystemWorkspaceContext,
      sessionActions.selectSession,
      sessionActions.startNewEngineFolder,
      sessionActions.setSessionGoalMode,
      sessionActions.setSidebarFolderPinned,
      sessionActions.setSidebarFolderMemberPinned,
      sessionActions.setSessionModel,
      sessionActions.setSessionModelSelection,
      sessionActions.setSessionPureChatMode,
      sessionActions.startNewChat,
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
/**
 * 会话列表切片。
 *
 * **不按任何运行门过滤 folder**：启用门是可用性门，关门只该拒绝「跑」，把存量 folder 从列表里
 * 滤掉等于用一个可用性开关做数据可见性开关——磁盘上完好、侧边栏和归档页同时蒸发、用户既
 * 看不到也删不掉。门关着的工作区成员照常列出，只在对应成员项带 `runtimeGate` 裁决；同 folder
 * 的其他成员不受连带影响。
 */
function selectChatSessionListStateSlice(
  state: ChatStoreState,
  resolveSpaceRuntimeGate: SidebarWorkspaceRuntimeGateResolver
): ChatSessionListStateSlice {
  const folders = state.chat.folders
  const visibleFolderIds = new Set(folders.map((folder) => folder.id))
  const sessions = state.chat.sessions.filter((session) => visibleFolderIds.has(session.folderId))
  const items = aggregateFolderListItems(sessions, folders, resolveSpaceRuntimeGate)
  const allFolderGroups = toSidebarFolderGroups(sessions, folders, resolveSpaceRuntimeGate)
  const activeFolderId = state.chat.activeFolderId
  const activeSession = resolveSelectedChatSession(state)
  return {
    sessions: items,
    folderGroups: allFolderGroups.filter((group) => !isPresent(group.archivedAt)),
    archivedFolderGroups: allFolderGroups.filter((group) => isPresent(group.archivedAt)),
    archivedWorkspaceGroups: allFolderGroups.filter(
      (group) => !isPresent(group.archivedAt) && !isEmpty(group.archivedMembers)
    ),
    activeSessionId: activeFolderId,
    activeMemberSessionId: activeSession.id,
    diskSessionHydrated: state.diskSessionHydrated,
    isStreaming: items.some((item) => item.id === activeFolderId && item.isStreaming),
  }
}

function useChatSessionList(): ChatSessionListContextValue & ChatContextSessionActionSlice {
  const actions = useRequiredChatActions()
  const resolveSpaceRuntimeGate: SidebarWorkspaceRuntimeGateResolver =
    useClosedSpaceRuntimeGateResolver()
  const listSlice = useStoreWithEqualityFn(
    chatStore,
    (state) => selectChatSessionListStateSlice(state, resolveSpaceRuntimeGate),
    areChatSessionListStateSlicesEqual
  )

  return {
    ...actions,
    ...listSlice,
    deletingSessionId: actions.deletingSessionId,
  }
}

/** App 外壳需要的低频会话字段；值比较后流式 delta 不再触发根组件重渲染。 */
interface ChatAppShellSlice {
  currentSessionId: string
  /** 单一值 —— 仅剩聊天会话（开发工作台已随该轴一并移除）；页面路由仍按它判别可渲染性。 */
  currentSessionKind: 'chat'
  currentSessionFolderId: string
  currentSessionSpace: ChatSession['space']
  currentSessionRootPath: Nullable<string>
  currentSessionWorkspaceVersion: number
  /** 当前会话是否已有对话内容（消息或分页历史）。 */
  hasStartedChatSession: boolean
  hasConversation: boolean
  conversationVersion: number
  /** 当前 folder 成员的工作区投影（顶栏切换器消费的窄字段集）。 */
  activeFolderMemberProjections: ChatAppShellMemberProjection[]
}

interface ChatAppShellMemberProjection {
  id: string
  space: ChatSession['space']
  title: string
  rootPath: Nullable<string>
  browserSiteUrl: Nullable<string>
}

function selectChatAppShellSlice(state: ChatStoreState): ChatAppShellSlice {
  const currentSession = getCurrentChatSession(state)
  const hasActiveFolder = hasSelectedChatFolder(state.chat)
  const folder = hasActiveFolder ? toNullable(getActiveFolder(state.chat)) : null
  const byId = new Map(state.chat.sessions.map((session) => [session.id, session]))
  const members = folder
    ? folder.memberSessionIds
        .map((memberId) => byId.get(memberId))
        .filter(
          (session): session is ChatSession =>
            !!session && !isFolderMemberArchived(folder, session.id)
        )
    : []
  const memberSources = isEmpty(members) ? [currentSession] : members

  return {
    currentSessionId: currentSession.id,
    currentSessionKind: 'chat',
    currentSessionFolderId: currentSession.folderId,
    currentSessionSpace: currentSession.space,
    currentSessionRootPath: currentSession.rootPath,
    currentSessionWorkspaceVersion: currentSession.workspaceVersion,
    hasStartedChatSession:
      !isEmpty(currentSession.messages) || (currentSession.messagePaging?.totalCount ?? 0) > 0,
    hasConversation: hasActiveFolder,
    conversationVersion: state.conversationVersion,
    activeFolderMemberProjections: memberSources.map((member) => ({
      id: member.id,
      space: member.space,
      title: member.title,
      rootPath: member.rootPath,
      browserSiteUrl: member.browserSiteUrl,
    })),
  }
}

function areChatAppShellSlicesEqual(left: ChatAppShellSlice, right: ChatAppShellSlice): boolean {
  return (
    left.currentSessionId === right.currentSessionId &&
    left.currentSessionKind === right.currentSessionKind &&
    left.currentSessionFolderId === right.currentSessionFolderId &&
    left.currentSessionSpace === right.currentSessionSpace &&
    left.currentSessionRootPath === right.currentSessionRootPath &&
    left.currentSessionWorkspaceVersion === right.currentSessionWorkspaceVersion &&
    left.hasStartedChatSession === right.hasStartedChatSession &&
    left.hasConversation === right.hasConversation &&
    left.conversationVersion === right.conversationVersion &&
    left.activeFolderMemberProjections.length === right.activeFolderMemberProjections.length &&
    left.activeFolderMemberProjections.every((member, index) => {
      const next = right.activeFolderMemberProjections[index]
      return (
        !!next &&
        member.id === next.id &&
        member.space === next.space &&
        member.title === next.title &&
        member.rootPath === next.rootPath &&
        member.browserSiteUrl === next.browserSiteUrl
      )
    })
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
  const currentSession = useCurrentChatSession()
  const activeFolderId = chat.activeFolderId
  // 当前 folder 的全部成员会话（=各工作区）。右侧切换器据此列出系统/项目/浏览器多工作区。
  const activeFolderMembers = useMemo(() => {
    const folder = getActiveFolderOrNull(chat)
    if (!folder) return [currentSession]
    const byId = new Map(chat.sessions.map((session) => [session.id, session]))
    const members = folder.memberSessionIds
      .map((memberId) => byId.get(memberId))
      .filter(
        (session): session is typeof currentSession =>
          !!session && !isFolderMemberArchived(folder, session.id)
      )
    return isEmpty(members) ? [currentSession] : members
  }, [chat, currentSession])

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
    activeSessionId: activeFolderId,
    currentSession,
    activeFolderMembers,
    hasConversation: !!getActiveSessionOrNull(chat),
    messages: currentSession.messages,
    queuedMessages,
    isStreaming: currentSession.isStreaming,
    interactionState: resolveChatSessionInteractionState(currentSession),
    runtime: currentSession.runtime,
    trace: currentSession.trace,
    turnContexts: currentSession.turnContexts,
    executionGraph: currentSession.executionGraph,
    conversationVersion,
    hasOlderMessages: (currentSession.messagePaging?.loadedFromIndex ?? 0) > 0,
  }
}

export { ChatProvider, useChat, useChatAppShell, useChatSessionList }
export type { ChatSessionListItem } from './chatContext'
export type { ChatSessionInteractionState } from '@hooks/chat/runtime/models/chatRuntimeLifecycle'
export {
  isChatInteractionAwaiting,
  isChatInteractionBusy,
  isChatInteractionRunActive,
  resolveChatInteractionState,
  resolveChatSessionInteractionState,
} from '@hooks/chat/runtime/models/chatRuntimeLifecycle'
export type {
  ChatMessageRunMarker,
  ChatMessageRunMarkerStatus,
  ChatMessageRunMarkerTurnKind,
  ChatRunStatus,
  ChatRuntimeContextUsageEstimate,
  ChatRuntimeState,
  ChatSession,
  ChatState,
  ChatTraceEvent,
  ChatTraceEventKind,
  ChatTurnContextSnapshot,
} from '@hooks/chat/runtime/models/chatTypes'
