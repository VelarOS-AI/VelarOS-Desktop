import { type RefObject, useCallback, useMemo } from 'react'

import type {
  AppLocale,
  ChatMessage,
  ChatProviderId,
  WorkspaceRootEntry,
} from '@velaros/core/types'

import type { ChatConversationState } from '@components/chat/conversation/layout/ChatConversationPane'
import { useScrollToBottom } from '@hooks/ui/useScrollToBottom'
import { getLiveTraceSummary } from '@utils/chat/chatTrace.utils'
import {
  formatWorkspacePathForDisplay,
  resolveWorkspacePath,
} from '@utils/workspace/workspacePath.utils'

import { buildSessionLineageContext } from '../runtime/hooks/useChat/pure'
import type { ChatRuntimeState, ChatSession, ChatTraceEvent } from '../runtime/models/chatTypes'

import {
  readChatConversationScrollPosition,
  saveChatConversationScrollPosition,
} from './chatConversationScrollPositionStore'

const EmptyWorkspaceRoots: WorkspaceRootEntry[] = []
const StartupTimingMarks = new Set<string>()

function markStartupTiming(label: string): void {
  if (!import.meta.env.DEV || StartupTimingMarks.has(label)) return

  StartupTimingMarks.add(label)
  performance.mark(`velaros:${label}`)
}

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
  conversationState: ChatConversationState
  isLanding: boolean
  scrollRef: RefObject<Nullable<HTMLDivElement>>
}

export function hasActiveStreamingThinkingBlock(message?: LooseOptional<ChatMessage>): boolean {
  const lastBlock = message?.blocks.last
  return message?.role === 'assistant' && lastBlock?.type === 'thinking' && !lastBlock.text.isBlank
}

function findLastUserMessage(messages: readonly ChatMessage[]): Nullable<ChatMessage> {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message?.role === 'user') return message
  }

  return null
}

export function resolveChatConversationScrollScopeKey(
  session: Pick<ChatSession, 'id' | 'activeWorkspaceContextId'>
): string {
  const workspaceContextId = session.activeWorkspaceContextId.trim()
  if (workspaceContextId.isBlank) return session.id

  return `${session.id}:workspace:${workspaceContextId}`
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
  const stableBillingModel = {
    provider: billingModel.provider,
    model: billingModel.model,
  }
  const stableWorkspaceRoots = workspaceRoots.length === 0 ? EmptyWorkspaceRoots : workspaceRoots
  const lastMessage = messages.last
  const lastBlock = lastMessage?.blocks.last
  const lastQueuedMessage = queuedMessages.last
  const lastOutboundMessage = findLastUserMessage(queuedMessages) ?? findLastUserMessage(messages)
  const lastStickyDockItem = runtime.stickyDockItems.last
  const lastAwaitingConfirmationUserActionCard = runtime.awaitingConfirmationUserActionCards.last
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
    currentSession.workerThreads.last?.updatedAt ?? '',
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
  const scrollRef = useScrollToBottom<HTMLDivElement>(scrollKey, autoScrollResetKey, {
    restoreKey: scrollScopeKey,
    readScrollTop: readPersistedScrollTop,
    writeScrollTop: savePersistedScrollTop,
  })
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
  const streamingAssistantMessage =
    optionalWhen((isStreaming && messages.last?.role === 'assistant'), messages.last)
  const hasStreamingThinkingBlock = hasActiveStreamingThinkingBlock(streamingAssistantMessage)
  const conversationIdentityState = {
    sessionId: currentSession.id,
    activeWorkspaceContextId: currentSession.activeWorkspaceContextId,
    space: currentSession.space,
    sessionLineage: buildSessionLineageContext(currentSession),
  }
  const conversationMessageState = {
    messages,
    queuedMessages,
    messageRunMarkers: currentSession.messageRunMarkers,
    turnContexts: currentSession.turnContexts,
    workerThreads: currentSession.workerThreads,
  }
  const conversationRuntimeState = {
    runtime,
    isStreaming,
    streamingAssistantMessageId: streamingAssistantMessage?.id,
    hasStreamingThinkingBlock,
    liveTraceSummary: liveTraceSummary || undefined,
    runningLabel,
  }
  const conversationWorkspaceState = {
    activeWorkspaceRoot,
    workspaceSourceRoot: currentSession.workspaceSourceRoot,
    workspaceRoots: stableWorkspaceRoots,
    billingModel: stableBillingModel,
  }
  const conversationPaginationState = {
    hasOlderMessages,
    isLoadingOlderMessages,
    onLoadOlderMessages,
  }
  const conversationState: ChatConversationState = {
    ...conversationIdentityState,
    ...conversationMessageState,
    ...conversationRuntimeState,
    ...conversationWorkspaceState,
    ...conversationPaginationState,
  }
  const isLanding = messages.isEmpty && queuedMessages.isEmpty && !isStreaming

  if (!isLanding) {
    markStartupTiming('chat-conversation-view-model:has-content')
  }

  return {
    conversationState,
    isLanding,
    scrollRef,
  }
}
