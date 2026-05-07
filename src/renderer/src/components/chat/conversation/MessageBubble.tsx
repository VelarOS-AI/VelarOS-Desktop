import React, { memo, useEffect, useMemo, useRef, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import {
  ArrowBendDownLeftIcon,
  CaretRightIcon,
  CheckIcon,
  CheckCircleIcon,
  ClockCounterClockwiseIcon,
  DatabaseIcon,
  ListChecksIcon,
  PauseCircleIcon,
  SpinnerGapIcon,
  TerminalWindowIcon,
  WarningCircleIcon,
  WrenchIcon,
  XCircleIcon,
} from '@phosphor-icons/react'
import useLockFn from 'ahooks/lib/useLockFn'
import type {
  AppLocale,
  ChatAttachmentMeta,
  ChatMessage,
  ChatProviderId,
  ContentBlock,
  SerializedImageAttachment,
  TextBlock,
  ToolCallBlock as ToolCallBlockType,
  WorkspaceRootEntry,
} from '@shared/types'
import { AppError } from '@shared/error'
import { Result } from '@shared/result'
import { isCommandToolName } from '@shared/constants/toolRendering'
import { ToolCallBlock } from '@/components/debug'
import type { ChatMessageRunMarker, ChatTurnContextSnapshot } from '@/hooks/chat'
import { useDisclosurePresence } from '@/hooks/ui/useDisclosurePresence'
import {
  BubbleTooltip,
  Button,
  CompactToolRow,
  CopyButton,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FileTypeIcon,
  IconButton,
  ImagePreviewDialog,
  Textarea,
} from '@/components/ui'
import { useGlobalMessage } from '@/contexts/GlobalMessageContext'
import { useI18n } from '@/i18n'
import { extractChatActionItems } from '@/utils/chatActionItems.utils'
import type { ChatInlineNoticeMeta } from '@/utils/chatStatus.utils'
import { formatWorkspacePathForDisplay, resolveWorkspacePath } from '@/utils/workspacePath.utils'
import {
  getToolDetailSummary,
  getToolDetailItems,
  getToolDisplayName,
} from '@/utils/toolCallSummary.utils'
import { getToolActivityGroupSummary } from '@/utils/toolActivitySummary.utils'
import {
  buildToolRenderSegments,
  isToolActivitySummaryExcludedToolCall,
  mergeToolCallGroups,
  type MergedToolCallGroup,
  type ToolActivitySummaryExclusionPredicate,
  type ToolRenderSegment,
} from '@/utils/toolCallRenderGrouping.utils'
import { mdComps } from '@/config/mdComps.config'
import { MarkdownCodeBlock } from './MarkdownCodeBlock'
import { MessageActionRow } from './MessageActionRow'
import { MessageFileChangeSummary } from './MessageFileChangeSummary'
import { StyleUtils } from '@/utils/style.utils'
import {
  estimateAssistantMessageCost,
  formatMessageCostEstimate,
  type MessageCostEstimate as MessageCostEstimateValue,
} from '@/utils/messageCostEstimate.utils'
import { InsertChatDraftEventName } from '@/utils/chatDraftInsertion.utils'
import {
  containsMarkdownTable,
  isCompleteMarkdownTableBlock,
  splitMarkdownLines,
  stripMarkdownLineEnding,
} from '@/utils/streamingMarkdownFlush.utils'
import styles from '@/styles/MessageBubble.module.css'

interface MessageBubbleProps {
  message: ChatMessage
  sessionId: string
  questionMessage?: ChatMessage | null
  isGuidedInput?: boolean
  isStreaming?: boolean
  runMarker?: ChatMessageRunMarker | null
  inlineNotice?: ChatInlineNoticeMeta | null
  showToolDetails?: boolean
  planUpdateIndexByToolCallId?: ReadonlyMap<string, number>
  latestPlanUpdateToolCallId?: string | null
  activeWorkspaceRoot?: string | null
  workspaceRoots?: WorkspaceRootEntry[]
  billingModel?: {
    provider: ChatProviderId
    model: string
  } | null
  runtimeCostContexts?: ChatTurnContextSnapshot[]
  onOpenBrowserLink?: (url: string) => void | Promise<void>
  onRewindToMessage?: (messageId: string) => Promise<void>
  canRewindToMessage?: boolean
}

const cx = StyleUtils.bindCx(styles)
const MESSAGE_REMARK_PLUGINS = [remarkGfm]
const MERGED_TOOL_DETAIL_PREVIEW_LIMIT = 3
const HiddenToolCallNames = new Set(['visualize_read_me'])
const TailMarkerEligibleTags = ['p', 'li', 'h1', 'h2', 'h3', 'h4'] as const
const WebLinkPattern = /^https?:\/\//i
const ExternalNonWebLinkPattern = /^(mailto:|tel:)/i

interface StreamingMarkdownChunk {
  key: string
  text: string
  isTail: boolean
}

type MessageRenderSegment =
  | {
      kind: 'activity-group'
      key: string
      segments: ToolRenderSegment[]
      blocks: ToolCallBlockType[]
    }
  | { kind: 'segment'; key: string; segment: ToolRenderSegment }

interface PlanStepPreview {
  title: string
  objective: string | null
  status: string
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function readString(record: Record<string, unknown> | null, key: string): string | null {
  if (!record || typeof record[key] !== 'string') {
    return null
  }

  const value = String(record[key]).trim()
  return value.isBlank ? null : value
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

function formatMessageTime(timestamp: number, locale: AppLocale): string {
  return new Intl.DateTimeFormat(locale, {
    hour: '2-digit',
    minute: '2-digit',
  }).format(timestamp)
}

function formatMessageDateTime(timestamp: number, locale: AppLocale): string {
  return new Intl.DateTimeFormat(locale, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(timestamp)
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

function hasVisibleSegmentContent(segment: ToolRenderSegment): boolean {
  if (segment.kind === 'tool-group') {
    return segment.blocks.length > 0
  }

  if (segment.kind === 'merged-tool') {
    return segment.group.blocks.length > 0
  }

  if (segment.block.type === 'tool-call') {
    return true
  }

  if (segment.block.type === 'system-tool-install-suggestion') {
    return true
  }

  return !segment.block.text.isBlank
}

function readPlanSteps(value: unknown): PlanStepPreview[] {
  if (!Array.isArray(value)) {
    return []
  }

  return value.flatMap((item): PlanStepPreview[] => {
    const record = asRecord(item)
    const title = readString(record, 'title') ?? readString(record, 'step')

    if (!title) {
      return []
    }

    return [
      {
        title,
        objective: readString(record, 'objective'),
        status: readString(record, 'status') ?? 'pending',
      },
    ]
  })
}

function getPlanSteps(block: ToolCallBlockType): PlanStepPreview[] {
  const resultRecord = asRecord(block.result)
  const resultSteps = readPlanSteps(resultRecord?.plan)

  return resultSteps.length ? resultSteps : readPlanSteps(block.args.plan)
}

function getPlanExplanation(block: ToolCallBlockType): string | null {
  const resultRecord = asRecord(block.result)
  return readString(resultRecord, 'explanation') ?? readString(block.args, 'explanation')
}

function getCurrentPlanDetailStep(steps: PlanStepPreview[]): PlanStepPreview | null {
  return (
    steps.find((step) => ['delegated', 'running', 'in_progress'].includes(step.status)) ??
    steps.find((step) => step.status === 'pending') ??
    steps[steps.length - 1] ??
    null
  )
}

function isWorkspaceTargetDetail(detail: string | null): boolean {
  const normalized = detail?.replaceAll(/\s+/g, ' ').trim().toLowerCase()

  if (!normalized) {
    return false
  }

  return (
    /^(写入|保存|输出|生成到).*(session|会话).*(工区|工作区)$/.test(normalized) ||
    /^(write|save|output|export).*\b(session workspace|session work area)\b/.test(normalized)
  )
}

function getVisiblePlanObjective(step: PlanStepPreview): string | null {
  if (!step.objective || isWorkspaceTargetDetail(step.objective)) {
    return null
  }

  return step.objective.replaceAll(/\s+/g, ' ').trim() === step.title.replaceAll(/\s+/g, ' ').trim()
    ? null
    : step.objective
}

function getPlanMergedDetail(block: ToolCallBlockType): string | null {
  const steps = getPlanSteps(block)
  const currentStep = getCurrentPlanDetailStep(steps)
  const explanation = getPlanExplanation(block)
  const visibleExplanation = isWorkspaceTargetDetail(explanation) ? null : explanation

  if (!currentStep) {
    return visibleExplanation
  }

  const objective = getVisiblePlanObjective(currentStep)
  return [currentStep.title, objective ?? visibleExplanation]
    .filter((value): value is string => typeof value === 'string' && !value.isBlank)
    .join(' · ')
}

function getMergedToolDetails(
  blocks: ToolCallBlockType[],
  formatPathForDisplay?: (path: string) => string,
  locale?: AppLocale
): string[] {
  const seen = new Set<string>()
  const details: string[] = []

  blocks.forEach((block) => {
    const blockDetails =
      block.toolName === 'update_plan'
        ? [getPlanMergedDetail(block)].filter(
            (detail): detail is string => typeof detail === 'string' && !detail.isBlank
          )
        : getToolDetailItems(block, formatPathForDisplay, locale)

    blockDetails.forEach((detail) => {
      if (!detail || seen.has(detail)) {
        return
      }

      seen.add(detail)
      details.push(detail)
    })
  })

  return details
}

function readRawString(record: Record<string, unknown> | null, key: string): string | null {
  if (!record || typeof record[key] !== 'string') {
    return null
  }

  const value = String(record[key])
  return value.trim().isBlank ? null : value
}

function getToolBlockCommand(block: ToolCallBlockType): string | null {
  const resultRecord = asRecord(block.result)
  const argsRecord = asRecord(block.args)
  return readRawString(resultRecord, 'command') ?? readRawString(argsRecord, 'command')
}

function getMergedCommandCopyValue(group: MergedToolCallGroup): string | null {
  if (!isCommandToolName(group.toolName)) {
    return null
  }

  const seen = new Set<string>()
  const commands: string[] = []

  group.blocks.forEach((block) => {
    const command = getToolBlockCommand(block)
    if (!command || command.trim().isBlank || seen.has(command)) {
      return
    }

    seen.add(command)
    commands.push(command)
  })

  if (!commands.length) {
    return null
  }

  return commands.join('\n')
}

function getToolLeadingIcon(toolName: string): React.ReactElement {
  if (toolName === 'update_plan') {
    return <ListChecksIcon size={12} />
  }

  return isCommandToolName(toolName) ? <TerminalWindowIcon size={12} /> : <WrenchIcon size={12} />
}

function shouldRenderToolBlockCompact(toolName: string): boolean {
  return toolName !== 'apply_edits'
}

function getStreamingTextSegmentKey(segments: ToolRenderSegment[]): string | undefined {
  const tailSegment = [...segments].reverse().find(hasVisibleSegmentContent)

  return tailSegment?.kind === 'block' && tailSegment.block.type === 'text'
    ? tailSegment.key
    : undefined
}

function getToolBlocksFromRenderSegment(
  segment: ToolRenderSegment,
  isExcludedToolCall: ToolActivitySummaryExclusionPredicate = isToolActivitySummaryExcludedToolCall
): ToolCallBlockType[] {
  if (segment.kind === 'tool-group') {
    return segment.blocks.filter((block) => !isExcludedToolCall(block))
  }

  if (segment.kind === 'merged-tool') {
    return segment.group.blocks.filter((block) => !isExcludedToolCall(block))
  }

  return segment.block.type === 'tool-call' && !isExcludedToolCall(segment.block)
    ? [segment.block]
    : []
}

function buildMessageRenderSegments(
  segments: ToolRenderSegment[],
  isExcludedToolCall: ToolActivitySummaryExclusionPredicate = isToolActivitySummaryExcludedToolCall
): MessageRenderSegment[] {
  const messageSegments: MessageRenderSegment[] = []
  let pendingSegments: ToolRenderSegment[] = []
  let pendingBlocks: ToolCallBlockType[] = []

  const flushPendingSegments = (): void => {
    if (!pendingSegments.length) {
      return
    }

    messageSegments.push({
      kind: 'activity-group',
      key: `activity:${pendingBlocks[0]?.toolCallId ?? pendingSegments[0].key}`,
      segments: pendingSegments,
      blocks: pendingBlocks,
    })
    pendingSegments = []
    pendingBlocks = []
  }

  segments.forEach((segment) => {
    const toolBlocks = getToolBlocksFromRenderSegment(segment, isExcludedToolCall)

    if (toolBlocks.length) {
      pendingSegments.push(segment)
      pendingBlocks.push(...toolBlocks)
      return
    }

    flushPendingSegments()
    messageSegments.push({
      kind: 'segment',
      key: segment.key,
      segment,
    })
  })

  flushPendingSegments()
  return messageSegments
}

function messageSegmentHasStartedText(segment: MessageRenderSegment): boolean {
  return (
    segment.kind === 'segment' &&
    segment.segment.kind === 'block' &&
    segment.segment.block.type === 'text' &&
    !segment.segment.block.text.isBlank
  )
}

function messageSegmentHasStartedContent(segment: MessageRenderSegment): boolean {
  if (segment.kind === 'activity-group') {
    return segment.blocks.length > 0
  }

  return hasVisibleSegmentContent(segment.segment)
}

function hasStartedTextAfterSegment(segments: MessageRenderSegment[], index: number): boolean {
  return segments.slice(index + 1).some(messageSegmentHasStartedText)
}

function hasStartedContentAfterSegment(segments: MessageRenderSegment[], index: number): boolean {
  return segments.slice(index + 1).some(messageSegmentHasStartedContent)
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

function MessageRewindButton({
  messageId,
  disabled = false,
  onRewind,
}: {
  messageId: string
  disabled?: boolean
  onRewind?: (messageId: string) => Promise<void>
}): React.ReactElement | null {
  const { t } = useI18n()
  const message = useGlobalMessage()
  const [open, setOpen] = useState(false)
  const [isRewinding, setIsRewinding] = useState(false)

  const handleConfirm = useLockFn(async (): Promise<void> => {
    if (!onRewind) {
      return
    }

    try {
      setIsRewinding(true)
      await onRewind(messageId)
      setOpen(false)
      message.success({
        title: t('chat.rewindSuccessTitle'),
        description: t('chat.rewindSuccessDescription'),
        duration: 2600,
      })
    } catch (error) {
      const appError = AppError.from(error)
      message.open({
        title: t('chat.rewindErrorTitle'),
        description: appError.message.trim() || t('chat.rewindErrorFallback'),
        tone: appError.code === 'VALIDATION' || appError.code === 'NOT_FOUND' ? 'warning' : 'error',
        showClose: true,
      })
    } finally {
      setIsRewinding(false)
    }
  })

  if (!onRewind || disabled) {
    return null
  }

  return (
    <>
      <IconButton
        label={t('chat.rewindToBeforeMessage')}
        variant="ghost"
        size="icon-sm"
        className={styles.messageRewindButton}
        disabled={isRewinding}
        onClick={() => setOpen(true)}
      >
        <ClockCounterClockwiseIcon size={14} />
      </IconButton>
      <Dialog
        open={open}
        onOpenChange={(nextOpen) => {
          if (!isRewinding) {
            setOpen(nextOpen)
          }
        }}
      >
        <DialogContent
          showClose={!isRewinding}
          onInteractOutside={(event) => {
            event.preventDefault()
          }}
        >
          <DialogHeader>
            <DialogTitle>{t('chat.rewindDialogTitle')}</DialogTitle>
            <DialogDescription>{t('chat.rewindDialogDescription')}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isRewinding}
              onClick={() => setOpen(false)}
            >
              {t('common.cancel')}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isRewinding}
              onClick={() => {
                void handleConfirm()
              }}
            >
              {isRewinding && (
                <SpinnerGapIcon size={14} className={styles.assistantMemorySpinIcon} />
              )}
              {isRewinding ? t('chat.rewindPendingAction') : t('chat.rewindConfirmAction')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}

function MessageTimestamp({
  timestamp,
  locale,
  className,
}: {
  timestamp: number
  locale: AppLocale
  className?: string
}): React.ReactElement | null {
  const date = new Date(timestamp)

  if (!Number.isFinite(timestamp) || Number.isNaN(date.getTime())) {
    return null
  }

  const label = formatMessageTime(timestamp, locale)
  const title = formatMessageDateTime(timestamp, locale)

  return (
    <time
      className={StyleUtils.cx(styles.messageTimestamp, className)}
      dateTime={date.toISOString()}
      title={title}
    >
      {label}
    </time>
  )
}

function MessageCostEstimate({
  estimate,
  locale,
}: {
  estimate: MessageCostEstimateValue | null
  locale: AppLocale
}): React.ReactElement | null {
  if (!estimate) {
    return null
  }

  const label = formatMessageCostEstimate(locale, estimate.usd)
  const title = `${new Intl.NumberFormat(locale).format(estimate.inputTokens)} input tokens · ${new Intl.NumberFormat(locale).format(estimate.outputTokens)} output tokens`

  return (
    <span className={styles.messageCostEstimate} title={title}>
      {label}
    </span>
  )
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
              <FileTypeIcon
                fileName={attachment.name}
                mediaType={attachment.mediaType}
                size={14}
                className={styles.userFileIcon}
              />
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
  onOpenBrowserLink,
}: {
  text: string
  isStreaming?: boolean
  onOpenBrowserLink?: (url: string) => void | Promise<void>
}): React.ReactElement | null {
  const { t } = useI18n()
  const [expanded, setExpanded] = useState(isStreaming)
  const { mounted: isMounted, visible: isVisible } = useDisclosurePresence(expanded)
  const components = useTailAwareMarkdownComponents(text, null, undefined, onOpenBrowserLink)

  useEffect(() => {
    if (isStreaming) {
      setExpanded(true)
      return
    }

    setExpanded(false)
  }, [isStreaming])

  if (text.isBlank) {
    return null
  }

  const label = t('chat.thinkingProcess')

  return (
    <div className={cx('toolActivityDisclosure', 'thinkingBlock')}>
      <button
        type="button"
        className={cx('toolActivityToggle', isStreaming && 'toolActivityToggleRunning')}
        aria-expanded={expanded}
        title={label}
        onClick={() => setExpanded((value) => !value)}
      >
        <span className={styles.toolActivityLabel}>{label}</span>
        <CaretRightIcon
          size={14}
          weight="bold"
          className={cx('toolActivityChevron', expanded && 'toolActivityChevronExpanded')}
          aria-hidden="true"
        />
      </button>
      {isMounted && (
        <div
          className={cx('toolActivityBodyShell', isVisible && 'toolActivityBodyShellExpanded')}
          aria-hidden={!isVisible}
        >
          <div className={styles.toolActivityBodyFrame}>
            <div className={styles.toolActivityBody}>
              <div className={cx('markdownContent', 'markdownThinkingContent')}>
                <ReactMarkdown remarkPlugins={MESSAGE_REMARK_PLUGINS} components={components}>
                  {text}
                </ReactMarkdown>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function ToolActivityDisclosure({
  blocks,
  children,
}: {
  blocks: ToolCallBlockType[]
  children: React.ReactNode
}): React.ReactElement {
  const { t, locale } = useI18n()
  const [expanded, setExpanded] = useState(false)
  const { mounted: isMounted, visible: isVisible } = useDisclosurePresence(expanded)
  const hasRunningTool = blocks.some((block) => block.isRunning)
  const summary = useMemo(() => getToolActivityGroupSummary(blocks, locale), [blocks, locale])
  const label = summary || t('chat.toolCalls')

  return (
    <div className={styles.toolActivityDisclosure}>
      <button
        type="button"
        className={cx('toolActivityToggle', hasRunningTool && 'toolActivityToggleRunning')}
        aria-expanded={expanded}
        title={label}
        onClick={() => setExpanded((value) => !value)}
      >
        {hasRunningTool && <span className={styles.runningStatusDot} aria-hidden="true" />}
        <span className={styles.toolActivityLabel}>{label}</span>
        <CaretRightIcon
          size={14}
          weight="bold"
          className={cx('toolActivityChevron', expanded && 'toolActivityChevronExpanded')}
          aria-hidden="true"
        />
      </button>
      {isMounted && (
        <div
          className={cx('toolActivityBodyShell', isVisible && 'toolActivityBodyShellExpanded')}
          aria-hidden={!isVisible}
        >
          <div className={styles.toolActivityBodyFrame}>
            <div className={styles.toolActivityBody}>{children}</div>
          </div>
        </div>
      )}
    </div>
  )
}

function ToolCallGroup({
  blocks,
  sessionId,
  planUpdateIndexByToolCallId,
  formatPathForDisplay,
}: {
  blocks: ToolCallBlockType[]
  sessionId: string
  planUpdateIndexByToolCallId?: ReadonlyMap<string, number>
  formatPathForDisplay?: (path: string) => string
}): React.ReactElement {
  const mergedGroups = useMemo(() => mergeToolCallGroups(blocks), [blocks])

  return (
    <div className={styles.toolGroupBody}>
      {mergedGroups.map((group) => (
        <MergedToolCallRow
          key={group.key}
          group={group}
          sessionId={sessionId}
          planUpdateIndexByToolCallId={planUpdateIndexByToolCallId}
          formatPathForDisplay={formatPathForDisplay}
        />
      ))}
    </div>
  )
}

function MergedToolCallRow({
  group,
  sessionId,
  planUpdateIndexByToolCallId,
  formatPathForDisplay,
}: {
  group: MergedToolCallGroup
  sessionId: string
  planUpdateIndexByToolCallId?: ReadonlyMap<string, number>
  formatPathForDisplay?: (path: string) => string
}): React.ReactElement {
  const { locale, t } = useI18n()
  const count = group.blocks.length
  const details = getMergedToolDetails(group.blocks, formatPathForDisplay, locale)
  const visibleDetails = details.slice(0, MERGED_TOOL_DETAIL_PREVIEW_LIMIT)
  const hasMoreDetails = details.length > visibleDetails.length
  const detailSeparator = t('common.shortListSeparator')
  const detailText = visibleDetails.join(detailSeparator)
  const displayName = getToolDisplayName(group.toolName, locale)
  const commandCopyValue = getMergedCommandCopyValue(group)
  const title = [displayName, details.join(detailSeparator), `×${count}`]
    .filter((value) => !value.isBlank)
    .join(' ')
  const planUpdateIndex = planUpdateIndexByToolCallId?.get(group.representative.toolCallId)

  if (count <= 1) {
    return (
      <div className={styles.toolGroupRow}>
        <ToolCallBlock
          block={group.representative}
          compact
          sessionId={sessionId}
          planUpdateIndex={planUpdateIndex}
          formatPathForDisplay={formatPathForDisplay}
        />
      </div>
    )
  }

  return (
    <CompactToolRow
      className={styles.toolGroupRow}
      title={title}
      tone="success"
      icon={getToolLeadingIcon(group.toolName)}
      label={displayName}
      detail={
        detailText ? (
          <>
            {detailText}
            {hasMoreDetails ? <span className={styles.mergedToolCallEllipsis}>…</span> : null}
          </>
        ) : undefined
      }
      detailTitle={details.join(detailSeparator)}
      count={`×${count}`}
      action={
        commandCopyValue ? (
          <CopyButton
            value={commandCopyValue}
            label={t('chat.commandCopy')}
            copiedLabel={t('chat.codeBlockCopied')}
          />
        ) : undefined
      }
    />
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
  tailNode?: React.ReactElement | null,
  formatPathForDisplay?: (path: string) => string,
  onOpenBrowserLink?: (url: string) => void | Promise<void>
): typeof mdComps {
  return useMemo(() => {
    const markdownComponents = formatPathForDisplay
      ? {
          ...mdComps,
          code: (props: React.ComponentProps<typeof MarkdownCodeBlock>) => (
            <MarkdownCodeBlock {...props} formatPathForDisplay={formatPathForDisplay} />
          ),
        }
      : mdComps
    const linkAwareMarkdownComponents = onOpenBrowserLink
      ? {
          ...markdownComponents,
          a: ({
            href,
            onClick,
            ...props
          }: React.ComponentPropsWithoutRef<'a'>): React.ReactElement => {
            const link = typeof href === 'string' ? href : ''
            const shouldOpenInBrowser = WebLinkPattern.test(link)
            const shouldOpenExternally = ExternalNonWebLinkPattern.test(link)

            return (
              <a
                {...props}
                href={href}
                target={shouldOpenExternally ? '_blank' : props.target}
                rel={shouldOpenExternally ? 'noopener noreferrer' : props.rel}
                onClick={(event) => {
                  onClick?.(event)
                  if (event.defaultPrevented || !shouldOpenInBrowser || event.button !== 0) {
                    return
                  }

                  event.preventDefault()
                  void onOpenBrowserLink(link)
                }}
              />
            )
          },
        }
      : markdownComponents

    if (!tailNode) {
      return linkAwareMarkdownComponents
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
      ...linkAwareMarkdownComponents,
      ...tailAwareEntries,
    }
  }, [formatPathForDisplay, onOpenBrowserLink, sourceText, tailNode])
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
        icon: <PauseCircleIcon size={14} weight="fill" />,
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
  formatPathForDisplay,
  onOpenBrowserLink,
}: {
  block: TextBlock
  tailMarker?: ChatMessageRunMarker | null
  formatPathForDisplay?: (path: string) => string
  onOpenBrowserLink?: (url: string) => void | Promise<void>
}): React.ReactElement | null {
  const tailMarkerNode = tailMarker ? <MessageStatusMarker marker={tailMarker} /> : null
  const components = useTailAwareMarkdownComponents(
    block.text,
    tailMarkerNode,
    formatPathForDisplay,
    onOpenBrowserLink
  )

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
  formatPathForDisplay,
  onOpenBrowserLink,
}: {
  text: string
  showCaret: boolean
  formatPathForDisplay?: (path: string) => string
  onOpenBrowserLink?: (url: string) => void | Promise<void>
}): React.ReactElement | null {
  const caretNode = showCaret ? <span className={styles.streamingCaret} aria-hidden="true" /> : null
  const components = useTailAwareMarkdownComponents(
    text,
    caretNode,
    formatPathForDisplay,
    onOpenBrowserLink
  )
  const showFallbackCaret =
    showCaret && (hasOpenMarkdownFence(text) || endsWithMarkdownFenceLine(text))
  const shouldPreservePlainText =
    showCaret && containsMarkdownTable(text) && !isCompleteMarkdownTableBlock(text)

  if (text.isBlank) {
    return null
  }

  if (shouldPreservePlainText) {
    return (
      <div className={cx('markdownContent', 'streamingMarkdownChunk')}>
        <pre className={styles.streamingPlainText}>
          {text}
          {caretNode}
        </pre>
      </div>
    )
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
  formatPathForDisplay,
  onOpenBrowserLink,
}: {
  block: TextBlock
  showCaret: boolean
  formatPathForDisplay?: (path: string) => string
  onOpenBrowserLink?: (url: string) => void | Promise<void>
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
          formatPathForDisplay={formatPathForDisplay}
          onOpenBrowserLink={onOpenBrowserLink}
        />
      ))}
    </div>
  )
}

function SystemToolInstallSuggestionCard({
  block,
}: {
  block: Extract<ContentBlock, { type: 'system-tool-install-suggestion' }>
}): React.ReactElement {
  const { locale, t } = useI18n()
  const message = useGlobalMessage()
  const [status, setStatus] = useState<'idle' | 'installing' | 'installed' | 'failed'>('idle')
  const [isRejecting, setIsRejecting] = useState(false)
  const [rejectionText, setRejectionText] = useState('')
  const suggestion = block.suggestion
  const canInstall = suggestion.installAvailable && !!suggestion.installCommand
  const onlineAlternative = suggestion.alternatives?.find(
    (alternative) => alternative.id === 'browser-online'
  )
  const getLocalizedText = (text: { 'zh-CN': string; 'en-US': string }): string =>
    text[locale] ?? text['zh-CN'] ?? text['en-US']

  const handleInstall = useLockFn(async (): Promise<void> => {
    if (!canInstall || status === 'installing' || status === 'installed') {
      return
    }

    setStatus('installing')

    try {
      const result = Result.unwrap(
        await window.api.installSystemTool({
          suggestionId: suggestion.id,
        })
      )

      if (result.installed) {
        setStatus('installed')
        message.success({
          title: t('systemToolInstall.readyTitle'),
          description: t('systemToolInstall.installedSummary', { label: suggestion.label }),
          duration: 3200,
        })
        return
      }

      setStatus('failed')
      message.open({
        title: t('systemToolInstall.commandStillMissingTitle'),
        description: t('systemToolInstall.commandStillMissingDescription', {
          label: suggestion.label,
        }),
        tone: 'warning',
        showClose: true,
      })
    } catch (error) {
      const appError = AppError.from(error)
      setStatus('failed')
      message.open({
        title: t('systemToolInstall.installFailed'),
        description: appError.message,
        tone: 'error',
        showClose: true,
      })
    }
  })

  const buttonLabel =
    status === 'installing'
      ? t('systemToolInstall.installing')
      : status === 'installed'
        ? t('systemToolInstall.installed')
        : t('systemToolInstall.install')
  const title = t('systemToolInstall.suggestionTitle', { label: suggestion.label })
  const description = t('systemToolInstall.suggestionDescription', { command: suggestion.command })
  const buildRejectDraft = (): string => {
    const trimmed = rejectionText.trim()
    if (trimmed) {
      return t('systemToolInstall.rejectDraftWithReason', {
        label: suggestion.label,
        reason: trimmed,
      })
    }

    return t('systemToolInstall.rejectDraftFallback', { label: suggestion.label })
  }
  const handleTellModel = (): void => {
    window.dispatchEvent(
      new CustomEvent(InsertChatDraftEventName, {
        detail: {
          text: buildRejectDraft(),
        },
      })
    )
  }
  const handleUseAlternative = (): void => {
    if (!onlineAlternative) {
      return
    }

    window.dispatchEvent(
      new CustomEvent(InsertChatDraftEventName, {
        detail: {
          text: getLocalizedText(onlineAlternative.draft),
        },
      })
    )
  }

  return (
    <div className={styles.systemToolSuggestionCard}>
      <div className={styles.systemToolSuggestionIcon} aria-hidden="true">
        {status === 'installed' ? (
          <CheckCircleIcon size={17} weight="fill" />
        ) : status === 'failed' ? (
          <XCircleIcon size={17} weight="fill" />
        ) : (
          <WrenchIcon size={17} weight="duotone" />
        )}
      </div>
      <div className={styles.systemToolSuggestionBody}>
        <div className={styles.systemToolSuggestionTitle}>{title}</div>
        <div className={styles.systemToolSuggestionDescription}>{description}</div>
        {suggestion.installCommand ? (
          <code className={styles.systemToolSuggestionCommand}>{suggestion.installCommand}</code>
        ) : null}
        {onlineAlternative ? (
          <div className={styles.systemToolSuggestionAlternativeDescription}>
            {getLocalizedText(onlineAlternative.description)}
          </div>
        ) : null}
        {isRejecting ? (
          <div className={styles.systemToolSuggestionRejectPanel}>
            <label className={styles.systemToolSuggestionRejectLabel}>
              {t('confirmation.optionalNote')}
            </label>
            <Textarea
              size="sm"
              className={styles.systemToolSuggestionRejectTextarea}
              value={rejectionText}
              placeholder={t('systemToolInstall.suggestionRejectionPlaceholder')}
              onChange={(event) => setRejectionText(event.currentTarget.value)}
              autoFocus
            />
            <div className={styles.systemToolSuggestionRejectActions}>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setIsRejecting(false)
                  setRejectionText('')
                }}
              >
                {t('confirmation.back')}
              </Button>
              <Button size="sm" variant="outline" onClick={handleTellModel}>
                {t('systemToolInstall.tellModel')}
              </Button>
            </div>
          </div>
        ) : null}
      </div>
      <Button
        size="sm"
        variant={status === 'installed' ? 'secondary' : 'default'}
        disabled={!canInstall || status === 'installing' || status === 'installed'}
        onClick={handleInstall}
        className={styles.systemToolSuggestionButton}
      >
        {status === 'installing' ? <SpinnerGapIcon size={14} /> : <WrenchIcon size={14} />}
        {buttonLabel}
      </Button>
      {onlineAlternative ? (
        <Button
          size="sm"
          variant="outline"
          onClick={handleUseAlternative}
          className={styles.systemToolSuggestionButton}
        >
          <CaretRightIcon size={14} />
          {getLocalizedText(onlineAlternative.label)}
        </Button>
      ) : null}
      {!isRejecting ? (
        <Button
          size="sm"
          variant="outline"
          onClick={() => setIsRejecting(true)}
          className={styles.systemToolSuggestionButton}
        >
          {t('systemToolInstall.doNotInstall')}
        </Button>
      ) : null}
    </div>
  )
}

function renderContentBlock(
  block: ContentBlock,
  isStreaming: boolean,
  showStreamingCaret: boolean,
  sessionId: string,
  runMarker?: ChatMessageRunMarker | null,
  planUpdateIndex?: number,
  formatPathForDisplay?: (path: string) => string,
  onOpenBrowserLink?: (url: string) => void | Promise<void>
): React.ReactElement | null {
  if (block.type === 'tool-call') {
    return (
      <ToolCallBlock
        block={block}
        compact={shouldRenderToolBlockCompact(block.toolName)}
        sessionId={sessionId}
        planUpdateIndex={planUpdateIndex}
        formatPathForDisplay={formatPathForDisplay}
      />
    )
  }

  if (block.type === 'thinking') {
    return (
      <ThinkingBlock
        text={block.text}
        isStreaming={isStreaming && showStreamingCaret}
        onOpenBrowserLink={onOpenBrowserLink}
      />
    )
  }

  if (block.type === 'system-tool-install-suggestion') {
    return <SystemToolInstallSuggestionCard block={block} />
  }

  if (block.text.isBlank) {
    return null
  }

  if (isStreaming) {
    return (
      <StreamingTextBlock
        block={block}
        showCaret={showStreamingCaret}
        formatPathForDisplay={formatPathForDisplay}
        onOpenBrowserLink={onOpenBrowserLink}
      />
    )
  }

  return (
    <MessageMarkdownBlock
      block={block}
      tailMarker={runMarker}
      formatPathForDisplay={formatPathForDisplay}
      onOpenBrowserLink={onOpenBrowserLink}
    />
  )
}

function MessageBubbleInner({
  message,
  sessionId,
  questionMessage = null,
  isGuidedInput = false,
  isStreaming = false,
  runMarker = null,
  inlineNotice = null,
  showToolDetails = true,
  planUpdateIndexByToolCallId,
  latestPlanUpdateToolCallId = null,
  activeWorkspaceRoot = null,
  workspaceRoots = [],
  billingModel = null,
  runtimeCostContexts = [],
  onOpenBrowserLink,
  onRewindToMessage,
  canRewindToMessage = true,
}: MessageBubbleProps): React.ReactElement | null {
  const { t, locale } = useI18n()
  const copyText = useMemo(() => extractMessageText(message), [message])
  const questionText = useMemo(
    () => (questionMessage ? extractMessageText(questionMessage) : ''),
    [questionMessage]
  )
  const answerCostEstimate = useMemo(
    () =>
      message.role === 'assistant' && billingModel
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
      message.role,
      questionText,
      runtimeCostContexts,
    ]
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
  const actionPathCandidates = useMemo(() => {
    const candidates = new Set<string>()

    if (activeWorkspaceRoot?.trim()) {
      candidates.add(activeWorkspaceRoot.trim())
    }

    actionItems.forEach((item) => {
      const itemPaths = [item.openPath, item.detail]

      itemPaths.forEach((path) => {
        if (!path?.trim()) {
          return
        }

        candidates.add(resolveWorkspacePath(path, activeWorkspaceRoot))
      })
    })

    return [...candidates]
  }, [actionItems, activeWorkspaceRoot])
  const resolveMessagePath = useMemo(
    () => (path: string) => resolveWorkspacePath(path, activeWorkspaceRoot, actionPathCandidates),
    [actionPathCandidates, activeWorkspaceRoot]
  )
  const formatMessagePathForDisplay = useMemo(
    () => (path: string) => formatWorkspacePathForDisplay(resolveMessagePath(path), workspaceRoots),
    [resolveMessagePath, workspaceRoots]
  )
  const isPlanAwareExcludedToolCall = useMemo<ToolActivitySummaryExclusionPredicate>(
    () => (block) => {
      if (block.toolName === 'update_plan') {
        return block.toolCallId === latestPlanUpdateToolCallId
      }

      return isToolActivitySummaryExcludedToolCall(block)
    },
    [latestPlanUpdateToolCallId]
  )
  const {
    messageRenderSegments,
    hasVisibleToolBlocks,
    hasRenderableContent,
    lastTextSegmentKey,
    streamingTextSegmentKey,
  } = useMemo(() => {
    const visibleBlocks = getVisibleMessageBlocks(message, showToolDetails)
    const nextRenderableSegments = buildToolRenderSegments(visibleBlocks, undefined, {
      isToolActivitySummaryExcludedToolCall: isPlanAwareExcludedToolCall,
    })

    return {
      messageRenderSegments: buildMessageRenderSegments(
        nextRenderableSegments,
        isPlanAwareExcludedToolCall
      ),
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
  }, [isPlanAwareExcludedToolCall, message, showToolDetails])

  async function handleOpenAction(path: string): Promise<void> {
    Result.unwrap(await window.api.openPath(sessionId, resolveMessagePath(path)))
  }

  async function handleRevealAction(path: string): Promise<void> {
    Result.unwrap(await window.api.revealPath(sessionId, resolveMessagePath(path)))
  }

  if (message.role === 'user') {
    const canShowRewindAction = !!onRewindToMessage && canRewindToMessage
    const hasUserActions = canShowRewindAction || !copyText.isBlank

    return (
      <div
        className={cx('root', 'user')}
        data-message-id={message.id}
        data-message-role={message.role}
        data-guided-input={isGuidedInput ? 'true' : undefined}
      >
        <div className={styles.userRow}>
          {hasUserActions && (
            <div className={styles.userCopySlot}>
              {canShowRewindAction && (
                <MessageRewindButton
                  messageId={message.id}
                  disabled={!canRewindToMessage}
                  onRewind={onRewindToMessage}
                />
              )}
              {!copyText.isBlank && (
                <MessageCopyButton
                  text={copyText}
                  label={t('chat.copyPrompt')}
                  copiedLabel={t('chat.codeBlockCopied')}
                />
              )}
            </div>
          )}
          <div className={styles.userBubble}>
            {isGuidedInput && (
              <div className={styles.guidedInputLabel} title={t('chat.guidedConversation')}>
                <ArrowBendDownLeftIcon
                  size={14}
                  mirrored
                  className={styles.guidedInputIcon}
                  aria-hidden="true"
                />
                <span>{t('chat.guidedConversation')}</span>
              </div>
            )}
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
          <MessageTimestamp
            timestamp={message.timestamp}
            locale={locale}
            className={styles.userMessageTimestamp}
          />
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

  const renderToolRenderSegment = (
    segment: ToolRenderSegment,
    isCurrentStreamingSegment = false
  ): React.ReactElement | null => {
    if (segment.kind === 'tool-group') {
      return (
        <ToolCallGroup
          key={segment.key}
          blocks={segment.blocks}
          sessionId={sessionId}
          planUpdateIndexByToolCallId={planUpdateIndexByToolCallId}
          formatPathForDisplay={formatMessagePathForDisplay}
        />
      )
    }

    if (segment.kind === 'merged-tool') {
      return (
        <MergedToolCallRow
          key={segment.key}
          group={segment.group}
          sessionId={sessionId}
          planUpdateIndexByToolCallId={planUpdateIndexByToolCallId}
          formatPathForDisplay={formatMessagePathForDisplay}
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
          isCurrentStreamingSegment || segment.key === streamingTextSegmentKey,
          sessionId,
          !isStreaming && runMarker && segment.key === lastTextSegmentKey ? runMarker : null,
          planUpdateIndex,
          formatMessagePathForDisplay,
          onOpenBrowserLink
        )}
      </React.Fragment>
    )
  }

  const shouldRenderInlineActivitySegment = (
    segment: MessageRenderSegment,
    index: number
  ): boolean => {
    if (isStreaming) {
      return false
    }

    if (segment.kind === 'activity-group') {
      return !isStreaming || hasStartedTextAfterSegment(messageRenderSegments, index)
    }

    return (
      segment.segment.kind === 'block' &&
      segment.segment.block.type === 'thinking' &&
      !segment.segment.block.text.isBlank
    )
  }

  const renderMessageRenderSegment = (
    segment: MessageRenderSegment,
    index: number
  ): React.ReactElement | null => {
    if (segment.kind !== 'activity-group') {
      const isCurrentStreamingSegment =
        isStreaming && !hasStartedContentAfterSegment(messageRenderSegments, index)
      return renderToolRenderSegment(segment.segment, isCurrentStreamingSegment)
    }

    const hasFoldedPlanUpdate = segment.blocks.some((block) => block.toolName === 'update_plan')
    const hasRunningTool = segment.blocks.some((block) => block.isRunning)
    const shouldCollapseActivityGroup =
      hasFoldedPlanUpdate ||
      !hasRunningTool ||
      !isStreaming ||
      hasStartedContentAfterSegment(messageRenderSegments, index)
    const children = segment.segments.map((toolSegment) => renderToolRenderSegment(toolSegment))

    return shouldCollapseActivityGroup ? (
      <ToolActivityDisclosure key={segment.key} blocks={segment.blocks}>
        {children}
      </ToolActivityDisclosure>
    ) : (
      <React.Fragment key={segment.key}>{children}</React.Fragment>
    )
  }

  const renderAssistantSegments = (): React.ReactNode[] => {
    const renderedSegments: React.ReactNode[] = []
    let inlineActivitySegments: React.ReactElement[] = []
    let inlineActivityKey: string | null = null

    const flushInlineActivitySegments = (): void => {
      if (!inlineActivitySegments.length) {
        return
      }

      if (inlineActivitySegments.length === 1) {
        renderedSegments.push(inlineActivitySegments[0])
      } else {
        renderedSegments.push(
          <div
            key={`activity-row:${inlineActivityKey ?? renderedSegments.length}`}
            className={styles.toolActivitySummaryRow}
          >
            {inlineActivitySegments}
          </div>
        )
      }

      inlineActivitySegments = []
      inlineActivityKey = null
    }

    messageRenderSegments.forEach((segment, index) => {
      const renderedSegment = renderMessageRenderSegment(segment, index)

      if (!renderedSegment) {
        return
      }

      if (shouldRenderInlineActivitySegment(segment, index)) {
        inlineActivityKey ??= segment.key
        inlineActivitySegments.push(renderedSegment)
        return
      }

      flushInlineActivitySegments()
      renderedSegments.push(renderedSegment)
    })

    flushInlineActivitySegments()
    return renderedSegments
  }

  return (
    <div
      className={cx('root', 'assistant', hasVisibleToolBlocks && 'assistantWithTools')}
      data-message-id={message.id}
      data-message-role={message.role}
    >
      <div className={cx('assistantRow', hasVisibleToolBlocks && 'assistantRowWithTools')}>
        <div className={cx('assistantBubble', hasVisibleToolBlocks && 'assistantBubbleWithTools')}>
          <div className={styles.assistantSegments}>{renderAssistantSegments()}</div>

          {!isStreaming && (
            <MessageFileChangeSummary
              message={message}
              sessionId={sessionId}
              formatPathForDisplay={formatMessagePathForDisplay}
            />
          )}

          {hasActionItems && (
            <div className={styles.actionList}>
              {actionItems.map((item) => {
                const displayPath = item.openPath
                  ? formatMessagePathForDisplay(item.openPath)
                  : item.detail
                    ? formatMessagePathForDisplay(item.detail)
                    : item.title

                return (
                  <MessageActionRow
                    key={item.key}
                    item={item}
                    displayTitle={displayPath}
                    onClick={
                      item.openPath
                        ? () => {
                            void handleOpenAction(item.openPath!)
                          }
                        : undefined
                    }
                    onReveal={
                      item.openPath
                        ? () => {
                            void handleRevealAction(item.openPath!)
                          }
                        : undefined
                    }
                    revealLabel={t('chat.openContainingFolder')}
                  />
                )
              })}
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
            <div className={styles.assistantMessageMeta}>
              <MessageCostEstimate estimate={answerCostEstimate} locale={locale} />
              <MessageTimestamp timestamp={message.timestamp} locale={locale} />
            </div>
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
    prev.isGuidedInput === next.isGuidedInput &&
    prev.isStreaming === next.isStreaming &&
    prev.showToolDetails === next.showToolDetails &&
    prev.planUpdateIndexByToolCallId === next.planUpdateIndexByToolCallId &&
    prev.latestPlanUpdateToolCallId === next.latestPlanUpdateToolCallId &&
    prev.activeWorkspaceRoot === next.activeWorkspaceRoot &&
    prev.workspaceRoots === next.workspaceRoots &&
    prev.billingModel?.provider === next.billingModel?.provider &&
    prev.billingModel?.model === next.billingModel?.model &&
    prev.runtimeCostContexts === next.runtimeCostContexts &&
    prev.onOpenBrowserLink === next.onOpenBrowserLink &&
    prev.onRewindToMessage === next.onRewindToMessage &&
    prev.canRewindToMessage === next.canRewindToMessage &&
    areRunMarkersEqual(prev.runMarker, next.runMarker) &&
    areInlineNoticesEqual(prev.inlineNotice, next.inlineNotice)
  )
}

export const MessageBubble = memo(MessageBubbleInner, areMessageBubblePropsEqual)

MessageBubble.displayName = 'MessageBubble'
