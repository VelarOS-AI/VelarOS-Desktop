import React, { memo, useEffect, useMemo, useRef, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import {
  CaretRightIcon,
  CheckIcon,
  CheckCircleIcon,
  DatabaseIcon,
  FileTextIcon,
  ImageIcon,
  PauseCircleIcon,
  SpinnerGapIcon,
  StopCircleIcon,
  WarningCircleIcon,
  WrenchIcon,
  XCircleIcon,
} from '@phosphor-icons/react'
import useLockFn from 'ahooks/lib/useLockFn'
import type {
  ChatAttachmentMeta,
  ChatMessage,
  ContentBlock,
  SerializedImageAttachment,
  TextBlock,
  ToolCallBlock as ToolCallBlockType,
} from '@shared/types'
import { AppError } from '@shared/error'
import { Result } from '@shared/result'
import { ToolCallBlock } from '@/components/debug'
import type { ChatMessageRunMarker } from '@/hooks/chat'
import {
  BubbleTooltip,
  Button,
  CopyButton,
  IconButton,
  ImagePreviewDialog,
  ToolDisclosureCard,
} from '@/components/ui'
import { useGlobalMessage } from '@/contexts/GlobalMessageContext'
import { useI18n } from '@/i18n'
import { extractChatActionItems } from '@/utils/chatActionItems.utils'
import type { ChatInlineNoticeMeta } from '@/utils/chatStatus.utils'
import {
  getToolDetailSummary,
  getToolDisplayName,
  getToolGroupPreview,
  isFileChangeToolName,
} from '@/utils/toolCallSummary.utils'
import { mdComps } from '@/config/mdComps.config'
import { MessageActionRow } from './MessageActionRow'
import { StyleUtils } from '@/utils/style.utils'
import styles from '@/styles/MessageBubble.module.css'

interface MessageBubbleProps {
  message: ChatMessage
  sessionId: string
  questionMessage?: ChatMessage | null
  isStreaming?: boolean
  runMarker?: ChatMessageRunMarker | null
  inlineNotice?: ChatInlineNoticeMeta | null
  showToolDetails?: boolean
  planUpdateIndexByToolCallId?: ReadonlyMap<string, number>
}

const cx = StyleUtils.bindCx(styles)
const MESSAGE_REMARK_PLUGINS = [remarkGfm]
const COLLAPSIBLE_TOOL_GROUP_MIN = 4
const HiddenToolCallNames = new Set(['visualize_read_me'])
const TailMarkerEligibleTags = ['p', 'li', 'h1', 'h2', 'h3', 'h4'] as const

interface StreamingMarkdownChunk {
  key: string
  text: string
  isTail: boolean
}

function extractMessageText(message: ChatMessage): string {
  return message.blocks
    .filter((block): block is Extract<ContentBlock, { type: 'text' }> => block.type === 'text')
    .map((block) => block.text.trimEnd())
    .filter((text) => !text.isBlank)
    .join('\n\n')
    .trim()
}

function formatAttachmentSize(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`
  }

  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`
  }

  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function buildImageAttachmentSrc(attachment: SerializedImageAttachment): string {
  return `data:${attachment.mediaType || 'image/png'};base64,${attachment.data}`
}

function getVisibleMessageBlocks(message: ChatMessage, showToolDetails: boolean): ContentBlock[] {
  return message.blocks.filter((block) => {
    if (block.type !== 'tool-call') {
      return true
    }

    return showToolDetails && !HiddenToolCallNames.has(block.toolName)
  })
}

type MessageRenderableSegment =
  | { kind: 'block'; block: ContentBlock; key: string }
  | { kind: 'tool-group'; blocks: ToolCallBlockType[]; key: string }

function hasVisibleSegmentContent(segment: MessageRenderableSegment): boolean {
  if (segment.kind === 'tool-group') {
    return segment.blocks.length > 0
  }

  if (segment.block.type === 'tool-call') {
    return true
  }

  return !segment.block.text.isBlank
}

function buildRenderableSegments(blocks: ContentBlock[]): MessageRenderableSegment[] {
  const segments: MessageRenderableSegment[] = []
  let pendingToolBlocks: ToolCallBlockType[] = []

  const flushPendingToolBlocks = (): void => {
    if (!pendingToolBlocks.length) {
      return
    }

    if (pendingToolBlocks.length >= COLLAPSIBLE_TOOL_GROUP_MIN) {
      segments.push({
        kind: 'tool-group',
        blocks: pendingToolBlocks,
        key: `tool-group:${pendingToolBlocks[0].toolCallId}`,
      })
    } else {
      pendingToolBlocks.forEach((block) => {
        segments.push({
          kind: 'block',
          block,
          key: `tool:${block.toolCallId}`,
        })
      })
    }

    pendingToolBlocks = []
  }

  blocks.forEach((block, index) => {
    if (
      block.type === 'tool-call' &&
      !isFileChangeToolName(block.toolName) &&
      block.toolName !== 'update_plan'
    ) {
      pendingToolBlocks.push(block)
      return
    }

    flushPendingToolBlocks()
    segments.push({
      kind: 'block',
      block,
      key:
        block.type === 'tool-call'
          ? `tool:${block.toolCallId}`
          : block.type === 'thinking'
            ? `thinking:${index}`
            : `text:${index}`,
    })
  })

  flushPendingToolBlocks()
  return segments
}

function getStreamingTextSegmentKey(segments: MessageRenderableSegment[]): string | undefined {
  const tailSegment = [...segments].reverse().find(hasVisibleSegmentContent)

  return tailSegment?.kind === 'block' && tailSegment.block.type === 'text'
    ? tailSegment.key
    : undefined
}

function readMarkdownFenceMarker(line: string): { marker: '`' | '~'; length: number } | null {
  const match = line.match(/^ {0,3}(`{3,}|~{3,})/)

  if (!match) {
    return null
  }

  const fence = match[1]
  return {
    marker: fence[0] === '~' ? '~' : '`',
    length: fence.length,
  }
}

function splitMarkdownLines(text: string): string[] {
  return text.match(/[^\n]*\n|[^\n]+/g) ?? []
}

function hasOpenMarkdownFence(text: string): boolean {
  let fenceMarker: '`' | '~' | null = null
  let fenceLength = 0

  splitMarkdownLines(text).forEach((line) => {
    const fence = readMarkdownFenceMarker(line)
    if (!fence) {
      return
    }

    if (!fenceMarker) {
      fenceMarker = fence.marker
      fenceLength = fence.length
      return
    }

    if (fence.marker === fenceMarker && fence.length >= fenceLength) {
      fenceMarker = null
      fenceLength = 0
    }
  })

  return !!fenceMarker
}

function endsWithMarkdownFenceLine(text: string): boolean {
  const lastLine = splitMarkdownLines(text.trimEnd()).last
  return typeof lastLine === 'string' && !!readMarkdownFenceMarker(lastLine)
}

function splitStreamingMarkdownChunks(text: string): StreamingMarkdownChunk[] {
  const chunks: string[] = []
  let chunkStart = 0
  let offset = 0
  let fenceMarker: '`' | '~' | null = null
  let fenceLength = 0

  const pushChunk = (endOffset: number): void => {
    const chunk = text.slice(chunkStart, endOffset)

    if (!chunk.isBlank) {
      chunks.push(chunk)
    }

    chunkStart = endOffset
  }

  splitMarkdownLines(text).forEach((line) => {
    offset += line.length

    const fence = readMarkdownFenceMarker(line)
    if (fence) {
      if (!fenceMarker) {
        fenceMarker = fence.marker
        fenceLength = fence.length
      } else if (fence.marker === fenceMarker && fence.length >= fenceLength) {
        fenceMarker = null
        fenceLength = 0
      }
    }

    if (!fenceMarker && line.trim().isBlank) {
      pushChunk(offset)
    }
  })

  if (chunkStart < text.length) {
    pushChunk(text.length)
  }

  return chunks.map((chunk, index) => ({
    key: `stream-md:${index}:${chunk.length}`,
    text: chunk,
    isTail: index === chunks.length - 1,
  }))
}

function areRunMarkersEqual(
  prev: ChatMessageRunMarker | null | undefined,
  next: ChatMessageRunMarker | null | undefined
): boolean {
  if (prev === next) {
    return true
  }

  if (!prev || !next) {
    return prev === next
  }

  return (
    prev.messageId === next.messageId &&
    prev.status === next.status &&
    prev.detail === next.detail &&
    prev.turnCount === next.turnCount &&
    prev.turnKind === next.turnKind &&
    prev.timestamp === next.timestamp
  )
}

function areInlineNoticesEqual(
  prev: ChatInlineNoticeMeta | null | undefined,
  next: ChatInlineNoticeMeta | null | undefined
): boolean {
  if (prev === next) {
    return true
  }

  if (!prev || !next) {
    return prev === next
  }

  return prev.text === next.text && prev.tone === next.tone
}

function MessageCopyButton({
  text,
  label,
  copiedLabel,
}: {
  text: string
  label: string
  copiedLabel: string
}): React.ReactElement | null {
  if (text.isBlank) {
    return null
  }

  return <CopyButton value={text} label={label} copiedLabel={copiedLabel} />
}

function MessageMemoryButton({
  sessionId,
  questionMessageId,
  assistantMessageId,
  question,
  answer,
}: {
  sessionId: string
  questionMessageId: string
  assistantMessageId: string
  question: string
  answer: string
}): React.ReactElement | null {
  const { t } = useI18n()
  const message = useGlobalMessage()
  const [status, setStatus] = useState<'idle' | 'saving' | 'saved' | 'deleting'>('idle')
  const [savedMemory, setSavedMemory] = useState<{ id: string; title: string } | null>(null)
  const memoryActionVersionRef = useRef(0)

  useEffect(() => {
    memoryActionVersionRef.current += 1
    setStatus('idle')
    setSavedMemory(null)
  }, [assistantMessageId, questionMessageId])

  const handleToggleMemory = useLockFn(async (): Promise<void> => {
    const actionVersion = memoryActionVersionRef.current
    const isCurrentAction = (): boolean => actionVersion === memoryActionVersionRef.current

    if (status === 'saved' && savedMemory) {
      setStatus('deleting')

      try {
        Result.unwrap(await window.api.deleteMemory(savedMemory.id))

        if (!isCurrentAction()) {
          return
        }

        setStatus('idle')
        setSavedMemory(null)
        message.success({
          title: t('chat.qaMemoryRemoved'),
          description: t('chat.qaMemoryRemovedDescription', {
            title: savedMemory.title,
          }),
          duration: 2400,
        })
      } catch (error) {
        const appError = AppError.from(error)

        if (!isCurrentAction()) {
          return
        }

        if (appError.code === 'NOT_FOUND') {
          setStatus('idle')
          setSavedMemory(null)
          message.success({
            title: t('chat.qaMemoryRemoved'),
            description: t('chat.qaMemoryRemovedDescription', {
              title: savedMemory.title,
            }),
            duration: 2400,
          })
          return
        }

        setStatus('saved')
        message.open({
          title: t('chat.qaMemoryUndoErrorTitle'),
          description: appError.message.trim() || t('chat.qaMemoryUndoErrorFallback'),
          tone: 'error',
          showClose: true,
        })
      }
      return
    }

    if (status !== 'idle') {
      return
    }

    setStatus('saving')

    try {
      const result = Result.unwrap(
        await window.api.createMemoryFromChatQa({
          sessionId,
          userMessageId: questionMessageId,
          assistantMessageId,
          question,
          answer,
        })
      )

      if (!isCurrentAction()) {
        return
      }

      setStatus('saved')
      setSavedMemory({
        id: result.memory.id,
        title: result.memory.title,
      })
      message.success({
        title: t('chat.qaMemorySaved'),
        description: t('chat.qaMemorySavedDescription', {
          title: result.memory.title,
        }),
        duration: 3200,
      })
    } catch (error) {
      if (!isCurrentAction()) {
        return
      }

      setStatus('idle')
      setSavedMemory(null)
      const appError = AppError.from(error)
      const description = appError.message.trim() || t('chat.qaMemorySaveErrorFallback')

      message.open({
        title: t('chat.qaMemorySaveErrorTitle'),
        description,
        tone: appError.code === 'VALIDATION' || appError.code === 'NOT_FOUND' ? 'warning' : 'error',
        showClose: true,
      })
    }
  })

  if (!question.trim() || !answer.trim()) {
    return null
  }

  const label =
    status === 'saving'
      ? t('chat.qaMemorySaving')
      : status === 'deleting'
        ? t('chat.qaMemoryUndoing')
        : status === 'saved'
          ? t('chat.qaMemoryUndo')
          : t('chat.saveQaMemory')

  return (
    <IconButton
      label={label}
      variant="ghost"
      size="icon-sm"
      className={cx(
        'assistantMemoryButton',
        status === 'saving' && 'assistantMemoryButtonSaving',
        status === 'deleting' && 'assistantMemoryButtonSaving',
        status === 'saved' && 'assistantMemoryButtonSaved'
      )}
      disabled={status === 'saving' || status === 'deleting'}
      onClick={() => {
        void handleToggleMemory()
      }}
    >
      {status === 'saving' || status === 'deleting' ? (
        <SpinnerGapIcon size={14} className={styles.assistantMemorySpinIcon} />
      ) : status === 'saved' ? (
        <CheckIcon size={14} weight="bold" />
      ) : (
        <DatabaseIcon size={14} />
      )}
    </IconButton>
  )
}

function UserAttachmentGallery({
  attachments,
  imageAttachments,
  previewLabel,
  onPreviewImage,
}: {
  attachments: ChatAttachmentMeta[]
  imageAttachments: SerializedImageAttachment[]
  previewLabel: string
  onPreviewImage: (index: number) => void
}): React.ReactElement | null {
  if (!attachments.length) {
    return null
  }

  const imageAttachmentMap = new Map(
    imageAttachments.map((attachment) => [attachment.id, attachment])
  )
  const previewImages = attachments.flatMap((attachment) => {
    if (attachment.kind !== 'image') {
      return []
    }

    const imageAttachment = imageAttachmentMap.get(attachment.id)
    return imageAttachment ? [{ attachment, imageAttachment }] : []
  })
  const fileLikeAttachments = attachments.filter(
    (attachment) => attachment.kind === 'file' || !imageAttachmentMap.has(attachment.id)
  )

  return (
    <div className={styles.userAttachmentStack}>
      {!!previewImages.length && (
        <div className={styles.userAttachmentGrid}>
          {previewImages.map(({ attachment, imageAttachment }, imageIndex) => {
            const src = buildImageAttachmentSrc(imageAttachment)

            return (
              <button
                type="button"
                key={attachment.id}
                className={styles.userImageCard}
                onClick={() => onPreviewImage(imageIndex)}
                aria-label={previewLabel}
              >
                <img
                  src={src}
                  alt={attachment.name}
                  className={styles.userImagePreview}
                  loading="lazy"
                />
                <div className={styles.userImageMeta}>
                  <span className={styles.userImageName} title={attachment.name}>
                    {attachment.name}
                  </span>
                  <span className={styles.userImageSize}>
                    {formatAttachmentSize(attachment.size)}
                  </span>
                </div>
              </button>
            )
          })}
        </div>
      )}

      {!!fileLikeAttachments.length && (
        <div className={styles.userFileList}>
          {fileLikeAttachments.map((attachment) => (
            <div key={attachment.id} className={styles.userFileChip}>
              {attachment.kind === 'image' ? (
                <ImageIcon size={14} className={styles.userFileIcon} />
              ) : (
                <FileTextIcon size={14} className={styles.userFileIcon} />
              )}
              <div className={styles.userFileMeta}>
                <div className={styles.userFileName} title={attachment.name}>
                  {attachment.name}
                </div>
                <div className={styles.userFileSize}>{formatAttachmentSize(attachment.size)}</div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function ThinkingBlock({
  text,
  isStreaming = false,
}: {
  text: string
  isStreaming?: boolean
}): React.ReactElement | null {
  const { t } = useI18n()
  const [expanded, setExpanded] = useState(isStreaming)

  useEffect(() => {
    if (isStreaming) {
      setExpanded(true)
    }
  }, [isStreaming])

  if (text.isBlank) {
    return null
  }

  return (
    <div className={styles.thinkingBlock}>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className={styles.thinkingToggle}
        onClick={() => setExpanded((value) => !value)}
      >
        {isStreaming ? (
          <SpinnerGapIcon size={14} className={styles.thinkingSpinIcon} />
        ) : (
          <CaretRightIcon
            size={14}
            weight="bold"
            className={cx('thinkingChevron', expanded && 'thinkingChevronExpanded')}
          />
        )}
        <span className={styles.thinkingLabel}>{t('chat.thinkingProcess')}</span>
      </Button>
      {expanded && (
        <div className={cx('markdownContent', 'markdownThinkingContent')}>
          <ReactMarkdown remarkPlugins={MESSAGE_REMARK_PLUGINS} components={mdComps}>
            {text}
          </ReactMarkdown>
        </div>
      )}
    </div>
  )
}

function ToolCallGroup({
  blocks,
  isStreaming,
  sessionId,
}: {
  blocks: ToolCallBlockType[]
  isStreaming: boolean
  sessionId: string
}): React.ReactElement {
  const { t, locale } = useI18n()
  const runningCount = blocks.filter((block) => block.isRunning).length
  const errorCount = blocks.filter((block) => !!block.error).length
  const successCount = Math.max(blocks.length - runningCount - errorCount, 0)
  const showSuccessCount = successCount > 0 && successCount < blocks.length
  const showErrorCount = errorCount > 0 && errorCount < blocks.length
  const headerTone =
    runningCount > 0
      ? 'running'
      : errorCount === blocks.length
        ? 'error'
        : errorCount > 0
          ? 'warning'
          : 'success'
  const preview = getToolGroupPreview(blocks, locale)
  const defaultOpen = isStreaming || runningCount > 0
  const toolLabels = Array.from(
    new Set(blocks.map((block) => getToolDisplayName(block.toolName, locale)))
  )
  const titleLabel = toolLabels.length === 1 ? toolLabels[0] : t('chat.toolCalls')
  const primaryDetail = getToolDetailSummary(blocks[0])
  const subtitle = (() => {
    if (preview && preview.startsWith(`${titleLabel} · `)) {
      return preview.slice(titleLabel.length + 3)
    }

    if (preview && preview !== titleLabel) {
      return preview
    }

    return primaryDetail
  })()

  return (
    <ToolDisclosureCard
      statusTone={headerTone}
      statusIcon={
        headerTone === 'running' ? (
          <span className={styles.runningStatusDot} aria-hidden="true" />
        ) : headerTone === 'error' || headerTone === 'warning' ? (
          <WarningCircleIcon size={14} weight="fill" />
        ) : (
          <CheckCircleIcon size={14} weight="fill" />
        )
      }
      leadingIcon={<WrenchIcon size={12} />}
      title={titleLabel}
      meta={
        <>
          {showSuccessCount && (
            <span className={styles.toolGroupMetaSuccess}>
              {t('chat.toolGroupSuccessCount', { count: successCount })}
            </span>
          )}
          {showErrorCount && (
            <span className={styles.toolGroupMetaError}>
              {t('chat.toolGroupFailedCount', { count: errorCount })}
            </span>
          )}
          {runningCount > 0 && (
            <span className={styles.toolGroupMetaRunning}>
              {t('chat.toolGroupRunningCount', { count: runningCount })}
            </span>
          )}
        </>
      }
      subtitle={
        subtitle ? (
          <p className={styles.toolGroupPreview} title={subtitle}>
            {subtitle}
          </p>
        ) : undefined
      }
      defaultOpen={defaultOpen}
    >
      <div className={styles.toolGroupBody}>
        {blocks.map((block) => (
          <ToolCallBlock key={block.toolCallId} block={block} compact sessionId={sessionId} />
        ))}
      </div>
    </ToolDisclosureCard>
  )
}

function InlineRuntimeNotice({ notice }: { notice: ChatInlineNoticeMeta }): React.ReactElement {
  const icon =
    notice.tone === 'running' ? null : notice.tone === 'warning' ? (
      <WarningCircleIcon size={12} weight="fill" />
    ) : (
      <XCircleIcon size={12} weight="fill" />
    )

  return (
    <div
      className={cx(
        'inlineNotice',
        notice.tone === 'running' && 'inlineNoticeRunning',
        notice.tone === 'warning' && 'inlineNoticeWarning',
        notice.tone === 'error' && 'inlineNoticeError'
      )}
      title={notice.text}
    >
      {icon && <span className={styles.inlineNoticeIcon}>{icon}</span>}
      <span className={styles.inlineNoticeText}>{notice.text}</span>
    </div>
  )
}

function isTailMarkdownNode(node: unknown, sourceText: string): boolean {
  if (!node || typeof node !== 'object') {
    return false
  }

  const position = Reflect.get(node, 'position')
  const end = position && typeof position === 'object' ? Reflect.get(position, 'end') : undefined
  const endOffset = end && typeof end === 'object' ? Reflect.get(end, 'offset') : undefined

  return typeof endOffset === 'number' && endOffset >= sourceText.trimEnd().length
}

function useTailAwareMarkdownComponents(
  sourceText: string,
  tailNode?: React.ReactElement | null
): typeof mdComps {
  return useMemo(() => {
    if (!tailNode) {
      return mdComps
    }

    const tailAwareEntries = Object.fromEntries(
      TailMarkerEligibleTags.map((tag) => [
        tag,
        ({ node, children, ...props }: React.HTMLAttributes<HTMLElement> & { node?: unknown }) =>
          React.createElement(
            tag,
            props,
            children,
            isTailMarkdownNode(node, sourceText)
              ? React.cloneElement(tailNode, {
                  key: `marker:${tag}:${sourceText.length}`,
                })
              : null
          ),
      ])
    )

    return {
      ...mdComps,
      ...tailAwareEntries,
    }
  }, [sourceText, tailNode])
}

function getRunMarkerMeta(
  marker: ChatMessageRunMarker,
  t: ReturnType<typeof useI18n>['t']
): {
  label: string
  turnLabel: string | null
  detail: string | null
  toneClass: 'statusSuccess' | 'statusWarning' | 'statusError'
  icon: React.ReactElement
} {
  const turnLabel =
    marker.turnCount && marker.turnKind
      ? marker.turnKind === 'turn'
        ? t('status.turn', { count: marker.turnCount })
        : t('status.totalTurns', { count: marker.turnCount })
      : null

  switch (marker.status) {
    case 'completed':
      return {
        label: t('status.completed'),
        turnLabel,
        detail: null,
        toneClass: 'statusSuccess',
        icon: <CheckCircleIcon size={14} weight="fill" />,
      }
    case 'failed':
      return {
        label: t('status.failed'),
        turnLabel,
        detail: marker.detail ?? t('status.seeErrorInContent'),
        toneClass: 'statusError',
        icon: <XCircleIcon size={14} weight="fill" />,
      }
    case 'aborted':
      return {
        label: t('status.aborted'),
        turnLabel,
        detail: marker.detail ?? t('status.runAbortedDescription'),
        toneClass: 'statusWarning',
        icon: <StopCircleIcon size={14} weight="fill" />,
      }
    case 'max-steps':
      return {
        label: t('status.maxSteps'),
        turnLabel,
        detail: marker.detail ?? t('status.maxStepsDescription'),
        toneClass: 'statusWarning',
        icon: <WarningCircleIcon size={14} weight="fill" />,
      }
    case 'awaiting-confirmation':
      return {
        label: t('status.awaitingConfirmation'),
        turnLabel,
        detail: marker.detail ?? t('status.awaitingConfirmationDescription'),
        toneClass: 'statusWarning',
        icon: <PauseCircleIcon size={14} weight="fill" />,
      }
    case 'awaiting-input':
      return {
        label: t('status.awaitingInput'),
        turnLabel,
        detail: marker.detail ?? t('status.awaitingInputDescription'),
        toneClass: 'statusWarning',
        icon: <PauseCircleIcon size={14} weight="fill" />,
      }
  }
}

function MessageStatusMarker({ marker }: { marker: ChatMessageRunMarker }): React.ReactElement {
  const { t } = useI18n()
  const meta = getRunMarkerMeta(marker, t)
  const tooltip = [meta.label, meta.turnLabel].filter(Boolean).join('\n')

  return (
    <BubbleTooltip
      side="top"
      align="center"
      sideOffset={6}
      delayDuration={80}
      disableHoverableContent
      ariaLabel={tooltip}
      content={
        <div className={styles.statusMarkerTooltip}>
          <div className={styles.statusMarkerTooltipTitle}>{meta.label}</div>
          {!!meta.turnLabel && (
            <>
              <span className={styles.statusMarkerTooltipSeparator} aria-hidden="true" />
              <div className={styles.statusMarkerTooltipMeta}>{meta.turnLabel}</div>
            </>
          )}
        </div>
      }
    >
      <span
        className={StyleUtils.cx(styles.statusMarker, styles[meta.toneClass])}
        aria-label={tooltip}
      >
        {meta.icon}
      </span>
    </BubbleTooltip>
  )
}

function MessageMarkdownBlock({
  block,
  tailMarker,
}: {
  block: TextBlock
  tailMarker?: ChatMessageRunMarker | null
}): React.ReactElement | null {
  const tailMarkerNode = tailMarker ? <MessageStatusMarker marker={tailMarker} /> : null
  const components = useTailAwareMarkdownComponents(block.text, tailMarkerNode)

  if (block.text.isBlank) {
    return null
  }

  return (
    <div className={cx('markdownContent', block.tone === 'error' && 'markdownError')}>
      <ReactMarkdown remarkPlugins={MESSAGE_REMARK_PLUGINS} components={components}>
        {block.text}
      </ReactMarkdown>
    </div>
  )
}

const StreamingMarkdownChunkBlock = memo(function StreamingMarkdownChunkBlock({
  text,
  showCaret,
}: {
  text: string
  showCaret: boolean
}): React.ReactElement | null {
  const caretNode = showCaret ? <span className={styles.streamingCaret} aria-hidden="true" /> : null
  const components = useTailAwareMarkdownComponents(text, caretNode)
  const showFallbackCaret =
    showCaret && (hasOpenMarkdownFence(text) || endsWithMarkdownFenceLine(text))

  if (text.isBlank) {
    return null
  }

  return (
    <div className={cx('markdownContent', 'streamingMarkdownChunk')}>
      <ReactMarkdown remarkPlugins={MESSAGE_REMARK_PLUGINS} components={components}>
        {text}
      </ReactMarkdown>
      {showFallbackCaret ? <span className={styles.streamingCaret} aria-hidden="true" /> : null}
    </div>
  )
})

function StreamingTextBlock({
  block,
  showCaret,
}: {
  block: TextBlock
  showCaret: boolean
}): React.ReactElement | null {
  if (block.text.isBlank) {
    return null
  }

  const chunks = splitStreamingMarkdownChunks(block.text)

  return (
    <div className={styles.streamingMarkdownStack}>
      {chunks.map((chunk) => (
        <StreamingMarkdownChunkBlock
          key={chunk.key}
          text={chunk.text}
          showCaret={showCaret && chunk.isTail}
        />
      ))}
    </div>
  )
}

function renderContentBlock(
  block: ContentBlock,
  isStreaming: boolean,
  showStreamingCaret: boolean,
  sessionId: string,
  runMarker?: ChatMessageRunMarker | null,
  planUpdateIndex?: number
): React.ReactElement | null {
  if (block.type === 'tool-call') {
    return (
      <ToolCallBlock
        block={block}
        compact
        sessionId={sessionId}
        planUpdateIndex={planUpdateIndex}
      />
    )
  }

  if (block.type === 'thinking') {
    return <ThinkingBlock text={block.text} isStreaming={isStreaming} />
  }

  if (block.text.isBlank) {
    return null
  }

  if (isStreaming) {
    return <StreamingTextBlock block={block} showCaret={showStreamingCaret} />
  }

  return <MessageMarkdownBlock block={block} tailMarker={runMarker} />
}

function MessageBubbleInner({
  message,
  sessionId,
  questionMessage = null,
  isStreaming = false,
  runMarker = null,
  inlineNotice = null,
  showToolDetails = true,
  planUpdateIndexByToolCallId,
}: MessageBubbleProps): React.ReactElement | null {
  const { t } = useI18n()
  const copyText = useMemo(() => extractMessageText(message), [message])
  const questionText = useMemo(
    () => (questionMessage ? extractMessageText(questionMessage) : ''),
    [questionMessage]
  )
  const imageAttachments = useMemo(
    () => message.serialized?.imageAttachments ?? [],
    [message.serialized]
  )
  const [previewOpenIndex, setPreviewOpenIndex] = useState<number | null>(null)
  const previewItems = useMemo(() => {
    const imageAttachmentMap = new Map(
      imageAttachments.map((attachment) => [attachment.id, attachment])
    )

    return (message.attachments ?? []).flatMap((attachment) => {
      if (attachment.kind !== 'image') {
        return []
      }

      const imageAttachment = imageAttachmentMap.get(attachment.id)
      if (!imageAttachment) {
        return []
      }

      return [
        {
          id: attachment.id,
          src: buildImageAttachmentSrc(imageAttachment),
          alt: attachment.name,
          title: attachment.name,
          description: formatAttachmentSize(attachment.size),
        },
      ]
    })
  }, [imageAttachments, message.attachments])
  const actionItems = useMemo(() => extractChatActionItems(message), [message])
  const {
    renderableSegments,
    hasVisibleToolBlocks,
    hasRenderableContent,
    lastTextSegmentKey,
    streamingTextSegmentKey,
  } = useMemo(() => {
    const visibleBlocks = getVisibleMessageBlocks(message, showToolDetails)
    const nextRenderableSegments = buildRenderableSegments(visibleBlocks)

    return {
      renderableSegments: nextRenderableSegments,
      hasVisibleToolBlocks: visibleBlocks.some((block) => block.type === 'tool-call'),
      hasRenderableContent: nextRenderableSegments.some(hasVisibleSegmentContent),
      streamingTextSegmentKey: getStreamingTextSegmentKey(nextRenderableSegments),
      lastTextSegmentKey: [...nextRenderableSegments]
        .reverse()
        .find(
          (segment): segment is Extract<MessageRenderableSegment, { kind: 'block' }> =>
            segment.kind === 'block' && segment.block.type === 'text'
        )?.key,
    }
  }, [message, showToolDetails])

  async function handleOpenAction(path: string): Promise<void> {
    Result.unwrap(await window.api.openPath(sessionId, path))
  }

  if (message.role === 'user') {
    return (
      <div
        className={cx('root', 'user')}
        data-message-id={message.id}
        data-message-role={message.role}
      >
        <div className={styles.userRow}>
          {!copyText.isBlank && (
            <div className={styles.userCopySlot}>
              <MessageCopyButton
                text={copyText}
                label={t('chat.copyPrompt')}
                copiedLabel={t('chat.codeBlockCopied')}
              />
            </div>
          )}
          <div className={styles.userBubble}>
            <div className={styles.userBubbleInner}>
              <UserAttachmentGallery
                attachments={message.attachments ?? []}
                imageAttachments={imageAttachments}
                previewLabel={t('chat.openImagePreview')}
                onPreviewImage={setPreviewOpenIndex}
              />
              {!copyText.isBlank && <p className={styles.textContent}>{copyText}</p>}
            </div>
          </div>
          <ImagePreviewDialog
            items={previewItems}
            openIndex={previewOpenIndex}
            onOpenIndexChange={setPreviewOpenIndex}
          />
        </div>
      </div>
    )
  }

  const hasActionItems = actionItems.length > 0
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
          <div className={styles.assistantSegments}>
            {renderableSegments.map((segment) => {
              if (segment.kind === 'tool-group') {
                return (
                  <ToolCallGroup
                    key={segment.key}
                    blocks={segment.blocks}
                    isStreaming={isStreaming}
                    sessionId={sessionId}
                  />
                )
              }

              const planUpdateIndex =
                segment.block.type === 'tool-call'
                  ? planUpdateIndexByToolCallId?.get(segment.block.toolCallId)
                  : undefined

              return (
                <React.Fragment key={segment.key}>
                  {renderContentBlock(
                    segment.block,
                    isStreaming,
                    segment.key === streamingTextSegmentKey,
                    sessionId,
                    !isStreaming && runMarker && segment.key === lastTextSegmentKey
                      ? runMarker
                      : null,
                    planUpdateIndex
                  )}
                </React.Fragment>
              )
            })}
          </div>

          {hasActionItems && (
            <div className={styles.actionList}>
              {actionItems.map((item) => (
                <MessageActionRow
                  key={item.key}
                  item={item}
                  onClick={
                    item.openPath
                      ? () => {
                          void handleOpenAction(item.openPath!)
                        }
                      : undefined
                  }
                />
              ))}
            </div>
          )}

          {showInlineNotice && <InlineRuntimeNotice notice={inlineNotice} />}
        </div>
        {!isStreaming && !copyText.isBlank && (
          <div className={styles.assistantCopyFooter}>
            <MessageCopyButton
              text={copyText}
              label={t('chat.copyAnswer')}
              copiedLabel={t('chat.codeBlockCopied')}
            />
            {questionMessage && (
              <MessageMemoryButton
                sessionId={sessionId}
                questionMessageId={questionMessage.id}
                assistantMessageId={message.id}
                question={questionText}
                answer={copyText}
              />
            )}
          </div>
        )}
      </div>
    </div>
  )
}

function areMessageBubblePropsEqual(
  prev: Readonly<MessageBubbleProps>,
  next: Readonly<MessageBubbleProps>
): boolean {
  return (
    prev.message === next.message &&
    prev.sessionId === next.sessionId &&
    prev.questionMessage === next.questionMessage &&
    prev.isStreaming === next.isStreaming &&
    prev.showToolDetails === next.showToolDetails &&
    prev.planUpdateIndexByToolCallId === next.planUpdateIndexByToolCallId &&
    areRunMarkersEqual(prev.runMarker, next.runMarker) &&
    areInlineNoticesEqual(prev.inlineNotice, next.inlineNotice)
  )
}

export const MessageBubble = memo(MessageBubbleInner, areMessageBubblePropsEqual)

MessageBubble.displayName = 'MessageBubble'
