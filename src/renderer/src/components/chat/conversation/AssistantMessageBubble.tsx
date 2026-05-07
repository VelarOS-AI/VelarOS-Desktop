import { useMemo, type ReactElement } from 'react'
import type {
  ChatMessage,
  ChatProviderId,
  WorkspaceRootEntry,
} from '@shared/types'
import { useChatMessageActionViewModel } from '@/hooks/chat/useChatMessageActionViewModel'
import type { ChatMessageRunMarker, ChatTurnContextSnapshot } from '@/hooks/chat'
import { useI18n } from '@/i18n'
import {
  buildToolRenderSegments,
  type ToolRenderSegment,
} from '@/utils/toolCallRenderGrouping.utils'
import { estimateAssistantMessageCost } from '@/utils/messageCostEstimate.utils'
import { StyleUtils } from '@/utils/style.utils'
import { InlineRuntimeNotice } from './InlineRuntimeNotice'
import { MessageActionList } from './MessageActionList'
import { AssistantMessageFooter } from './AssistantMessageFooter'
import { MessageFileChangeSummary } from './MessageFileChangeSummary'
import { AssistantMessageSegments } from './AssistantMessageSegments'
import type { ChatInlineNoticeMeta } from '@/utils/chatStatus.utils'
import {
  buildMessageRenderSegments,
  extractMessageText,
  getStreamingTextSegmentKey,
  getVisibleMessageBlocks,
  hasVisibleSegmentContent,
} from './messageBubbleRenderModel'
import styles from '@/styles/MessageBubble.module.css'

const cx = StyleUtils.bindCx(styles)

export function AssistantMessageBubble({
  message,
  sessionId,
  questionMessage = null,
  isStreaming = false,
  runMarker = null,
  inlineNotice = null,
  showToolDetails = true,
  planUpdateIndexByToolCallId,
  activeWorkspaceRoot = null,
  workspaceRoots = [],
  billingModel = null,
  runtimeCostContexts = [],
  onOpenBrowserLink,
}: {
  message: ChatMessage
  sessionId: string
  questionMessage?: ChatMessage | null
  isStreaming?: boolean
  runMarker?: ChatMessageRunMarker | null
  inlineNotice?: ChatInlineNoticeMeta | null
  showToolDetails?: boolean
  planUpdateIndexByToolCallId?: ReadonlyMap<string, number>
  activeWorkspaceRoot?: string | null
  workspaceRoots?: WorkspaceRootEntry[]
  billingModel?: {
    provider: ChatProviderId
    model: string
  } | null
  runtimeCostContexts?: ChatTurnContextSnapshot[]
  onOpenBrowserLink?: (url: string) => void | Promise<void>
}): ReactElement | null {
  const { t, locale } = useI18n()
  const copyText = useMemo(() => extractMessageText(message), [message])
  const questionText = useMemo(
    () => (questionMessage ? extractMessageText(questionMessage) : ''),
    [questionMessage]
  )
  const answerCostEstimate = useMemo(
    () =>
      billingModel
        ? estimateAssistantMessageCost({
            provider: billingModel.provider,
            model: billingModel.model,
            question: questionText,
            answer: copyText,
            turnContexts: runtimeCostContexts,
          })
        : null,
    [
      billingModel?.model,
      billingModel?.provider,
      copyText,
      questionText,
      runtimeCostContexts,
    ]
  )
  const {
    actionRows,
    formatPathForDisplay: formatMessagePathForDisplay,
    hasActionItems,
  } = useChatMessageActionViewModel({
    activeWorkspaceRoot,
    message,
    sessionId,
    workspaceRoots,
  })
  const {
    messageRenderSegments,
    hasVisibleToolBlocks,
    hasRenderableContent,
    lastTextSegmentKey,
    streamingTextSegmentKey,
  } = useMemo(() => {
    const visibleBlocks = getVisibleMessageBlocks(message, showToolDetails)
    const nextRenderableSegments = buildToolRenderSegments(visibleBlocks)

    return {
      messageRenderSegments: buildMessageRenderSegments(nextRenderableSegments),
      hasVisibleToolBlocks: visibleBlocks.some((block) => block.type === 'tool-call'),
      hasRenderableContent: nextRenderableSegments.some(hasVisibleSegmentContent),
      streamingTextSegmentKey: getStreamingTextSegmentKey(nextRenderableSegments),
      lastTextSegmentKey: [...nextRenderableSegments]
        .reverse()
        .find(
          (segment): segment is Extract<ToolRenderSegment, { kind: 'block' }> =>
            segment.kind === 'block' && segment.block.type === 'text'
        )?.key,
    }
  }, [message, showToolDetails])
  const showInlineNotice =
    !!inlineNotice && (!hasRenderableContent || inlineNotice.tone === 'running')

  if (!hasRenderableContent && !hasActionItems && !showInlineNotice) {
    return null
  }

  return (
    <div
      className={cx('root', 'assistant', hasVisibleToolBlocks && 'assistantWithTools')}
      data-message-id={message.id}
      data-message-role={message.role}
    >
      <div className={cx('assistantRow', hasVisibleToolBlocks && 'assistantRowWithTools')}>
        <div className={cx('assistantBubble', hasVisibleToolBlocks && 'assistantBubbleWithTools')}>
          <AssistantMessageSegments
            messageRenderSegments={messageRenderSegments}
            isStreaming={isStreaming}
            lastTextSegmentKey={lastTextSegmentKey}
            streamingTextSegmentKey={streamingTextSegmentKey}
            sessionId={sessionId}
            runMarker={runMarker}
            planUpdateIndexByToolCallId={planUpdateIndexByToolCallId}
            formatPathForDisplay={formatMessagePathForDisplay}
            onOpenBrowserLink={onOpenBrowserLink}
          />

          {!isStreaming && (
            <MessageFileChangeSummary
              message={message}
              sessionId={sessionId}
              formatPathForDisplay={formatMessagePathForDisplay}
            />
          )}

          {hasActionItems && (
            <MessageActionList
              rows={actionRows}
              revealLabel={t('chat.openContainingFolder')}
            />
          )}

          {showInlineNotice && <InlineRuntimeNotice notice={inlineNotice} />}
        </div>
        {!isStreaming && (
          <AssistantMessageFooter
            message={message}
            sessionId={sessionId}
            questionMessage={questionMessage}
            questionText={questionText}
            answerText={copyText}
            answerCostEstimate={answerCostEstimate}
            copyLabel={t('chat.copyAnswer')}
            copiedLabel={t('chat.codeBlockCopied')}
            locale={locale}
          />
        )}
      </div>
    </div>
  )
}
