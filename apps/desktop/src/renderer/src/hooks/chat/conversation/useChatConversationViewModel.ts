import { type RefObject, useCallback, useMemo } from 'react'
import type { ConversationView } from '@velaros-ai/conversation-ui'
import { isBlank, isEmpty, last, optionalWhen } from '@velaros-ai/core'
import type { AppLocale } from '@velaros-ai/core/types'
import type { ChatProviderId } from '@velaros-ai/model-runtime/contracts'
import type { WorkspaceRootEntry } from '@velaros-ai/workspace/contracts'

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

const EmptyWorkspaceRoots: WorkspaceRootEntry[] = []

interface QueuedComposerDraftSummary {
  id: string
}

interface UseChatConversationViewModelOptions {
  activeWorkspaceRoot: Nullable<string>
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
  workspaceRoots: WorkspaceRootEntry[]
  hasOlderMessages?: boolean
  isLoadingOlderMessages?: boolean
  onLoadOlderMessages?: () => void
}

export interface UseChatConversationViewModelReturn {
  conversationState: ConversationView
  followLocked: boolean
  isLanding: boolean
  scrollRef: RefObject<Nullable<HTMLDivElement>>
  setFollowLocked: (locked: boolean) => void
}

export function hasActiveStreamingThinkingBlock(message?: LooseOptional<ChatMessage>): boolean {
  const lastBlock = last(message?.blocks ?? [])
  return message?.role === 'assistant' && lastBlock?.type === 'thinking' && !isBlank(lastBlock.text)
}

function findLastUserMessage(messages: readonly ChatMessage[]): Nullable<ChatMessage> {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message?.role === 'user') return message
  }

  return null
}

export function resolveChatConversationScrollScopeKey(session: Pick<ChatSession, 'id'>): string {
  // member=session：会话即工作区，滚动 scope key 就是 sessionId。
  return session.id
}

export function useChatConversationViewModel({
  activeWorkspaceRoot,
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
  workspaceRoots,
  hasOlderMessages,
  isLoadingOlderMessages,
  onLoadOlderMessages,
}: UseChatConversationViewModelOptions): UseChatConversationViewModelReturn {
  const { catalog: pricingCatalog } = useModelPricing()
  const stableBillingModel = {
    provider: billingModel.provider,
    model: billingModel.model,
  }
  const stableWorkspaceRoots = workspaceRoots.length === 0 ? EmptyWorkspaceRoots : workspaceRoots
  const lastMessage = last(messages)
  const lastBlock = last(lastMessage?.blocks ?? [])
  const lastQueuedMessage = last(queuedMessages)
  const lastOutboundMessage = findLastUserMessage(queuedMessages) ?? findLastUserMessage(messages)
  const lastStickyDockItem = last(runtime.stickyDockItems)
  const lastAwaitingConfirmationUserActionCard = last(runtime.awaitingConfirmationUserActionCards)
  const scrollScopeKey = resolveChatConversationScrollScopeKey(currentSession)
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
    runtime.stickyDockItems.length,
    lastStickyDockItem?.id ?? '',
    lastStickyDockItem?.createdAt ?? '',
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
            resolveWorkspacePath(path, activeWorkspaceRoot),
            stableWorkspaceRoots
          ),
        runtime.connectionRetryAttempt
      ),
    [activeWorkspaceRoot, locale, runtime.connectionRetryAttempt, stableWorkspaceRoots, trace]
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
    supportsWorkspaceFiles: getWorkspaceSpaceDescriptor(currentSession.space)
      .supportsWorkspaceFiles,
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
    activeWorkspaceRoot,
    workspaceSourceRoot: currentSession.workspaceSourceRoot,
    workspaceRoots: stableWorkspaceRoots,
    billingModel: stableBillingModel,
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
