import { type RefObject, useEffect, useMemo } from 'react'
import type { ProjectRootEntry } from '@velaros/ipc'
import { type AppLocale, isConversationTurnInputMessage } from '@velaros/ipc/protocol'

import {
  type ConversationView,
  readConversationLiveActivity,
  useConversationTranslatorRuntime,
  useScrollToBottom,
} from '@velaros-ai/ui/conversation'
import { isEmpty, last, optionalWhen } from '@velaros-ai/velaros/core'
import type { ChatProviderId } from '@velaros-ai/velaros/model/contracts'

import {
  projectConversationMessageRunMarkerForUi,
  projectConversationRuntimeForUi,
  projectConversationWorkerThreadForUi,
  projectProductConversationMessageForUi,
  projectProductConversationMessagesForUi,
} from '@/runtime/conversation/projectProductConversationForUi'
import { DesktopFeatureIds, hasEnabledFeature } from '@/features/features/featureAvailability'
import { useFeatureCatalog } from '@/features/features/useFeatureCatalog'
import { useModelPricing } from '@/runtime/ModelPricingContext'
import {
  formatWorkspacePathForDisplay,
  resolveWorkspacePath,
} from '@/utils/workspace/workspacePath.utils'

import type { ChatMessage, ChatRuntimeState, ChatSession } from '../runtime/models/chatTypes'

import { repairEmptyConversationViewport } from './conversationViewportRepair'

const EmptyProjectRoots: ProjectRootEntry[] = []

interface QueuedComposerDraftSummary {
  id: string
}

interface UseChatConversationViewModelOptions {
  activeProjectRoot: Nullable<string>
  billingModel: Nullable<{
    provider: ChatProviderId
    model: string
  }>
  currentSession: ChatSession
  isStreaming: boolean
  locale: AppLocale
  messages: ChatMessage[]
  queuedComposerDrafts: QueuedComposerDraftSummary[]
  queuedMessages: ChatMessage[]
  preflightUserActionCardId?: LooseOptional<string>
  runningLabel: string
  runtime: ChatRuntimeState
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

function findLastUserMessage(messages: readonly ChatMessage[]): Nullable<ChatMessage> {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message && isConversationTurnInputMessage(message)) return message
  }

  return null
}

/** 只看当前输入之后实际在执行的工具。 */
function hasRunningTool(messages: readonly ChatMessage[]): boolean {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (!message || isConversationTurnInputMessage(message)) return false
    if (
      message.role === 'assistant' &&
      message.blocks.some(
        (block) =>
          (block.type === 'script-execution' && block.status === 'running') ||
          (block.type === 'tool-call' && block.isRunning)
      )
    )
      return true
  }
  return false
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
  projectRoots,
  hasOlderMessages,
  isLoadingOlderMessages,
  onLoadOlderMessages,
}: UseChatConversationViewModelOptions): UseChatConversationViewModelReturn {
  const { features } = useFeatureCatalog()
  const widgetsEnabled = hasEnabledFeature(features, DesktopFeatureIds.visualization)
  const { catalog: pricingCatalog } = useModelPricing()
  const conversationTranslator = useConversationTranslatorRuntime()
  // 空数组归一到模块级常量：空工作区在每次渲染都造新数组会让下游按引用比较的 memo 全部失效。
  const stableProjectRoots = isEmpty(projectRoots) ? EmptyProjectRoots : projectRoots
  const lastMessage = last(messages)
  const lastBlock = last(lastMessage?.blocks ?? [])
  const lastQueuedMessage = last(queuedMessages)
  const lastOutboundMessage = findLastUserMessage(queuedMessages) ?? findLastUserMessage(messages)
  const scrollScopeKey = currentSession.id
  const scrollKey = [
    scrollScopeKey,
    messages.length,
    lastMessage?.id ?? '',
    lastMessage?.blocks.length ?? 0,
    lastBlock?.type ?? '',
    lastBlock?.type === 'text' || lastBlock?.type === 'thinking' ? lastBlock.text.length : '',
    lastBlock?.type === 'interaction' ? lastBlock.status : '',
    queuedMessages.length,
    lastQueuedMessage?.id ?? '',
    queuedComposerDrafts.length,
    queuedComposerDrafts[0]?.id ?? '',
    preflightUserActionCardId ?? '',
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
  const { followLocked, scrollRef, setFollowLocked } = useScrollToBottom<HTMLDivElement>(
    scrollKey,
    autoScrollResetKey,
    {
      restoreKey: scrollScopeKey,
      rememberView: true,
    }
  )
  // 末尾引导会在终态重新归组；仅修复消息全部离开视口后的底部空白。
  useEffect(() => {
    const element = scrollRef.current
    if (isStreaming || !element) return
    const repair = () => repairEmptyConversationViewport(element)
    repair()
    const observer = new ResizeObserver(repair)
    if (element.firstElementChild) observer.observe(element.firstElementChild)
    return () => observer.disconnect()
  }, [isStreaming, currentSession.id, runtime.status, scrollRef])
  const streamingAssistantMessage = optionalWhen(
    isStreaming &&
      lastMessage?.role === 'assistant' &&
      lastMessage.timestamp >= (runtime.lastRunStartedAt ?? 0),
    lastMessage
  )
  const presentationRuntime = projectConversationRuntimeForUi(
    runtime.status === 'running' &&
      runtime.teamPhase !== 'collecting-context' &&
      runtime.teamPhase !== 'retrying-output' &&
      hasRunningTool(messages)
      ? { ...runtime, teamPhase: 'executing' }
      : runtime
  )
  const { liveTraceSummary, hasStreamingThinkingBlock } = readConversationLiveActivity(
    {
      runtime: presentationRuntime,
      message: streamingAssistantMessage
        ? projectProductConversationMessageForUi(streamingAssistantMessage)
        : undefined,
      waitMessage:
        presentationRuntime.teamPhase === 'collecting-context'
          ? conversationTranslator.translate(locale, 'status.phaseCollectingContext')
          : undefined,
      locale,
      pathFormatter: (path) =>
        formatWorkspacePathForDisplay(
          resolveWorkspacePath(path, activeProjectRoot),
          stableProjectRoots
        ),
    },
    conversationTranslator
  )
  const conversationIdentityState = {
    sessionId: currentSession.id,
    activeMemberSessionId: currentSession.id,
    supportsProjectFiles: hasEnabledFeature(features, DesktopFeatureIds.project),
  }
  const projectedMessages = useMemo(
    () => projectProductConversationMessagesForUi(messages, widgetsEnabled),
    [messages, widgetsEnabled]
  )
  const projectedQueuedMessages = useMemo(
    () => projectProductConversationMessagesForUi(queuedMessages, widgetsEnabled),
    [queuedMessages, widgetsEnabled]
  )
  const messageRunMarkers = useMemo(
    () =>
      currentSession.messageRunMarkers.map((marker) =>
        projectConversationMessageRunMarkerForUi(marker)
      ),
    [currentSession.messageRunMarkers]
  )

  const workerThreads = useMemo(
    () => currentSession.workerThreads.map(projectConversationWorkerThreadForUi),
    [currentSession.workerThreads]
  )
  const conversationMessageState = {
    messages: projectedMessages,
    queuedMessages: projectedQueuedMessages,
    messageRunMarkers,
    workerThreads,
  }

  const conversationRuntimeState = {
    runtime: presentationRuntime,
    isStreaming,
    streamingAssistantMessageId: streamingAssistantMessage?.id,
    hasStreamingThinkingBlock,
    liveTraceSummary,
    runningLabel,
  }
  const conversationWorkspaceState = {
    activeProjectRoot,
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
