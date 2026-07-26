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

import { useSystemConfig } from '@hooks/app/provider/AppConfigProvider'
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
  resolveCurrentChatSessionForSurface,
  setChatQueueDrainVersion,
  setQueuedChatSubmissionsBySession,
  updateChatSession,
  useChatStore,
} from '@hooks/chat/runtime/models/chatStore'
import { getChatStreamScopeId } from '@hooks/chat/runtime/models/chatStreamingStore'
import type {
  ChatFolderSurfaceScope,
  ChatMessage,
  ChatSession,
} from '@hooks/chat/runtime/models/chatTypes'
import { registerDebugTracePersistenceSink } from '@hooks/debug/debugTracePersistence'
import { useLatest, useMemoizedFn } from '@hooks/generic'
import { useI18n } from '@/i18n'
import { rendererIpc } from '@/ipc'

import {
  getActiveFolder,
  getActiveFolderForSurface,
  getActiveFolderIdForSurface,
  getActiveSession,
  getActiveSessionForSurface,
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
  toSidebarFolderGroups,
} from './chatSessionListItems.pure'
import { HandoffSuggestionCardIdPrefix } from './handoffSuggestion.pure'
import { useChatContextCompaction } from './useChatContextCompaction'
import { useChatDiskHydrateEffect } from './useChatDiskHydrate'
import { useChatGatewayBridges } from './useChatGatewayBridges'
import { useChatHandoffSuggestion } from './useChatHandoffSuggestion'
import {
  selectQueuedSubmissionsForSession,
  useChatQueuedSubmissionDrainEffect,
} from './useChatQueuedSubmissionDrain'
import { useChatRuntimeModelSyncCallbacks } from './useChatRuntimeModelCallbacks'
import { useChatSupportedModelsGateEffect } from './useChatSupportedModelsGate'
import { useChatThinkingTranslation } from './useChatThinkingTranslation'
import { useChatWorkspaceCrewRunProjectionSyncEffect } from './useChatWorkspaceCrewRunProjectionSync'
import { useChatWorkspaceFilesChangedSyncEffect } from './useChatWorkspaceFilesChangedSync'
import { useChatWorkspaceSessionSyncEffect } from './useChatWorkspaceSessionSync'
import { useEnsureSessionWorkspacePayloadsHydrated } from './useWorkspacePayloadHydration'

/** 当前会话 = 活跃 folder 的活跃成员；无真实会话时回落占位会话（占位不变式保证非空）。 */
function useCurrentChatSession(surfaceScope?: LooseOptional<ChatFolderSurfaceScope>): ChatSession {
  const chat = useChatStore((state) => state.chat)
  const placeholder = useChatStore((state) => state.placeholder)
  const scopedSession = getActiveSessionForSurface(chat, surfaceScope)
  if (scopedSession) return scopedSession
  if (surfaceScope) return resolveCurrentChatSessionForSurface({ chat, placeholder }, surfaceScope)

  return placeholder!.session
}

function ChatProvider({ children }: { children: React.ReactNode }): React.ReactElement {
  const { locale } = useI18n()
  const { execution, modelProvider } = useSystemConfig()
  const defaultRunStrategy = execution.defaultRunStrategy
  const { config: chatConfig, isReady: isChatConfigReady } = useChatConfig()
  const chatConfigRef = useLatest(chatConfig)

  const chat = useChatStore((state) => state.chat)
  const isDiskSessionHydrated = useChatDiskHydrateEffect(defaultRunStrategy)

  const ensureSessionWorkspacePayloadsHydrated = useEnsureSessionWorkspacePayloadsHydrated()

  const { compactSessionContext, restoreContextView } = useChatContextCompaction({
    ensureSessionWorkspacePayloadsHydrated,
  })

  const { syncFallbackRuntimeModel, emitPromptFeaturesEnabled, emitPromptFeaturesDisabled } =
    useChatRuntimeModelSyncCallbacks({ chatConfigRef })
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
    onRuntimeModelFallback: syncFallbackRuntimeModel,
    onPromptFeaturesEnabled: emitPromptFeaturesEnabled,
    onPromptFeaturesDisabled: emitPromptFeaturesDisabled,
  })

  useChatPersistence(flushAllPendingText)
  useChatWorkspaceCrewRunProjectionSyncEffect({
    activeSessionId: chat.activeFolderId,
    enabled: isDiskSessionHydrated,
    sessions: chat.sessions,
  })

  useEffect(
    () =>
      registerDebugTracePersistenceSink((sessionId, snapshot) => {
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
      }),
    []
  )

  const {
    sendMessage,
    resolveConfirmation,
    stopStreaming,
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
    compactSessionContext,
  })

  const rewindToMessage = useCallback(
    async (
      messageId: string,
      options?: { restoreFiles?: boolean; sessionId?: LooseOptional<string> }
    ): Promise<Nullable<ChatMessage>> => {
      const sessionId = options?.sessionId?.trim() || getChatState().activeFolderId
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

  const dismissStickyDockItem = useMemoizedFn((itemId: string) => {
    const session = getActiveSession(getChatState())
    // 转交建议卡被「X」关闭等同于「暂不」：置 snoozed，让降级看门冷却后仍可重弹，避免卡死在 armed。
    const isHandoffCard = itemId.startsWith(HandoffSuggestionCardIdPrefix)
    updateChatSession(session.id, (current) => ({
      ...current,
      runtime: {
        ...current.runtime,
        handoffSuggestion: isHandoffCard
          ? {
              ...current.runtime.handoffSuggestion,
              status: 'snoozed',
              armedCardId: null,
              snoozedAtGenerations: current.runtime.handoffSuggestion.compactionGenerations,
              snoozedAtMessageCount: current.messages.length,
              updatedAt: Date.now(),
            }
          : current.runtime.handoffSuggestion,
        stickyDockItems: current.runtime.stickyDockItems.filter((item) => item.id !== itemId),
      },
    }))
  })

  const currentSession = useCurrentChatSession()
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
    runtimeStatus: currentSession.runtime.status,
    contextCompactionStatus: currentSession.runtime.contextCompaction.status,
    activeWorkspaceContextStreamActive: isSessionStreaming(getChatStreamScopeId(currentSession.id)),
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
    workspaceRootApi: rendererIpc.workspace,
    ensureSessionWorkspacePayloadsHydrated,
  })
  useChatWorkspaceFilesChangedSyncEffect({
    enabled: isDiskSessionHydrated,
  })

  // @arch-guard:suspend velaros/code-style/prefer-meaningful-use-memo 理由：Context value 需要引用稳定；Provider 随 store 每次变更重渲染，不缓存会击穿全部动作消费方。
  const actionsValue = useMemo<ChatRuntimeActionsContextValue>(
    () => ({
      sendMessage,
      restoreContextView,
      resolveConfirmation,
      stopStreaming,
      translateThinkingBlock,
      rewindToMessage,
      dismissStickyDockItem,
      startNewChat: sessionActions.startNewChat,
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
      deleteWorkspace: sessionActions.deleteWorkspace,
      deletingSessionId: sessionActions.deletingSessionId,
      isLoadingOlderMessages,
      loadOlderMessages,
    }),
    [
      dismissStickyDockItem,
      isLoadingOlderMessages,
      loadOlderMessages,
      resolveConfirmation,
      restoreContextView,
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
interface ChatSurfaceSelectionOptions {
  surfaceScope?: LooseOptional<ChatFolderSurfaceScope>
}

function getCurrentChatSessionForSurface(
  state: ChatStoreState,
  surfaceScope?: LooseOptional<ChatFolderSurfaceScope>
): ChatSession {
  return resolveCurrentChatSessionForSurface(state, surfaceScope)
}

function hasSelectedChatFolderForSurface(
  chat: ChatStoreState['chat'],
  surfaceScope?: LooseOptional<ChatFolderSurfaceScope>
): boolean {
  return !!getActiveSessionForSurface(chat, surfaceScope)
}

function selectChatSessionListStateSlice(
  state: ChatStoreState,
  surfaceScope?: LooseOptional<ChatFolderSurfaceScope>
): ChatSessionListStateSlice {
  const items = aggregateFolderListItems(state.chat.sessions, state.chat.folders)
  const allFolderGroups = toSidebarFolderGroups(state.chat.sessions, state.chat.folders)
  const activeFolderId = getActiveFolderIdForSurface(state.chat, surfaceScope)
  const activeSession = getCurrentChatSessionForSurface(state, surfaceScope)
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

function useChatSessionList(
  options: ChatSurfaceSelectionOptions = {}
): ChatSessionListContextValue & ChatContextSessionActionSlice {
  const actions = useRequiredChatActions()
  const listSlice = useStoreWithEqualityFn(
    chatStore,
    (state) => selectChatSessionListStateSlice(state, options.surfaceScope),
    areChatSessionListStateSlicesEqual
  )

  return {
    ...actions,
    ...listSlice,
    deletingSessionId: actions.deletingSessionId,
  }
}

/** 动作门面：只取动作集合，不订阅任何会话状态（消费方自行用细粒度 selector 订阅）。 */
function useChatActions(): ChatRuntimeActionsContextValue {
  return useRequiredChatActions()
}

/** App 外壳需要的低频会话字段；值比较后流式 delta 不再触发根组件重渲染。 */
export interface ChatAppShellSlice {
  currentSessionId: string
  currentSessionKind: ChatSession['kind']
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

export interface ChatAppShellMemberProjection {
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
    currentSessionKind: currentSession.kind,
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

function useChat(options: ChatSurfaceSelectionOptions = {}): UseChatReturn {
  const actions = useRequiredChatActions()
  const chat = useChatStore((state) => state.chat)
  const conversationVersion = useChatStore((state) => state.conversationVersion)
  const queuedSubmissionsBySession = useChatStore((state) => state.queuedSubmissionsBySession)
  const currentSession = useCurrentChatSession(options.surfaceScope)
  const activeFolderId = getActiveFolderIdForSurface(chat, options.surfaceScope)
  const scopedActionSessionId =
    options.surfaceScope && chat.sessions.some((session) => session.id === currentSession.id)
      ? currentSession.id
      : null
  const actionsForSurface = useMemo(() => {
    if (!scopedActionSessionId) return actions

    return {
      ...actions,
      sendMessage: (
        submission: Parameters<typeof actions.sendMessage>[0],
        actionOptions?: Parameters<typeof actions.sendMessage>[1]
      ) =>
        actions.sendMessage(submission, {
          ...actionOptions,
          sessionId: actionOptions?.sessionId ?? scopedActionSessionId,
        }),
      resolveConfirmation: (
        approved: Parameters<typeof actions.resolveConfirmation>[0],
        rejectionMessage?: Parameters<typeof actions.resolveConfirmation>[1],
        actionOptions?: Parameters<typeof actions.resolveConfirmation>[2]
      ) =>
        actions.resolveConfirmation(approved, rejectionMessage, {
          ...actionOptions,
          sessionId: actionOptions?.sessionId ?? scopedActionSessionId,
        }),
      stopStreaming: (actionOptions?: Parameters<typeof actions.stopStreaming>[0]) =>
        actions.stopStreaming({
          ...actionOptions,
          sessionId: actionOptions?.sessionId ?? scopedActionSessionId,
        }),
      rewindToMessage: (
        messageId: Parameters<typeof actions.rewindToMessage>[0],
        actionOptions?: Parameters<typeof actions.rewindToMessage>[1]
      ) =>
        actions.rewindToMessage(messageId, {
          ...actionOptions,
          sessionId: actionOptions?.sessionId ?? scopedActionSessionId,
        }),
      setSessionGoalMode: (
        enabled: Parameters<typeof actions.setSessionGoalMode>[0],
        actionOptions?: Parameters<typeof actions.setSessionGoalMode>[1]
      ) =>
        actions.setSessionGoalMode(enabled, {
          ...actionOptions,
          sessionId: actionOptions?.sessionId ?? scopedActionSessionId,
        }),
      setSessionPureChatMode: (
        enabled: Parameters<typeof actions.setSessionPureChatMode>[0],
        actionOptions?: Parameters<typeof actions.setSessionPureChatMode>[1]
      ) =>
        actions.setSessionPureChatMode(enabled, {
          ...actionOptions,
          sessionId: actionOptions?.sessionId ?? scopedActionSessionId,
        }),
      setSessionModel: (
        model: Parameters<typeof actions.setSessionModel>[0],
        defaultModel: Parameters<typeof actions.setSessionModel>[1],
        actionOptions?: Parameters<typeof actions.setSessionModel>[2]
      ) =>
        actions.setSessionModel(model, defaultModel, {
          ...actionOptions,
          sessionId: actionOptions?.sessionId ?? scopedActionSessionId,
        }),
      setSessionModelSelection: (
        provider: Parameters<typeof actions.setSessionModelSelection>[0],
        model: Parameters<typeof actions.setSessionModelSelection>[1],
        defaultSelection: Parameters<typeof actions.setSessionModelSelection>[2],
        actionOptions?: Parameters<typeof actions.setSessionModelSelection>[3]
      ) =>
        actions.setSessionModelSelection(provider, model, defaultSelection, {
          ...actionOptions,
          sessionId: actionOptions?.sessionId ?? scopedActionSessionId,
        }),
    }
  }, [actions, scopedActionSessionId])

  // 当前 folder 的全部成员会话（=各工作区）。右侧切换器据此列出系统/项目/浏览器多工作区。
  const activeFolderMembers = useMemo(() => {
    const folder = getActiveFolderForSurface(chat, options.surfaceScope)
    if (!folder) return [currentSession]
    const byId = new Map(chat.sessions.map((session) => [session.id, session]))
    const members = folder.memberSessionIds
      .map((memberId) => byId.get(memberId))
      .filter(
        (session): session is typeof currentSession =>
          !!session && !isFolderMemberArchived(folder, session.id)
      )
    return isEmpty(members) ? [currentSession] : members
  }, [chat, currentSession, options.surfaceScope])

  const queuedMessages = useMemo(
    () =>
      selectQueuedSubmissionsForSession(queuedSubmissionsBySession, currentSession.id).map(
        (item) => item.message
      ),
    [currentSession.id, queuedSubmissionsBySession]
  )

  return {
    ...actionsForSurface,
    sessions: chat.sessions,
    activeSessionId: activeFolderId,
    currentSession,
    activeFolderMembers,
    hasConversation: hasSelectedChatFolderForSurface(chat, options.surfaceScope),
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

export { ChatProvider, useChat, useChatActions, useChatAppShell, useChatSessionList }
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
  ChatSessionKind,
  ChatState,
  ChatTraceEvent,
  ChatTraceEventKind,
  ChatTurnContextSnapshot,
} from '@hooks/chat/runtime/models/chatTypes'
