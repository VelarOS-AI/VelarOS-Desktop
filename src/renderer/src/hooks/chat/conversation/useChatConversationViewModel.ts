import { type RefObject, useCallback, useMemo } from 'react'
import { type AppLocale, isConversationTurnInputMessage } from '@velaros-ai/agent/protocol'
import { isBlank, isEmpty, last, optionalWhen } from '@velaros-ai/core'
import type { ChatProviderId } from '@velaros-ai/model/contracts'
import type { ProjectRootEntry } from '@velaros-ai/project/contracts'
import type { ConversationView } from '@velaros-ai/ui/conversation'

import { getWorkspaceSpaceDescriptor } from '@components/business/workspace/workspaceSpaceDescriptors'
import { useScrollToBottom } from '@hooks/ui/useScrollToBottom'
import { getLiveTraceSummary } from '@utils/chat/chatTrace.utils'
import { getThinkingStageLabel } from '@utils/chat/thinkingStageLabel.pure'
import {
  formatWorkspacePathForDisplay,
  resolveWorkspacePath,
} from '@utils/workspace/workspacePath.utils'
import {
  projectConversationMessageRunMarkerForUi,
  projectConversationRuntimeForUi,
  projectConversationTurnContextForUi,
  projectConversationWorkerThreadForUi,
  projectProductConversationMessagesForUi,
} from '@/runtime/conversation/projectProductConversationForUi'
import { useModelPricing } from '@/runtime/pricing/ModelPricingContext'

import { buildSessionLineageContext } from '../runtime/hooks/useChat/pure'
import type {
  ChatMessage,
  ChatRuntimeState,
  ChatSession,
  ChatTraceEvent,
} from '../runtime/models/chatTypes'

import {
  readChatConversationScrollPosition,
  saveChatConversationScrollPosition,
} from './chatConversationScrollPositionStore'

const EmptyProjectRoots: ProjectRootEntry[] = []

interface QueuedComposerDraftSummary {
  id: string
}

interface UseChatConversationViewModelOptions {
  activeProjectRoot: Nullable<string>
  billingModel: {
    provider: ChatProviderId
    model: string
  }
  currentSession: ChatSession
  isStreaming: boolean
  locale: AppLocale
  messages: ChatMessage[]
  queuedComposerDrafts: QueuedComposerDraftSummary[]
  queuedMessages: ChatMessage[]
  preflightUserActionCardId?: LooseOptional<string>
  runningLabel: string
  runtime: ChatRuntimeState
  trace: ChatTraceEvent[]
  projectRoots: ProjectRootEntry[]
  hasOlderMessages?: boolean
  isLoadingOlderMessages?: boolean
  onLoadOlderMessages?: () => void
}

interface UseChatConversationViewModelReturn {
  conversationState: ConversationView
  followLocked: boolean
  isLanding: boolean
  scrollRef: RefObject<Nullable<HTMLDivElement>>
  setFollowLocked: (locked: boolean) => void
}

function hasActiveStreamingThinkingBlock(message?: LooseOptional<ChatMessage>): boolean {
  const lastBlock = last(message?.blocks ?? [])
  return message?.role === 'assistant' && lastBlock?.type === 'thinking' && !isBlank(lastBlock.text)
}

function findLastUserMessage(messages: readonly ChatMessage[]): Nullable<ChatMessage> {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message && isConversationTurnInputMessage(message)) return message
  }

  return null
}

/**
 * 域：把会话运行态**组装成会话面板的单一 view model**，并挂上滚动跟随策略。
 *
 * ## 两个 key 是滚动行为的全部判据（改它们等于改滚动手感）
 *  - `scrollKey`：**"内容长高了"的指纹**。它把每一处会引起高度变化的量（消息数、最后一块的
 *    类型与长度、排队消息、正文卡片、等待交互文案、子 agent 线程…）拼成一个字符串；变了就意味着
 *    "如果用户正跟随底部，应当继续跟到底"。少拼一项 = 那类内容更新时不自动跟随（表现为流式
 *    输出跑到视窗外）；拼进易变但不影响高度的量 = 每帧都判定一次跟随，滚动被抢。
 *  - `autoScrollResetKey`：**"用户开始了新一轮"的指纹**（最后一条外发消息）。只有它变化才
 *    解除用户手动上滚造成的跟随锁定——否则用户翻历史时会被流式内容一直拽回底部。
 *
 * 具体的跟随/钉底判定权威在 `useScrollToBottom`：**scroll 事件是唯一权威**，本层只提供判据 key。
 */
export function useChatConversationViewModel({
  activeProjectRoot,
  billingModel,
  currentSession,
  isStreaming,
  locale,
  messages,
  queuedComposerDrafts,
  queuedMessages,
  preflightUserActionCardId = null,
  runningLabel,
  runtime,
  trace,
  projectRoots,
  hasOlderMessages,
  isLoadingOlderMessages,
  onLoadOlderMessages,
}: UseChatConversationViewModelOptions): UseChatConversationViewModelReturn {
  const { catalog: pricingCatalog } = useModelPricing()
  // 空数组归一到模块级常量：空工作区在每次渲染都造新数组会让下游按引用比较的 memo 全部失效。
  const stableProjectRoots = isEmpty(projectRoots) ? EmptyProjectRoots : projectRoots
  const lastMessage = last(messages)
  const lastBlock = last(lastMessage?.blocks ?? [])
  const lastQueuedMessage = last(queuedMessages)
  const lastOutboundMessage = findLastUserMessage(queuedMessages) ?? findLastUserMessage(messages)
  const lastConversationCard = last(runtime.conversationCards)
  const lastAwaitingConfirmationUserActionCard = last(runtime.awaitingConfirmationUserActionCards)
  const scrollScopeKey = currentSession.id
  const scrollKey = [
    scrollScopeKey,
    messages.length,
    lastMessage?.id ?? '',
    lastMessage?.blocks.length ?? 0,
    lastBlock?.type ?? '',
    lastBlock?.type === 'text' || lastBlock?.type === 'thinking' ? lastBlock.text.length : '',
    queuedMessages.length,
    lastQueuedMessage?.id ?? '',
    queuedComposerDrafts.length,
    queuedComposerDrafts[0]?.id ?? '',
    preflightUserActionCardId ?? '',
    runtime.conversationCards.length,
    lastConversationCard?.id ?? '',
    lastConversationCard?.createdAt ?? '',
    runtime.awaitingConfirmationUserActionCards.length,
    lastAwaitingConfirmationUserActionCard?.id ?? '',
    lastAwaitingConfirmationUserActionCard?.createdAt ?? '',
    runtime.status,
    runtime.awaitingInputQuestion ?? '',
    runtime.awaitingConfirmationMessage ?? '',
    currentSession.workerThreads.length,
    last(currentSession.workerThreads)?.updatedAt ?? '',
  ].join(':')
  const autoScrollResetKey = [
    scrollScopeKey,
    lastOutboundMessage?.id ?? '',
    lastOutboundMessage?.timestamp ?? '',
  ].join(':')
  const readPersistedScrollTop = useCallback(
    () => readChatConversationScrollPosition(scrollScopeKey),
    [scrollScopeKey]
  )
  const savePersistedScrollTop = useCallback(
    (scrollTop: number) => saveChatConversationScrollPosition(scrollScopeKey, scrollTop),
    [scrollScopeKey]
  )
  const { followLocked, scrollRef, setFollowLocked } = useScrollToBottom<HTMLDivElement>(
    scrollKey,
    autoScrollResetKey,
    {
      restoreKey: scrollScopeKey,
      readScrollTop: readPersistedScrollTop,
      writeScrollTop: savePersistedScrollTop,
    }
  )
  const liveTraceSummary = useMemo(
    () =>
      getLiveTraceSummary(
        trace,
        locale,
        (path) =>
          formatWorkspacePathForDisplay(
            resolveWorkspacePath(path, activeProjectRoot),
            stableProjectRoots
          ),
        runtime.connectionRetryAttempt
      ),
    [activeProjectRoot, locale, runtime.connectionRetryAttempt, stableProjectRoots, trace]
  )
  const streamingAssistantMessage = optionalWhen(
    isStreaming && last(messages)?.role === 'assistant',
    last(messages)
  )
  const hasStreamingThinkingBlock = hasActiveStreamingThinkingBlock(streamingAssistantMessage)
  // 思考块流式时，取其首句/小标题当阶段名，盖过默认的「思考中」；否则回退到 trace 摘要。
  const thinkingStageLabel =
    hasStreamingThinkingBlock && lastBlock?.type === 'thinking'
      ? getThinkingStageLabel(lastBlock.text)
      : null
  const effectiveLiveTraceSummary = thinkingStageLabel || liveTraceSummary
  const conversationIdentityState = {
    sessionId: currentSession.id,
    activeMemberSessionId: currentSession.id,
    supportsProjectFiles: getWorkspaceSpaceDescriptor(currentSession.space).supportsProjectFiles,
    sessionLineage: buildSessionLineageContext(currentSession),
  }
  const conversationMessageState = {
    messages: projectProductConversationMessagesForUi(messages),
    queuedMessages: projectProductConversationMessagesForUi(queuedMessages),
    messageRunMarkers: currentSession.messageRunMarkers.map(
      projectConversationMessageRunMarkerForUi
    ),
    turnContexts: currentSession.turnContexts.map(projectConversationTurnContextForUi),
    workerThreads: currentSession.workerThreads.map(projectConversationWorkerThreadForUi),
  }
  const conversationRuntimeState = {
    runtime: projectConversationRuntimeForUi(runtime),
    isStreaming,
    streamingAssistantMessageId: streamingAssistantMessage?.id,
    hasStreamingThinkingBlock,
    liveTraceSummary: effectiveLiveTraceSummary || undefined,
    runningLabel,
  }
  const conversationWorkspaceState = {
    activeProjectRoot,
    workspaceSourceRoot: currentSession.workspaceSourceRoot,
    projectRoots: stableProjectRoots,
    billingModel,
    pricingCatalog,
  }
  const conversationPaginationState = {
    hasOlderMessages,
    isLoadingOlderMessages,
    onLoadOlderMessages,
  }
  const conversationState: ConversationView = {
    ...conversationIdentityState,
    ...conversationMessageState,
    ...conversationRuntimeState,
    ...conversationWorkspaceState,
    ...conversationPaginationState,
  }
  const isLanding = isEmpty(messages) && isEmpty(queuedMessages) && !isStreaming

  return {
    conversationState,
    followLocked,
    isLanding,
    scrollRef,
    setFollowLocked,
  }
}
