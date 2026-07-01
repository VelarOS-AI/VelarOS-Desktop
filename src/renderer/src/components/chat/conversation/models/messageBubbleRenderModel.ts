import { asRecord, readFirstString } from '@utils'

import type {
  AppLocale,
  ChatAttachmentMeta,
  ChatMessage,
  ContentBlock,
  SerializedImageAttachment,
  TextBlock,
  ToolCallBlock as ToolCallBlockType,
} from '@velaros/core/types'

import type { ChatMessageRunMarker } from '@hooks/chat'
import type { ChatInlineNoticeMeta } from '@utils/chat/chatStatus.utils'
import { formatMessageCostEstimate } from '@utils/chat/messageCostEstimate.utils'
import { formatExactNumber } from '@utils/format/numberFormat.utils'
import { isGoalToolStateToolName } from '@utils/tool/goalToolBlock.utils'
import {
  isToolActivitySummaryExcludedToolCall,
  type ToolActivitySummaryExclusionPredicate,
  type ToolRenderSegment,
} from '@utils/tool/toolCallRenderGrouping.utils'
import { formatToolDurationMs } from '@utils/tool/toolCallSummary.utils'
import { translateMessage } from '@/i18n'

const HiddenToolCallNames = new Set(['visualize_read_me'])
const WorkspacePrepareEditToolName = 'ws_prepare_edit'
const WorkspaceApplyEditToolName = 'ws_apply_edit'

export type MessageRenderSegment =
  | {
      kind: 'activity-group'
      key: string
      segments: ToolRenderSegment[]
      blocks: ToolCallBlockType[]
    }
  | { kind: 'segment'; key: string; segment: ToolRenderSegment }

export interface MessageRenderSegmentOptions {
  isToolActivitySummaryExcludedToolCall?: ToolActivitySummaryExclusionPredicate
}

export interface VisibleMessageBlockOptions {
  hidePlanToolBlocks?: boolean
  hideGoalToolBlocks?: boolean
  /** 当前仍在等待作答的阻塞式动作卡 id；用于判断卡片是「待答」还是「已答」，据此决定是否隐藏同消息内的叙述文本。 */
  activeUserActionCardIds?: readonly string[]
}

export interface GoalCompletionActivitySummary {
  durationMs: Nullable<number>
  totalTokens: Nullable<number>
  costUsd: Nullable<number>
}

export interface ProcessedActivityDisclosureLabelOptions {
  goalCompletionSummary?: LooseOptional<GoalCompletionActivitySummary>
  responseDurationMs?: LooseOptional<number>
  isRunning?: boolean
}

export interface ProcessedActivitySummaryBoundaryOptions {
  allowTrailingActivity?: boolean
}

export interface ProcessedActivitySummaryBoundarySignalOptions {
  isStreaming: boolean
  runMarker?: LooseOptional<Pick<ChatMessageRunMarker, 'status' | 'turnKind'>>
}

export interface AssistantGeneratedArtifactsVisibilityOptions {
  isStreaming: boolean
  runMarker?: LooseOptional<Pick<ChatMessageRunMarker, 'status'>>
}

export interface StreamingThinkingRevealGateOptions {
  isStreaming: boolean
  completedThinkingSegmentKeys: ReadonlySet<string>
}

export function shouldShowAssistantGeneratedArtifacts({
  isStreaming,
  runMarker,
}: AssistantGeneratedArtifactsVisibilityOptions): boolean {
  if (isStreaming) return false
  if (!runMarker) return true

  return runMarker.status === 'completed'
}

function isResponseDurationTimestamp(value: LooseOptional<number>): value is number {
  return isFiniteNumber(value) && value >= 0
}

export function shouldUseProcessedActivitySummaryBoundary({
  isStreaming,
  runMarker,
}: ProcessedActivitySummaryBoundarySignalOptions): boolean {
  if (isStreaming) return false
  if (runMarker?.status === 'awaiting-confirmation' || runMarker?.status === 'awaiting-input')
    return false

  return runMarker?.status === 'completed'
}

export function getAssistantResponseDurationMs(options: {
  questionMessage?: LooseOptional<Pick<ChatMessage, 'timestamp'>>
  runMarker?: LooseOptional<Pick<ChatMessageRunMarker, 'status' | 'timestamp'>>
  isStreaming?: boolean
}): Nullable<number> {
  if (options.isStreaming) return null

  const startedAt = options.questionMessage?.timestamp
  if (!isResponseDurationTimestamp(startedAt)) return null

  const runMarker = options.runMarker
  if (!runMarker) return null

  if (runMarker.status === 'awaiting-input' || runMarker.status === 'awaiting-confirmation')
    return null

  const finishedAt = runMarker.timestamp
  if (!isResponseDurationTimestamp(finishedAt)) return null

  return Math.max(0, finishedAt - startedAt)
}

function readWorkspaceEditTransactionId(block: ToolCallBlockType): Nullable<string> {
  const result = asRecord(block.result)
  const args = asRecord(block.args)
  return readFirstString(result?.transactionId, args?.transactionId)
}

function coalesceWorkspaceEditToolBlocks(blocks: ContentBlock[]): ContentBlock[] {
  const previewTransactionIds = new Set<string>()
  const latestApplyByTransactionId = new Map<string, ToolCallBlockType>()

  for (const block of blocks) {
    if (block.type !== 'tool-call') continue

    const transactionId = readWorkspaceEditTransactionId(block)
    if (!transactionId) continue

    if (block.toolName === WorkspacePrepareEditToolName) {
      previewTransactionIds.add(transactionId)
      continue
    }

    if (block.toolName === WorkspaceApplyEditToolName) {
      latestApplyByTransactionId.set(transactionId, block)
    }
  }

  if (previewTransactionIds.size === 0 || latestApplyByTransactionId.size === 0) return blocks

  const result: ContentBlock[] = []
  for (const block of blocks) {
    if (block.type !== 'tool-call') {
      result.push(block)
      continue
    }

    const transactionId = readWorkspaceEditTransactionId(block)
    if (!transactionId) {
      result.push(block)
      continue
    }

    if (block.toolName === WorkspacePrepareEditToolName) {
      const applyBlock = latestApplyByTransactionId.get(transactionId)
      if (applyBlock) {
        result.push({
          ...applyBlock,
          toolCallId: block.toolCallId,
          startedAt: block.startedAt ?? applyBlock.startedAt,
          finishedAt: applyBlock.finishedAt,
        })
        continue
      }
    }

    if (block.toolName === WorkspaceApplyEditToolName && previewTransactionIds.has(transactionId))
      continue

    result.push(block)
  }
  return result
}

function getTextBlockTone(block: TextBlock): NonNullable<TextBlock['tone']> {
  return block.tone ?? 'default'
}

function coalesceTextBlocksAcrossThinking(blocks: ContentBlock[]): ContentBlock[] {
  const result: ContentBlock[] = []

  for (let index = 0; index < blocks.length; index += 1) {
    const block = blocks[index]
    if (!block) continue

    if (block.type !== 'text') {
      result.push(block)
      continue
    }

    let textBlock: TextBlock = block
    const deferredThinkingBlocks: ContentBlock[] = []
    let cursor = index + 1

    for (; cursor < blocks.length; cursor += 1) {
      const nextBlock = blocks[cursor]
      if (!nextBlock) continue

      if (nextBlock.type === 'thinking') {
        deferredThinkingBlocks.push(nextBlock)
        continue
      }

      if (
        nextBlock.type === 'text' &&
        getTextBlockTone(nextBlock) === getTextBlockTone(textBlock)
      ) {
        textBlock = {
          ...textBlock,
          text: textBlock.text + nextBlock.text,
        }
        continue
      }

      break
    }

    result.push(textBlock, ...deferredThinkingBlocks)
    index = cursor - 1
  }

  return result
}

export function extractMessageText(message: ChatMessage): string {
  let result = ''

  for (const block of message.blocks) {
    if (block.type !== 'text') continue

    const text = block.text.trimEnd()
    if (text.isBlank) continue

    result = result ? `${result}\n\n${text}` : text
  }

  return result.trim()
}

export function formatAttachmentSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`

  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`

  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export function formatMessageTime(timestamp: number, locale: AppLocale): string {
  return new Intl.DateTimeFormat(locale, {
    hour: '2-digit',
    minute: '2-digit',
  }).format(timestamp)
}

export function formatMessageDateTime(timestamp: number, locale: AppLocale): string {
  return new Intl.DateTimeFormat(locale, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(timestamp)
}

export function buildImageAttachmentSrc(attachment: SerializedImageAttachment): string {
  return `data:${attachment.mediaType || 'image/png'};base64,${attachment.data}`
}

export function getVisibleMessageBlocks(
  message: ChatMessage,
  showToolDetails: boolean,
  options: VisibleMessageBlockOptions = {}
): ContentBlock[] {
  // 阻塞式动作卡（含 ask_user 提问卡）「等待作答期间」，把同一条消息里的 text 叙述隐藏、让卡片成为焦点。
  // 一旦卡片被作答/解除（不再出现在 activeUserActionCardIds 里），模型在同一条消息追加的最终答复必须照常渲染，
  // 否则 ask_user 作答后的结论会被吞掉。仅凭 block.card.blocking 无法区分「待答/已答」——它始终为 true。
  const activeUserActionCardIds = options.activeUserActionCardIds
  const hasPendingBlockingUserActionCard =
    !!activeUserActionCardIds &&
    message.blocks.some(
      (block) =>
        block.type === 'user-action-card' &&
        block.card.blocking &&
        activeUserActionCardIds.includes(block.card.id)
    )

  const visibleBlocks: ContentBlock[] = []
  message.blocks.forEach((block) => {
    if (block.type === 'workspace-auto-approval') return
    if (hasPendingBlockingUserActionCard && block.type === 'text') return
    if (block.type !== 'tool-call') {
      visibleBlocks.push(block)
      return
    }

    if (options.hidePlanToolBlocks && block.toolName === 'update_plan') return
    if (options.hideGoalToolBlocks && isGoalToolStateToolName(block.toolName)) return

    if (showToolDetails && !HiddenToolCallNames.has(block.toolName)) visibleBlocks.push(block)
  })

  return coalesceTextBlocksAcrossThinking(coalesceWorkspaceEditToolBlocks(visibleBlocks))
}

export function hasVisibleSegmentContent(segment: ToolRenderSegment): boolean {
  switch (segment.kind) {
    case 'tool-group':
      return !segment.blocks.isEmpty
    case 'merged-tool':
      return !segment.group.blocks.isEmpty
    case 'block':
      break
  }

  switch (segment.block.type) {
    case 'tool-call':
    case 'system-tool-install-suggestion':
    case 'capability-auto-approval':
    case 'html-artifact':
    case 'user-action-card':
    case 'memory-save-card':
    case 'scheduled-task-proposal':
      return true
    case 'workspace-auto-approval':
      return false
    case 'text':
      return !segment.block.text.isBlank
    default:
      return false
  }
}

function findLastVisibleToolRenderSegment(
  segments: ToolRenderSegment[]
): ToolRenderSegment | undefined {
  for (let index = segments.length - 1; index >= 0; index -= 1) {
    const segment = segments[index]
    if (segment && hasVisibleSegmentContent(segment)) return segment
  }

  return undefined
}

export function getStreamingTextSegmentKey(segments: ToolRenderSegment[]): string | undefined {
  const tailSegment = findLastVisibleToolRenderSegment(segments)

  return optionalWhenLazy(
    tailSegment?.kind === 'block' && tailSegment.block.type === 'text',
    () => tailSegment!.key
  )
}

function getToolBlocksFromRenderSegment(
  segment: ToolRenderSegment,
  isExcludedToolCall: ToolActivitySummaryExclusionPredicate = isToolActivitySummaryExcludedToolCall
): ToolCallBlockType[] {
  const collectVisibleToolBlocks = (blocks: readonly ToolCallBlockType[]): ToolCallBlockType[] => {
    const visibleBlocks: ToolCallBlockType[] = []

    for (const block of blocks) {
      if (!isExcludedToolCall(block)) visibleBlocks.push(block)
    }

    return visibleBlocks
  }

  switch (segment.kind) {
    case 'tool-group':
      return collectVisibleToolBlocks(segment.blocks)
    case 'merged-tool':
      return collectVisibleToolBlocks(segment.group.blocks)
    case 'block':
      return segment.block.type === 'tool-call' && !isExcludedToolCall(segment.block)
        ? [segment.block]
        : []
  }
}

export function buildMessageRenderSegments(
  segments: ToolRenderSegment[],
  options: MessageRenderSegmentOptions = {}
): MessageRenderSegment[] {
  const messageSegments: MessageRenderSegment[] = []
  let pendingSegments: ToolRenderSegment[] = []
  let pendingBlocks: ToolCallBlockType[] = []
  const isExcludedToolCall =
    options.isToolActivitySummaryExcludedToolCall ?? isToolActivitySummaryExcludedToolCall

  const flushPendingSegments = (): void => {
    if (pendingSegments.isEmpty) return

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

    if (!toolBlocks.isEmpty) {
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

export function messageSegmentHasSupersededPlanUpdate(
  segment: MessageRenderSegment,
  latestPlanUpdateToolCallId?: LooseOptional<string>
): boolean {
  if (!latestPlanUpdateToolCallId || segment.kind !== 'activity-group') return false

  return segment.blocks.some(
    (block) => block.toolName === 'update_plan' && block.toolCallId !== latestPlanUpdateToolCallId
  )
}

function messageSegmentHasStartedText(segment: MessageRenderSegment): boolean {
  return (
    segment.kind === 'segment' &&
    segment.segment.kind === 'block' &&
    segment.segment.block.type === 'text' &&
    !segment.segment.block.text.isBlank
  )
}

export function hasVisibleTextSegment(segments: MessageRenderSegment[]): boolean {
  return segments.some(messageSegmentHasStartedText)
}

function messageSegmentIsThinking(segment: MessageRenderSegment): boolean {
  return (
    segment.kind === 'segment' &&
    segment.segment.kind === 'block' &&
    segment.segment.block.type === 'thinking' &&
    !segment.segment.block.text.isBlank
  )
}

function messageRenderSegmentHasVisibleContent(segment: MessageRenderSegment): boolean {
  if (segment.kind === 'activity-group') return segment.segments.some(hasVisibleSegmentContent)

  return hasVisibleSegmentContent(segment.segment)
}

function messageRenderSegmentIsTrailingActivity(segment: MessageRenderSegment): boolean {
  return (
    (segment.kind === 'activity-group' && !segment.blocks.isEmpty) ||
    messageSegmentIsThinking(segment)
  )
}

export function getProcessedActivitySummaryBoundaryIndex(
  segments: MessageRenderSegment[],
  options: ProcessedActivitySummaryBoundaryOptions = {}
): number {
  let summaryTextIndex = -1

  for (let index = segments.length - 1; index >= 0; index -= 1) {
    const segment = segments[index]
    if (!segment || !messageRenderSegmentHasVisibleContent(segment)) {
      continue
    }

    if (messageSegmentHasStartedText(segment)) {
      summaryTextIndex = index
      break
    }

    if (options.allowTrailingActivity && messageRenderSegmentIsTrailingActivity(segment)) {
      continue
    }

    return -1
  }

  if (summaryTextIndex < 0) return -1

  return summaryTextIndex
}

export function getStreamingThinkingRevealGateSegmentLimit(
  segments: MessageRenderSegment[],
  options: StreamingThinkingRevealGateOptions
): number {
  if (!options.isStreaming) return segments.length

  for (let index = 0; index < segments.length; index += 1) {
    const segment = segments[index]
    if (!segment || !messageSegmentIsThinking(segment)) continue
    if (options.completedThinkingSegmentKeys.has(segment.key)) continue
    if (!hasLaterMessageSegment(segments, index, messageRenderSegmentHasVisibleContent))
      continue

    return index + 1
  }

  return segments.length
}

export function hasStartedTextAfterSegment(
  segments: MessageRenderSegment[],
  index: number
): boolean {
  return hasLaterMessageSegment(segments, index, messageSegmentHasStartedText)
}

function messageSegmentHasStartedToolActivity(segment: MessageRenderSegment): boolean {
  return segment.kind === 'activity-group' && !segment.blocks.isEmpty
}

export function hasStartedToolActivityAfterSegment(
  segments: MessageRenderSegment[],
  index: number
): boolean {
  return hasLaterMessageSegment(segments, index, messageSegmentHasStartedToolActivity)
}

export function hasStartedThinkingAfterSegment(
  segments: MessageRenderSegment[],
  index: number
): boolean {
  return hasLaterMessageSegment(segments, index, messageSegmentIsThinking)
}

function hasLaterMessageSegment(
  segments: MessageRenderSegment[],
  index: number,
  predicate: (segment: MessageRenderSegment) => boolean
): boolean {
  for (let cursor = index + 1; cursor < segments.length; cursor += 1) {
    const segment = segments[cursor]
    if (segment && predicate(segment)) return true
  }

  return false
}

export function shouldAutoCollapseThinkingSegment(
  segments: MessageRenderSegment[],
  index: number,
  _isStreaming: boolean
): boolean {
  const segment = segments[index]
  if (!segment || !messageSegmentIsThinking(segment)) return false

  return false
}

export function shouldCollapseActivityGroupSegment(
  segments: MessageRenderSegment[],
  index: number,
  _isStreaming: boolean,
  _latestPlanUpdateToolCallId?: LooseOptional<string>
): boolean {
  const segment = segments[index]
  if (!segment || segment.kind !== 'activity-group' || segment.blocks.isEmpty) return false

  return false
}

function formatGoalCompletionActivityLabel(
  summary: GoalCompletionActivitySummary,
  locale: AppLocale
): string {
  const details: string[] = []

  if (isFiniteNumber(summary.durationMs)) {
    details.push(
      translateMessage(locale, 'chat.goalCompletedDuration', {
        duration: formatToolDurationMs(summary.durationMs, locale),
      })
    )
  }

  if (isFiniteNumber(summary.totalTokens)) {
    details.push(
      translateMessage(locale, 'chat.goalCompletedTokens', {
        tokens: formatExactNumber(locale, Math.max(0, Math.round(summary.totalTokens))),
      })
    )
  }

  if (isFiniteNumber(summary.costUsd)) {
    details.push(
      translateMessage(locale, 'chat.goalCompletedCost', {
        cost: formatMessageCostEstimate(locale, Math.max(0, summary.costUsd)),
      })
    )
  }

  if (details.isEmpty) return translateMessage(locale, 'chat.goalCompleted')

  return translateMessage(locale, 'chat.goalCompletedWithDetails', {
    details: details.join(' · '),
  })
}

export function getProcessedActivityDisclosureLabel(
  blocks: Array<Pick<ToolCallBlockType, 'isRunning'>>,
  locale: AppLocale,
  options: ProcessedActivityDisclosureLabelOptions = {}
): string {
  if (options.goalCompletionSummary)
    return formatGoalCompletionActivityLabel(options.goalCompletionSummary, locale)

  const isRunning = options.isRunning || blocks.some((block) => block.isRunning)
  if (isRunning) return translateMessage(locale, 'chat.processedActivity')

  const responseDurationMs = options.responseDurationMs
  if (isPresent(responseDurationMs) && Math.max(0, Math.round(responseDurationMs)) > 0)
    return translateMessage(locale, 'chat.processedActivityWithDuration', {
      duration: formatToolDurationMs(responseDurationMs, locale),
    })

  return translateMessage(locale, 'chat.processedActivity')
}

export function areRunMarkersEqual(
  prev: LooseOptional<ChatMessageRunMarker>,
  next: LooseOptional<ChatMessageRunMarker>
): boolean {
  if (prev === next) return true

  if (!prev || !next) return prev === next

  return (
    prev.messageId === next.messageId &&
    prev.status === next.status &&
    prev.detail === next.detail &&
    prev.turnCount === next.turnCount &&
    prev.turnKind === next.turnKind &&
    prev.goalMode === next.goalMode &&
    prev.workspaceCheckpointDiff?.capturedAt === next.workspaceCheckpointDiff?.capturedAt &&
    prev.workspaceCheckpointDiff?.error === next.workspaceCheckpointDiff?.error &&
    prev.workspaceCheckpointDiff?.changes === next.workspaceCheckpointDiff?.changes &&
    prev.workspaceCheckpointDiff?.failedRoots === next.workspaceCheckpointDiff?.failedRoots &&
    prev.timestamp === next.timestamp
  )
}

export function areInlineNoticesEqual(
  prev: LooseOptional<ChatInlineNoticeMeta>,
  next: LooseOptional<ChatInlineNoticeMeta>
): boolean {
  if (prev === next) return true

  if (!prev || !next) return prev === next

  return prev.text === next.text && prev.tone === next.tone
}

export function buildPreviewItems(
  attachments: ChatAttachmentMeta[],
  imageAttachments: SerializedImageAttachment[]
): Array<{ id: string; src: string; alt: string; title: string; description: string }> {
  const imageAttachmentMap = new Map<string, SerializedImageAttachment>()
  for (const attachment of imageAttachments) {
    imageAttachmentMap.set(attachment.id, attachment)
  }
  const previewItems: Array<{
    id: string
    src: string
    alt: string
    title: string
    description: string
  }> = []

  for (const attachment of attachments) {
    if (attachment.kind !== 'image') continue

    const imageAttachment = imageAttachmentMap.get(attachment.id)
    if (!imageAttachment) continue

    previewItems.push({
      id: attachment.id,
      src: buildImageAttachmentSrc(imageAttachment),
      alt: attachment.name,
      title: attachment.name,
      description: formatAttachmentSize(attachment.size),
    })
  }

  return previewItems
}
