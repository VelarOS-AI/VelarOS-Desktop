import {
  Fragment,
  type KeyboardEvent as ReactKeyboardEvent,
  memo,
  type PointerEvent as ReactPointerEvent,
  type ReactElement,
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
} from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'

import type {
  ChatMessage,
  ChatProviderId,
  SessionLineageContext,
  ToolCallBlock as ToolCallBlockType,
  UserActionCardResult,
  WorkspaceRootEntry,
} from '@velaros/core/types'
import type { TimerLease } from '@velaros/core/utils/TimerScope'

import { MessageBubble } from '@components/chat/conversation/bubbles/MessageBubble'
import type { FileChangeSummaryListEntry } from '@components/chat/conversation/files/FileChangeSummaryList'
import type { GoalCompletionActivitySummary } from '@components/chat/conversation/models/messageBubbleRenderModel'
import type { BrowserScreenshotDisplayMode } from '@components/chat/conversation/tools/BrowserScreenshotGroup'
import type {
  ChatMessageRunMarker,
  ChatTurnContextSnapshot,
} from '@hooks/chat/runtime/models/chatTypes'
import { useTimerScope } from '@hooks/generic'
import { resolveVirtualOlderMessageLoadGate } from '@utils/chat/chatConversationScroll.utils'
import type {
  ChatInlineNoticeMeta,
  ChatInlineNoticeRuntimeSource,
} from '@utils/chat/chatStatus.utils'
import type { SectionMetric } from '@utils/dom/scrollBehavior.utils'

const EmptyRuntimeCostContexts: ChatTurnContextSnapshot[] = []
const StartupTimingMarks = new Set<string>()
const VirtualMessageGap = 8
const VirtualDataPreloadPx = 24000
const VirtualDataImmediateLoadPx = 2400
const VirtualOlderLoadIdleDelayMs = 180
const VirtualizationMinMessageCount = 20
const VirtualRenderOverscanItems = 12
const VirtualEdgeScrollReconcilePasses = 4
const VirtualBottomScrollReconcileDelayMs = 520
const VirtualSectionSmoothScrollMaxDistancePx = 1600
const VirtualUserLayoutAnchorHoldMs = 2000
const VirtualUserLayoutAnchorRestorePasses = 8
const VirtualUserLayoutAnchorTolerancePx = 1
const VirtualTopLoaderHeight = 48
const VirtualTopLoaderKey = 'virtual-older-loader'
const VirtualMeasureOverflowSelector = '[data-chat-virtual-measure-overflow="true"]'
const VirtualScrollAnchorToggleSelector = '[aria-expanded]'
const EstimatedTextCharsPerLine = 76
const EstimatedLineHeight = 22
const EstimatedAssistantBaseHeight = 132
const EstimatedUserBaseHeight = 92
const EstimatedToolBlockHeight = 104
const EstimatedAttachmentHeight = 72
const MaxEstimatedMessageHeight = 2400
const SectionSnapThreshold = 12

function markStartupTiming(label: string): void {
  if (!import.meta.env.DEV || StartupTimingMarks.has(label)) return

  StartupTimingMarks.add(label)
  performance.mark(`velaros:${label}`)
}

function getChatTranscriptMessageKey(message: ChatMessage): string {
  return message.id
}

function readString(value: unknown): string {
  return isString(value) ? value : ''
}

function countEstimatedTextLines(text: string): number {
  if (!text) return 0

  return text
    .split('\n')
    .reduce(
      (lineCount, line) =>
        lineCount + Math.max(1, Math.ceil(line.length / EstimatedTextCharsPerLine)),
      0
    )
}

function estimateChatMessageHeight(message: ChatMessage): number {
  const baseHeight =
    message.role === 'user' ? EstimatedUserBaseHeight : EstimatedAssistantBaseHeight
  const blockHeight = (message.blocks ?? []).reduce((height, block) => {
    const blockRecord = block as {
      type?: unknown
      text?: unknown
      translatedText?: unknown
      error?: unknown
      serializedResult?: unknown
    }
    const blockType = readString(blockRecord.type)

    if (blockType === 'text' || blockType === 'thinking') {
      const text = readString(blockRecord.translatedText) || readString(blockRecord.text)
      return height + countEstimatedTextLines(text) * EstimatedLineHeight
    }

    if (blockType === 'tool-call') {
      const serializedResultLength = readString(blockRecord.serializedResult).length
      const errorLength = readString(blockRecord.error).length
      const resultLines = Math.ceil(Math.max(serializedResultLength, errorLength) / 96)

      return height + EstimatedToolBlockHeight + resultLines * 18
    }

    return height + EstimatedLineHeight
  }, 0)
  const attachments = (message as { attachments?: readonly unknown[] }).attachments
  const attachmentHeight = (attachments?.length ?? 0) * EstimatedAttachmentHeight

  return Math.min(
    MaxEstimatedMessageHeight,
    Math.max(baseHeight, baseHeight + blockHeight + attachmentHeight)
  )
}

function measureChatVirtualElement(element: HTMLElement): number {
  const itemRect = element.getBoundingClientRect()
  const overflowBottoms = Array.from(
    element.querySelectorAll<HTMLElement>(VirtualMeasureOverflowSelector),
    (overflow) => overflow.getBoundingClientRect().bottom
  )
  const maxBottom = overflowBottoms.reduce(
    (bottom, overflowBottom) =>
      Number.isFinite(overflowBottom) ? Math.max(bottom, overflowBottom) : bottom,
    itemRect.bottom
  )

  return Math.ceil(Math.max(1, maxBottom - itemRect.top))
}

interface ChatVirtualSectionMetric extends SectionMetric {
  index: number
  messageId: string
}

interface ChatVirtualPrependAnchor {
  messageId: string
  offsetFromViewportTop: number
}

interface ChatVirtualMeasuredItem {
  start: number
}

interface ChatTranscriptNavigationState {
  hasPreviousSection: boolean
  hasNextSection: boolean
}

export interface ChatTranscriptNavigationHandle {
  getSectionMetrics: () => SectionMetric[]
  getSectionState: () => ChatTranscriptNavigationState
  scrollToSection: (direction: 'previous' | 'next') => boolean
  scrollToEdge: (edge: 'top' | 'bottom') => boolean
}

interface ChatTranscriptProps {
  browserScreenshotDisplayMode?: BrowserScreenshotDisplayMode
  messages: ChatMessage[]
  sessionId: string
  scrollContainerRef?: RefObject<Nullable<HTMLDivElement>>
  transcriptNavigationRef?: RefObject<Nullable<ChatTranscriptNavigationHandle>>
  canLoadOlderMessages?: boolean
  isLoadingOlderMessages?: boolean
  onLoadOlderMessages?: () => void
  sessionLineage?: LooseOptional<SessionLineageContext>
  className?: string
  itemClassName?: string
  getQuestionMessage?: (message: ChatMessage) => Nullable<ChatMessage>
  getIsGuidedInput?: (message: ChatMessage) => boolean
  getIsStreaming?: (message: ChatMessage) => boolean
  getRunMarker?: (message: ChatMessage) => Nullable<ChatMessageRunMarker>
  getInlineNotice?: (message: ChatMessage) => Nullable<ChatInlineNoticeMeta>
  inlineNoticeRuntimeSource?: LooseOptional<ChatInlineNoticeRuntimeSource>
  showToolDetails?: boolean
  hidePlanToolBlocks?: boolean
  hideGoalToolBlocks?: boolean
  planUpdateIndexByToolCallId?: ReadonlyMap<string, number>
  latestPlanUpdateToolCallId?: LooseOptional<string>
  activeWorkspaceRoot?: LooseOptional<string>
  workspaceRoots?: WorkspaceRootEntry[]
  canShowFileChangeSummary?: boolean
  billingModel?: LooseOptional<{
    provider: ChatProviderId
    model: string
  }>
  getRuntimeCostContexts?: (message: ChatMessage) => ChatTurnContextSnapshot[]
  getGoalCompletionSummary?: (message: ChatMessage) => Nullable<GoalCompletionActivitySummary>
  renderBeforeMessage?: (message: ChatMessage) => Nullable<ReactNode>
  renderAfterMessage?: (message: ChatMessage) => Nullable<ReactNode>
  renderAfterToolCall?: (block: ToolCallBlockType) => Nullable<ReactNode>
  onOpenBrowserLink?: (url: string) => void | Promise<void>
  onOpenFileChange?: (entry: FileChangeSummaryListEntry) => void | Promise<void>
  onOpenWorkspacePath?: (path: string) => unknown
  onReviewFileChanges?: (entries: FileChangeSummaryListEntry[]) => void | Promise<void>
  getCanCreateBranch?: (message: ChatMessage) => boolean
  onCreateBranch?: (messageId: string, name: string) => void | Promise<void>
  activeUserActionCardIds?: readonly string[]
  onResolveUserActionCard?: (request: UserActionCardResult) => void | Promise<void>
  onRewindToMessage?: (messageId: string, options?: { restoreFiles?: boolean }) => Promise<void>
  onTranslateThinkingBlock?: (request: {
    messageId: string
    blockIndex: number
    text: string
  }) => Promise<void>
  canRewindToMessage?: boolean
  canChooseRewindFiles?: boolean
}

function renderChatTranscriptItems(
  items: readonly ChatMessage[],
  renderMessageItem: (message: ChatMessage) => ReactElement,
  renderBeforeMessage?: (message: ChatMessage) => Nullable<ReactNode>,
  renderAfterMessage?: (message: ChatMessage) => Nullable<ReactNode>
): ReactNode {
  return items.map((message) => {
    const beforeMessage = renderBeforeMessage?.(message)
    const afterMessage = renderAfterMessage?.(message)

    return (
      <Fragment key={getChatTranscriptMessageKey(message)}>
        {beforeMessage}
        {renderMessageItem(message)}
        {afterMessage}
      </Fragment>
    )
  })
}

function shouldAdjustChatVirtualScrollForMeasuredItemResize(
  item: ChatVirtualMeasuredItem,
  currentScrollOffset: number
): boolean {
  return item.start < currentScrollOffset
}

function isVirtualScrollAnchorToggleTarget(target: Nullable<EventTarget>): boolean {
  return target instanceof Element && !!target.closest(VirtualScrollAnchorToggleSelector)
}

function ChatTranscriptInner({
  browserScreenshotDisplayMode = 'original',
  messages,
  sessionId,
  scrollContainerRef,
  transcriptNavigationRef,
  canLoadOlderMessages = false,
  isLoadingOlderMessages = false,
  onLoadOlderMessages,
  sessionLineage,
  className,
  itemClassName,
  getQuestionMessage,
  getIsGuidedInput,
  getIsStreaming,
  getRunMarker,
  getInlineNotice,
  inlineNoticeRuntimeSource = null,
  showToolDetails = true,
  hidePlanToolBlocks = false,
  hideGoalToolBlocks = false,
  planUpdateIndexByToolCallId,
  latestPlanUpdateToolCallId,
  activeWorkspaceRoot,
  workspaceRoots,
  canShowFileChangeSummary = true,
  billingModel,
  getRuntimeCostContexts,
  getGoalCompletionSummary,
  renderBeforeMessage,
  renderAfterMessage,
  renderAfterToolCall,
  onOpenBrowserLink,
  onOpenFileChange,
  onOpenWorkspacePath,
  onReviewFileChanges,
  getCanCreateBranch,
  onCreateBranch,
  activeUserActionCardIds,
  onResolveUserActionCard,
  onRewindToMessage,
  onTranslateThinkingBlock,
  canRewindToMessage,
  canChooseRewindFiles,
}: ChatTranscriptProps): ReactElement {
  markStartupTiming('chat-transcript:render')
  const shouldVirtualize = !!scrollContainerRef && messages.length > VirtualizationMinMessageCount
  const transcriptRef = useRef<HTMLDivElement>(null)
  const lastVirtualOlderLoadKeyRef = useRef<Nullable<string>>(null)
  const isVirtualOlderLoadGateArmedRef = useRef(true)
  const virtualEdgeScrollFrameRef = useRef<Nullable<TimerLease>>(null)
  const virtualOlderLoadTimerRef = useRef<Nullable<TimerLease>>(null)
  const virtualPrependAnchorRef = useRef<Nullable<ChatVirtualPrependAnchor>>(null)
  const virtualLayoutAnchorFrameRef = useRef<Nullable<TimerLease>>(null)
  const virtualLayoutAnchorExpiryRef = useRef<Nullable<TimerLease>>(null)
  const virtualUserLayoutAnchorRef = useRef<Nullable<ChatVirtualPrependAnchor>>(null)
  const previousVirtualFirstMessageIdRef = useRef<Nullable<string>>(null)
  const hasVirtualTopLoaderSlotRef = useRef(false)
  const virtualTopLoaderSlotSessionIdRef = useRef(sessionId)
  const virtualEdgeScrollTimers = useTimerScope('ChatTranscript.virtualEdgeScroll')
  const virtualOlderLoadTimers = useTimerScope('ChatTranscript.virtualOlderLoad')
  const virtualLayoutAnchorTimers = useTimerScope('ChatTranscript.virtualLayoutAnchor')
  if (virtualTopLoaderSlotSessionIdRef.current !== sessionId) {
    virtualTopLoaderSlotSessionIdRef.current = sessionId
    hasVirtualTopLoaderSlotRef.current = false
  }
  if (canLoadOlderMessages) hasVirtualTopLoaderSlotRef.current = true
  const shouldRenderVirtualTopLoader = shouldVirtualize && hasVirtualTopLoaderSlotRef.current
  const virtualMessageIndexOffset = shouldRenderVirtualTopLoader ? 1 : 0
  const virtualItemCount = messages.length + virtualMessageIndexOffset
  const renderMessageItem = useCallback(
    (message: ChatMessage) => {
      const inlineNotice = toNullable(getInlineNotice?.(message))

      return (
        <div
          className={shouldVirtualize ? undefined : itemClassName}
          data-chat-message={message.id}
        >
          <MessageBubble
            message={message}
            browserScreenshotDisplayMode={browserScreenshotDisplayMode}
            sessionId={sessionId}
            sessionLineage={sessionLineage}
            questionMessage={toNullable(getQuestionMessage?.(message))}
            isGuidedInput={!!getIsGuidedInput?.(message)}
            isStreaming={!!getIsStreaming?.(message)}
            runMarker={toNullable(getRunMarker?.(message))}
            inlineNotice={inlineNotice}
            inlineNoticeRuntimeSource={inlineNotice ? inlineNoticeRuntimeSource : null}
            showToolDetails={showToolDetails}
            hidePlanToolBlocks={hidePlanToolBlocks}
            hideGoalToolBlocks={hideGoalToolBlocks}
            planUpdateIndexByToolCallId={planUpdateIndexByToolCallId}
            latestPlanUpdateToolCallId={latestPlanUpdateToolCallId}
            activeWorkspaceRoot={activeWorkspaceRoot}
            workspaceRoots={workspaceRoots}
            canShowFileChangeSummary={canShowFileChangeSummary}
            billingModel={billingModel}
            runtimeCostContexts={getRuntimeCostContexts?.(message) ?? EmptyRuntimeCostContexts}
            goalCompletionSummary={toNullable(getGoalCompletionSummary?.(message))}
            renderAfterToolCall={renderAfterToolCall}
            onOpenBrowserLink={onOpenBrowserLink}
            onOpenFileChange={onOpenFileChange}
            onOpenWorkspacePath={onOpenWorkspacePath}
            onReviewFileChanges={onReviewFileChanges}
            onCreateBranch={optionalWhen(getCanCreateBranch?.(message), onCreateBranch)}
            activeUserActionCardIds={activeUserActionCardIds}
            onResolveUserActionCard={onResolveUserActionCard}
            onRewindToMessage={onRewindToMessage}
            onTranslateThinkingBlock={onTranslateThinkingBlock}
            canRewindToMessage={canRewindToMessage}
            canChooseRewindFiles={canChooseRewindFiles}
          />
        </div>
      )
    },
    [
      activeUserActionCardIds,
      activeWorkspaceRoot,
      billingModel,
      browserScreenshotDisplayMode,
      canRewindToMessage,
      canChooseRewindFiles,
      canShowFileChangeSummary,
      getCanCreateBranch,
      getGoalCompletionSummary,
      getInlineNotice,
      getIsGuidedInput,
      getIsStreaming,
      getQuestionMessage,
      getRunMarker,
      getRuntimeCostContexts,
      hideGoalToolBlocks,
      hidePlanToolBlocks,
      inlineNoticeRuntimeSource,
      itemClassName,
      latestPlanUpdateToolCallId,
      onCreateBranch,
      onOpenBrowserLink,
      onOpenFileChange,
      onOpenWorkspacePath,
      onResolveUserActionCard,
      onReviewFileChanges,
      onRewindToMessage,
      onTranslateThinkingBlock,
      planUpdateIndexByToolCallId,
      renderAfterToolCall,
      sessionId,
      showToolDetails,
      shouldVirtualize,
      workspaceRoots,
    ]
  )

  useEffect(() => {
    markStartupTiming('chat-transcript:committed')
  }, [])

  const messageVirtualizer = useVirtualizer<HTMLDivElement, HTMLDivElement>({
    count: shouldVirtualize ? virtualItemCount : 0,
    enabled: shouldVirtualize,
    estimateSize: (index) => {
      if (shouldRenderVirtualTopLoader && index === 0) return VirtualTopLoaderHeight

      const message = messages[index - virtualMessageIndexOffset]

      return message ? estimateChatMessageHeight(message) : EstimatedAssistantBaseHeight
    },
    gap: VirtualMessageGap,
    getItemKey: (index) => {
      if (shouldRenderVirtualTopLoader && index === 0) return VirtualTopLoaderKey

      return messages[index - virtualMessageIndexOffset]?.id ?? index
    },
    getScrollElement: () => toNullable(scrollContainerRef?.current),
    measureElement: measureChatVirtualElement,
    overscan: VirtualRenderOverscanItems,
    anchorTo: 'end',
    directDomUpdates: true,
    directDomUpdatesMode: 'position',
    followOnAppend: false,
    useAnimationFrameWithResizeObserver: true,
  })
  const setVirtualContainerRef = useCallback(
    (node: Nullable<HTMLDivElement>): void => {
      transcriptRef.current = node
      messageVirtualizer.containerRef(node)
    },
    [messageVirtualizer]
  )
  const virtualScrollTop =
    messageVirtualizer.scrollOffset ?? scrollContainerRef?.current?.scrollTop ?? 0
  const virtualOlderLoadKey = `${sessionId}:${messages[0]?.id ?? 'empty'}`
  const messageIndexById = useMemo(() => {
    const nextIndexById = new Map<string, number>()

    messages.forEach((message, index) => {
      nextIndexById.set(message.id, index)
    })

    return nextIndexById
  }, [messages])
  const userSectionIndexes = useMemo(
    () =>
      messages.reduce<number[]>((indexes, message, index) => {
        if (message.role === 'user') indexes.push(index)
        return indexes
      }, []),
    [messages]
  )
  const getVirtualSectionMetrics = useCallback((): ChatVirtualSectionMetric[] => {
    if (!shouldVirtualize) return []

    return userSectionIndexes.flatMap((index) => {
      const virtualIndex = index + virtualMessageIndexOffset
      const message = messages[index]
      const offset = messageVirtualizer.getOffsetForIndex(virtualIndex, 'start')?.[0]
      if (!message || !isNumber(offset)) return []

      return {
        index: virtualIndex,
        messageId: message.id,
        top: Math.max(0, Math.floor(offset)),
      }
    })
  }, [messageVirtualizer, messages, shouldVirtualize, userSectionIndexes, virtualMessageIndexOffset])
  const getVirtualSectionTop = useCallback(
    (userSectionIndex: number): Nullable<ChatVirtualSectionMetric> => {
      const messageIndex = userSectionIndexes[userSectionIndex]
      if (!isNumber(messageIndex)) return null

      const virtualIndex = messageIndex + virtualMessageIndexOffset
      const offset = messageVirtualizer.getOffsetForIndex(virtualIndex, 'start')?.[0]
      if (!isNumber(offset)) return null

      return {
        index: virtualIndex,
        messageId: messages[messageIndex].id,
        top: Math.max(0, Math.floor(offset)),
      }
    },
    [messageVirtualizer, messages, userSectionIndexes, virtualMessageIndexOffset]
  )
  const findVirtualSectionTarget = useCallback(
    (direction: 'previous' | 'next'): Nullable<ChatVirtualSectionMetric> => {
      const container = scrollContainerRef?.current
      if (!shouldVirtualize || !container || userSectionIndexes.isEmpty) return null

      const thresholdTop =
        direction === 'previous'
          ? container.scrollTop - SectionSnapThreshold
          : container.scrollTop + SectionSnapThreshold
      let low = 0
      let high = userSectionIndexes.length - 1
      let target: Nullable<ChatVirtualSectionMetric> = null

      while (low <= high) {
        const middle = Math.floor((low + high) / 2)
        const metric = getVirtualSectionTop(middle)

        if (!metric) {
          break
        }

        if (direction === 'previous') {
          if (metric.top < thresholdTop) {
            target = metric
            low = middle + 1
          } else {
            high = middle - 1
          }
          continue
        }

        if (metric.top > thresholdTop) {
          target = metric
          high = middle - 1
        } else {
          low = middle + 1
        }
      }

      return target
    },
    [getVirtualSectionTop, scrollContainerRef, shouldVirtualize, userSectionIndexes]
  )
  const getVirtualSectionState = useCallback(
    (): ChatTranscriptNavigationState => ({
      hasPreviousSection: !!findVirtualSectionTarget('previous'),
      hasNextSection: !!findVirtualSectionTarget('next'),
    }),
    [findVirtualSectionTarget]
  )
  const scrollToVirtualSectionTarget = useCallback(
    (targetMetric: ChatVirtualSectionMetric, behavior: ScrollBehavior): boolean => {
      const messageIndex = messageIndexById.get(targetMetric.messageId)
      if (!isNumber(messageIndex)) return false

      const virtualIndex = messageIndex + virtualMessageIndexOffset
      const offset = messageVirtualizer.getOffsetForIndex(virtualIndex, 'start')?.[0]
      if (!isNumber(offset)) return false

      messageVirtualizer.scrollToOffset(Math.max(0, Math.floor(offset)), {
        align: 'start',
        behavior,
      })
      return true
    },
    [messageIndexById, messageVirtualizer, virtualMessageIndexOffset]
  )
  const captureVirtualPrependAnchor = useCallback((): Nullable<ChatVirtualPrependAnchor> => {
    const container = scrollContainerRef?.current
    if (!shouldVirtualize || !container) return null

    for (const virtualItem of messageVirtualizer.getVirtualItems()) {
      if (virtualItem.end <= container.scrollTop) continue

      const message = messages[virtualItem.index - virtualMessageIndexOffset]
      if (!message) continue

      return {
        messageId: message.id,
        offsetFromViewportTop: virtualItem.start - container.scrollTop,
      }
    }

    return null
  }, [messageVirtualizer, messages, scrollContainerRef, shouldVirtualize, virtualMessageIndexOffset])
  const restoreVirtualLayoutAnchor = useCallback(
    (anchor: ChatVirtualPrependAnchor): boolean => {
      const container = scrollContainerRef?.current
      if (!shouldVirtualize || !container) return false

      const anchorMessageIndex = messageIndexById.get(anchor.messageId)
      if (!isNumber(anchorMessageIndex)) return false

      const virtualIndex = anchorMessageIndex + virtualMessageIndexOffset
      const nextAnchorOffset = messageVirtualizer.getOffsetForIndex(virtualIndex, 'start')?.[0]
      if (!isNumber(nextAnchorOffset)) return false

      const nextScrollTop = Math.max(0, nextAnchorOffset - anchor.offsetFromViewportTop)
      if (Math.abs(container.scrollTop - nextScrollTop) <= VirtualUserLayoutAnchorTolerancePx) return true

      container.scrollTo({
        top: nextScrollTop,
        behavior: 'auto',
      })
      return true
    },
    [
      messageIndexById,
      messageVirtualizer,
      scrollContainerRef,
      shouldVirtualize,
      virtualMessageIndexOffset,
    ]
  )
  const scheduleVirtualUserLayoutAnchorRestore = useCallback(
    (remainingPasses = VirtualUserLayoutAnchorRestorePasses): void => {
      virtualLayoutAnchorFrameRef.current?.cancel()
      virtualLayoutAnchorFrameRef.current = virtualLayoutAnchorTimers.nextFrame(
        () => {
          const restoreAnchor = (passes: number): void => {
            const anchor = virtualUserLayoutAnchorRef.current
            if (!anchor) return

            restoreVirtualLayoutAnchor(anchor)
            if (passes <= 0) return

            virtualLayoutAnchorFrameRef.current = virtualLayoutAnchorTimers.nextFrame(
              () => {
                virtualLayoutAnchorFrameRef.current = null
                restoreAnchor(passes - 1)
              },
              {
                label: 'ChatTranscript.restoreVirtualLayoutAnchor',
              }
            )
          }

          virtualLayoutAnchorFrameRef.current = null
          restoreAnchor(remainingPasses)
        },
        {
          label: 'ChatTranscript.restoreVirtualLayoutAnchor',
        }
      )
    },
    [restoreVirtualLayoutAnchor, virtualLayoutAnchorTimers]
  )
  const clearVirtualUserLayoutAnchor = useCallback((): void => {
    virtualLayoutAnchorFrameRef.current?.cancel()
    virtualLayoutAnchorFrameRef.current = null
    virtualLayoutAnchorExpiryRef.current?.cancel()
    virtualLayoutAnchorExpiryRef.current = null
    virtualUserLayoutAnchorRef.current = null
  }, [])
  const holdVirtualUserLayoutAnchor = useCallback((): void => {
    const anchor = captureVirtualPrependAnchor()
    if (!anchor) return

    virtualUserLayoutAnchorRef.current = anchor
    scheduleVirtualUserLayoutAnchorRestore()
    virtualLayoutAnchorExpiryRef.current?.cancel()
    virtualLayoutAnchorExpiryRef.current = virtualLayoutAnchorTimers.after(
      VirtualUserLayoutAnchorHoldMs,
      () => {
        virtualLayoutAnchorExpiryRef.current = null
        virtualUserLayoutAnchorRef.current = null
      },
      {
        label: 'ChatTranscript.clearVirtualLayoutAnchor',
      }
    )
  }, [captureVirtualPrependAnchor, scheduleVirtualUserLayoutAnchorRestore, virtualLayoutAnchorTimers])
  const handleVirtualTranscriptDisclosureToggleCapture = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>): void => {
      if (!shouldVirtualize || !isVirtualScrollAnchorToggleTarget(event.target)) return

      holdVirtualUserLayoutAnchor()
    },
    [holdVirtualUserLayoutAnchor, shouldVirtualize]
  )
  const handleVirtualTranscriptDisclosureToggleKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLDivElement>): void => {
      if (!shouldVirtualize || (event.key !== 'Enter' && event.key !== ' ')) return
      if (!isVirtualScrollAnchorToggleTarget(event.target)) return

      holdVirtualUserLayoutAnchor()
    },
    [holdVirtualUserLayoutAnchor, shouldVirtualize]
  )
  messageVirtualizer.shouldAdjustScrollPositionOnItemSizeChange = (item) => {
    if (virtualUserLayoutAnchorRef.current) {
      scheduleVirtualUserLayoutAnchorRestore()
      return false
    }

    return shouldAdjustChatVirtualScrollForMeasuredItemResize(
      item,
      messageVirtualizer.scrollOffset ?? scrollContainerRef?.current?.scrollTop ?? 0
    )
  }
  const scheduleVirtualOlderLoad = useCallback((): void => {
    virtualOlderLoadTimerRef.current?.cancel()
    virtualOlderLoadTimerRef.current = null

    const runWhenScrollSettles = (): void => {
      const container = scrollContainerRef?.current
      if (!container || !onLoadOlderMessages) return

      if (messageVirtualizer.isScrolling && container.scrollTop > VirtualDataImmediateLoadPx) {
        virtualOlderLoadTimerRef.current = virtualOlderLoadTimers.after(
          VirtualOlderLoadIdleDelayMs,
          () => {
            virtualOlderLoadTimerRef.current = null
            runWhenScrollSettles()
          },
          {
            label: 'ChatTranscript.virtualOlderLoadIdle',
          }
        )
        return
      }

      onLoadOlderMessages()
    }

    runWhenScrollSettles()
  }, [messageVirtualizer, onLoadOlderMessages, scrollContainerRef, virtualOlderLoadTimers])
  const scrollToSection = useCallback(
    (direction: 'previous' | 'next'): boolean => {
      const container = scrollContainerRef?.current
      if (!shouldVirtualize) return false

      const targetMetric = findVirtualSectionTarget(direction)
      if (!targetMetric || !container) return false

      virtualEdgeScrollFrameRef.current?.cancel()
      virtualEdgeScrollFrameRef.current = null

      const sectionScrollDistance = Math.abs(
        (messageVirtualizer.scrollOffset ?? container.scrollTop) - targetMetric.top
      )
      const sectionScrollBehavior: ScrollBehavior =
        sectionScrollDistance <= VirtualSectionSmoothScrollMaxDistancePx
          ? 'smooth'
          : 'auto'

      scrollToVirtualSectionTarget(targetMetric, sectionScrollBehavior)
      return true
    },
    [
      findVirtualSectionTarget,
      messageVirtualizer,
      scrollContainerRef,
      scrollToVirtualSectionTarget,
      shouldVirtualize,
    ]
  )
  const scrollToEdge = useCallback(
    (edge: 'top' | 'bottom'): boolean => {
      const container = scrollContainerRef?.current
      if (!shouldVirtualize || !container) return false

      virtualEdgeScrollFrameRef.current?.cancel()
      virtualEdgeScrollFrameRef.current = null

      if (edge === 'top') {
        messageVirtualizer.scrollToOffset(0, {
          align: 'start',
          behavior: 'smooth',
        })
        return true
      }

      const scrollToVirtualBottom = (remainingPasses: number): void => {
        messageVirtualizer.scrollToEnd({ behavior: 'auto' })
        if (remainingPasses <= 0) return

        virtualEdgeScrollFrameRef.current = virtualEdgeScrollTimers.nextFrame(() => {
          virtualEdgeScrollFrameRef.current = null
          scrollToVirtualBottom(remainingPasses - 1)
        }, {
          label: 'ChatTranscript.scrollToVirtualBottom',
        })
      }

      messageVirtualizer.scrollToOffset(
        Math.max(0, messageVirtualizer.getTotalSize() - container.clientHeight),
        {
          align: 'end',
          behavior: 'smooth',
        }
      )
      virtualEdgeScrollFrameRef.current = virtualEdgeScrollTimers.after(
        VirtualBottomScrollReconcileDelayMs,
        () => {
          virtualEdgeScrollFrameRef.current = null
          scrollToVirtualBottom(VirtualEdgeScrollReconcilePasses)
        },
        {
          label: 'ChatTranscript.reconcileVirtualBottomAfterSmoothScroll',
        }
      )
      return true
    },
    [messageVirtualizer, scrollContainerRef, shouldVirtualize, virtualEdgeScrollTimers]
  )

  useEffect(() => {
    if (!transcriptNavigationRef) return

    if (!shouldVirtualize) {
      transcriptNavigationRef.current = null
      return
    }

    const handle: ChatTranscriptNavigationHandle = {
      getSectionMetrics: getVirtualSectionMetrics,
      getSectionState: getVirtualSectionState,
      scrollToSection,
      scrollToEdge,
    }
    transcriptNavigationRef.current = handle

    return () => {
      if (transcriptNavigationRef.current === handle) {
        transcriptNavigationRef.current = null
      }
    }
  }, [
    getVirtualSectionMetrics,
    getVirtualSectionState,
    scrollToEdge,
    scrollToSection,
    shouldVirtualize,
    transcriptNavigationRef,
  ])

  useLayoutEffect(() => {
    const container = scrollContainerRef?.current
    const currentFirstMessageId = toNullable(messages[0]?.id)
    const previousFirstMessageId = previousVirtualFirstMessageIdRef.current

    if (!shouldVirtualize || !container) {
      virtualPrependAnchorRef.current = null
      previousVirtualFirstMessageIdRef.current = currentFirstMessageId
      return
    }

    const anchor = virtualPrependAnchorRef.current
    const didPrependMessages =
      isPresent(previousFirstMessageId) && previousFirstMessageId !== currentFirstMessageId

    if (didPrependMessages && anchor) {
      const anchorMessageIndex = messageIndexById.get(anchor.messageId)

      if (isNumber(anchorMessageIndex)) {
        const virtualIndex = anchorMessageIndex + virtualMessageIndexOffset
        const nextAnchorOffset = messageVirtualizer.getOffsetForIndex(virtualIndex, 'start')?.[0]

        if (isNumber(nextAnchorOffset)) {
          const nextScrollTop = Math.max(0, nextAnchorOffset - anchor.offsetFromViewportTop)

          if (Math.abs(container.scrollTop - nextScrollTop) > 1) {
            container.scrollTo({
              top: nextScrollTop,
              behavior: 'auto',
            })
          }
        }
      }
    }

    virtualPrependAnchorRef.current = captureVirtualPrependAnchor()
    previousVirtualFirstMessageIdRef.current = currentFirstMessageId
  }, [
    captureVirtualPrependAnchor,
    messageIndexById,
    messageVirtualizer,
    messages,
    scrollContainerRef,
    shouldVirtualize,
    virtualMessageIndexOffset,
  ])

  useEffect(() => {
    if (!shouldVirtualize) {
      isVirtualOlderLoadGateArmedRef.current = true
      lastVirtualOlderLoadKeyRef.current = null
      virtualOlderLoadTimerRef.current?.cancel()
      virtualOlderLoadTimerRef.current = null
      virtualPrependAnchorRef.current = null
      clearVirtualUserLayoutAnchor()
      previousVirtualFirstMessageIdRef.current = toNullable(messages[0]?.id)
      return
    }

    const loadGate = resolveVirtualOlderMessageLoadGate({
      canLoad: canLoadOlderMessages,
      gateArmed: isVirtualOlderLoadGateArmedRef.current,
      hasLoadHandler: !!onLoadOlderMessages,
      isLoading: isLoadingOlderMessages,
      isWithinPreloadWindow: virtualScrollTop <= VirtualDataPreloadPx,
      lastLoadKey: lastVirtualOlderLoadKeyRef.current,
      loadKey: virtualOlderLoadKey,
    })

    isVirtualOlderLoadGateArmedRef.current = loadGate.nextGateArmed
    lastVirtualOlderLoadKeyRef.current = loadGate.nextLastLoadKey

    if (loadGate.shouldLoad) scheduleVirtualOlderLoad()
  }, [
    canLoadOlderMessages,
    clearVirtualUserLayoutAnchor,
    isLoadingOlderMessages,
    scheduleVirtualOlderLoad,
    shouldVirtualize,
    virtualOlderLoadKey,
    virtualScrollTop,
  ])

  useEffect(() => () => {
    virtualOlderLoadTimerRef.current?.cancel()
    virtualOlderLoadTimerRef.current = null
    clearVirtualUserLayoutAnchor()
  }, [clearVirtualUserLayoutAnchor, sessionId])

  if (shouldVirtualize) return (
    <div
      ref={setVirtualContainerRef}
      className={className}
      data-chat-transcript={sessionId}
      data-chat-transcript-virtualized="true"
      onKeyDownCapture={handleVirtualTranscriptDisclosureToggleKeyDown}
      onPointerDownCapture={handleVirtualTranscriptDisclosureToggleCapture}
      onTouchMoveCapture={clearVirtualUserLayoutAnchor}
      onWheelCapture={clearVirtualUserLayoutAnchor}
      style={{
        overflowAnchor: 'none',
        position: 'relative',
        width: '100%',
      }}
    >
      {messageVirtualizer.getVirtualItems().map((virtualItem) => {
        if (shouldRenderVirtualTopLoader && virtualItem.index === 0) return (
          <div
            key={virtualItem.key}
            ref={messageVirtualizer.measureElement}
            data-chat-virtual-loader="older"
            data-index={virtualItem.index}
            style={{
              left: 0,
              position: 'absolute',
              width: '100%',
            }}
          >
            <div
              aria-busy={canLoadOlderMessages && isLoadingOlderMessages}
              aria-hidden={!canLoadOlderMessages}
              role={canLoadOlderMessages ? 'status' : undefined}
              style={{
                alignItems: 'center',
                color: 'var(--muted-foreground)',
                display: 'flex',
                fontSize: 12,
                height: VirtualTopLoaderHeight,
                justifyContent: 'center',
                opacity: canLoadOlderMessages ? 0.65 : 0,
              }}
            >
              {canLoadOlderMessages ? '...' : null}
            </div>
          </div>
        )

        const message = messages[virtualItem.index - virtualMessageIndexOffset]
        if (!message) return null

        const beforeMessage = renderBeforeMessage?.(message)
        const afterMessage = renderAfterMessage?.(message)

        return (
          <div
            key={virtualItem.key}
            ref={messageVirtualizer.measureElement}
            data-chat-virtual-message={message.id}
            data-index={virtualItem.index}
            style={{
              left: 0,
              position: 'absolute',
              width: '100%',
            }}
          >
            <div style={{ display: 'flex', flexDirection: 'column', gap: VirtualMessageGap }}>
              {beforeMessage}
              {renderMessageItem(message)}
              {afterMessage}
            </div>
          </div>
        )
      })}
    </div>
  )

  return (
    <div ref={transcriptRef} className={className} data-chat-transcript={sessionId}>
      {renderChatTranscriptItems(
        messages,
        renderMessageItem,
        renderBeforeMessage,
        renderAfterMessage
      )}
    </div>
  )
}

export const ChatTranscript = memo(ChatTranscriptInner)

ChatTranscript.displayName = 'ChatTranscript'
