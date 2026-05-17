import { type RefObject,useMemo } from 'react'

import type { AppLocale, ChatMessage, ChatProviderId, WorkspaceRootEntry } from '@shared/types'
import type { ChatConversationState } from '@components/chat/conversation/layout/ChatConversationPane'
import { useScrollToBottom } from '@hooks/ui/useScrollToBottom'
import { getLiveTraceSummary } from '@utils/chat/chatTrace.utils'
import {
  formatWorkspacePathForDisplay,
  resolveWorkspacePath,
} from '@utils/workspace/workspacePath.utils'

import type { ChatRuntimeState, ChatSession, ChatTraceEvent } from '../runtime/models/chatTypes'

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
  runningLabel: string
  runtime: ChatRuntimeState
  trace: ChatTraceEvent[]
  workspaceRoots: WorkspaceRootEntry[]
  hasOlderMessages?: boolean
  isLoadingOlderMessages?: boolean
  onLoadOlderMessages?: () => void
}

interface UseChatConversationViewModelReturn {
  conversationState: ChatConversationState
  isLanding: boolean
  scrollRef: RefObject<Nullable<HTMLDivElement>>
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
  runningLabel,
  runtime,
  trace,
  workspaceRoots,
  hasOlderMessages,
  isLoadingOlderMessages,
  onLoadOlderMessages,
}: UseChatConversationViewModelOptions): UseChatConversationViewModelReturn {
  const lastMessage = messages.last
  const lastBlock = lastMessage?.blocks.last
  const lastQueuedMessage = queuedMessages.last
  const scrollKey = [
    currentSession.id,
    messages.length,
    lastMessage?.id ?? '',
    lastMessage?.blocks.length ?? 0,
    lastBlock?.type ?? '',
    lastBlock?.type === 'text' || lastBlock?.type === 'thinking' ? lastBlock.text.length : '',
    queuedMessages.length,
    lastQueuedMessage?.id ?? '',
    queuedComposerDrafts.length,
    queuedComposerDrafts[0]?.id ?? '',
    runtime.status,
    runtime.awaitingInputQuestion ?? '',
    runtime.awaitingConfirmationMessage ?? '',
    currentSession.workerThreads.length,
    currentSession.workerThreads.last?.updatedAt ?? '',
  ].join(':')
  const scrollRef = useScrollToBottom<HTMLDivElement>(scrollKey)
  const liveTraceSummary = useMemo(
    () =>
      getLiveTraceSummary(
        trace,
        locale,
        (path) =>
          formatWorkspacePathForDisplay(
            resolveWorkspacePath(path, activeWorkspaceRoot),
            workspaceRoots
          ),
        runtime.connectionRetryAttempt
      ),
    [activeWorkspaceRoot, locale, runtime.connectionRetryAttempt, trace, workspaceRoots]
  )
  const streamingAssistantMessage =
    isStreaming && messages.last?.role === 'assistant' ? messages.last : undefined
  const hasStreamingThinkingBlock =
    streamingAssistantMessage?.blocks.some((block) => block.type === 'thinking') ?? false
  const conversationState = useMemo<ChatConversationState>(
    () => ({
      sessionId: currentSession.id,
      messages,
      queuedMessages,
      messageRunMarkers: currentSession.messageRunMarkers,
      turnContexts: currentSession.turnContexts,
      workerThreads: currentSession.workerThreads,
      runtime,
      isStreaming,
      streamingAssistantMessageId: streamingAssistantMessage?.id,
      hasStreamingThinkingBlock,
      liveTraceSummary: liveTraceSummary || undefined,
      runningLabel,
      activeWorkspaceRoot,
      workspaceRoots,
      billingModel,
      hasOlderMessages,
      isLoadingOlderMessages,
      onLoadOlderMessages,
    }),
    [
      activeWorkspaceRoot,
      billingModel,
      currentSession.id,
      currentSession.messageRunMarkers,
      currentSession.turnContexts,
      currentSession.workerThreads,
      hasStreamingThinkingBlock,
      isStreaming,
      liveTraceSummary,
      messages,
      queuedMessages,
      runningLabel,
      runtime,
      streamingAssistantMessage?.id,
      workspaceRoots,
      hasOlderMessages,
      isLoadingOlderMessages,
      onLoadOlderMessages,
    ]
  )

  return {
    conversationState,
    isLanding: messages.isEmpty && queuedMessages.isEmpty && !isStreaming,
    scrollRef,
  }
}
