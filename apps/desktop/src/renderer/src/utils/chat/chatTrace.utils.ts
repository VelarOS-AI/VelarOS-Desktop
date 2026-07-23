import { isEmpty, isNumber, isPresent, isString, Log, optionalWhen,stringifyPretty, toNullable, truncate } from '@velaros/core'
import type { AppLocale, ChatMessage, ToolCallBlock } from '@velaros/core/types'

import { type ChatTraceEvent } from '@hooks/chat'
import { getToolActivityGroupSummary } from '@utils/tool/toolActivitySummary.utils'
import { getToolActivitySummary, getToolDisplayName } from '@utils/tool/toolCallSummary.utils'
import { translateMessage } from '@/i18n'

const log = Log.tag('chat-trace-utils')

export type ChatTraceTone = 'neutral' | 'running' | 'success' | 'warning' | 'error'
type PathDisplayFormatter = (path: string) => string

export interface ChatTraceMeta {
  title: string
  detail?: string
  tone: ChatTraceTone
}

export interface TraceTurnActivitySummary {
  turn: Nullable<number>
  timestamp: number
  title: string
  detail?: string
  tone: ChatTraceTone
}

export function formatTraceTimestamp(value: number, locale: AppLocale): string {
  return new Intl.DateTimeFormat(locale, {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).format(value)
}

export function getTraceEventMeta(event: ChatTraceEvent, locale: AppLocale): ChatTraceMeta {
  const unknownLabel = translateMessage(locale, 'common.unknown')

  switch (event.kind) {
    case 'run-start':
      return {
        title: translateMessage(locale, 'trace.runStartTitle'),
        detail: event.summary,
        tone: 'neutral',
      }
    case 'turn-context':
      return {
        title: translateMessage(locale, 'trace.turnContextTitle', { turn: event.turn ?? '?' }),
        detail: event.summary ?? translateMessage(locale, 'trace.turnContextDetail'),
        tone: 'neutral',
      }
    case 'context-compaction':
      return {
        title: translateMessage(locale, 'trace.contextCompactionTitle'),
        detail: event.summary ?? translateMessage(locale, 'trace.contextCompactionDetail'),
        tone: 'running',
      }
    case 'turn-start':
      return {
        title: translateMessage(locale, 'trace.turnStartTitle', { turn: event.turn ?? '?' }),
        detail: translateMessage(locale, 'trace.turnStartDetail'),
        tone: 'running',
      }
    case 'turn-end':
      return {
        title: translateMessage(locale, 'trace.turnEndTitle', { turn: event.turn ?? '?' }),
        detail: translateMessage(locale, 'trace.turnEndDetail'),
        tone: 'neutral',
      }
    case 'reconnecting':
      return {
        title: translateMessage(locale, 'trace.reconnectingTitle'),
        detail: event.summary,
        tone: 'warning',
      }
    case 'tool-start':
      return {
        title: translateMessage(locale, 'trace.toolStartTitle', {
          name: event.toolName ? getToolDisplayName(event.toolName, locale) : unknownLabel,
        }),
        detail: translateMessage(locale, 'trace.toolStartDetail'),
        tone: 'running',
      }
    case 'tool-finish':
      return {
        title: translateMessage(
          locale,
          event.error ? 'trace.toolFailTitle' : 'trace.toolFinishTitle',
          {
            name: event.toolName ? getToolDisplayName(event.toolName, locale) : unknownLabel,
          }
        ),
        detail: event.error ?? translateMessage(locale, 'trace.toolFinishDetail'),
        tone: event.error ? 'error' : 'success',
      }
    case 'done':
      return {
        title: translateMessage(locale, 'trace.doneTitle'),
        detail: event.summary,
        tone: 'success',
      }
    case 'aborted':
      return {
        title: translateMessage(locale, 'trace.abortedTitle'),
        detail: event.summary,
        tone: 'warning',
      }
    case 'error':
      return {
        title: translateMessage(locale, 'trace.errorTitle'),
        detail: event.error ?? event.summary,
        tone: 'error',
      }
    case 'awaiting-input':
      return {
        title: translateMessage(locale, 'trace.awaitingInputTitle'),
        detail: event.summary,
        tone: 'warning',
      }
    case 'awaiting-confirmation':
      return {
        title: translateMessage(locale, 'trace.awaitingConfirmationTitle'),
        detail: event.summary,
        tone: 'warning',
      }
  }
}

export function getLatestAssistantOutput(messages: ChatMessage[]): Nullable<string> {
  let latestMessage: Nullable<ChatMessage> = null

  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message?.role !== 'assistant') continue

    latestMessage = message
    break
  }

  if (!latestMessage) return null

  let text = ''
  for (const block of latestMessage.blocks) {
    if (block.type === 'text') {
      text += block.text
    }
  }

  text = text.trim()

  return text || null
}

export function formatDebugValue(value: any): string {
  if (!isPresent(value)) return ''

  if (isString(value)) return value

  try {
    return stringifyPretty(value)
  } catch (error) {
    log.debug('序列化 trace 调试值失败，使用字符串兜底', {
      error: String(error),
    })
    return String(value)
  }
}

function formatTurnLabel(turn: Nullable<number>, locale: AppLocale): string {
  if (!isPresent(turn)) return translateMessage(locale, 'trace.currentTurn')

  return translateMessage(locale, 'trace.turnLabel', { turn })
}

function findLatestTraceTurn(trace: ChatTraceEvent[]): Nullable<number> {
  for (let index = trace.length - 1; index >= 0; index -= 1) {
    const event = trace[index]
    if (isNumber(event.turn)) return event.turn
  }

  return null
}

function getLatestRunTrace(trace: ChatTraceEvent[]): ChatTraceEvent[] {
  for (let index = trace.length - 1; index >= 0; index -= 1) {
    if (trace[index]?.kind === 'run-start') return trace.slice(index)
  }

  return trace
}

function buildToolBlocksForTurn(trace: ChatTraceEvent[], turn: Nullable<number>): ToolCallBlock[] {
  const records = new Map<string, { timestamp: number; block: ToolCallBlock }>()

  trace.forEach((event) => {
    if (event.kind !== 'tool-start' && event.kind !== 'tool-finish') return

    if (((toNullable(event.turn))) !== turn) return

    const id = event.toolCallId ?? event.id
    const current = records.get(id)
    const nextBlock: ToolCallBlock = {
      type: 'tool-call',
      toolCallId: id,
      toolName: event.toolName ?? current?.block.toolName ?? 'unknown',
      args: event.kind === 'tool-start' ? (event.args ?? {}) : (current?.block.args ?? {}),
      result: event.kind === 'tool-finish' ? event.result : current?.block.result,
      error: event.kind === 'tool-finish' ? event.error : current?.block.error,
      isRunning: event.kind === 'tool-start',
    }

    records.set(id, {
      timestamp: Math.min(current?.timestamp ?? event.timestamp, event.timestamp),
      block: nextBlock,
    })
  })

  return [...records.values()]
    .sort((left, right) => left.timestamp - right.timestamp)
    .map((record) => record.block)
}

/**
 * 恢复成功后的快照里可能仍保留重连轨迹，但运行时已经清除了重试计数。
 * 当计数缺失时跳过这些旧轨迹，让实时摘要回到当前状态。
 *
 * 传入 undefined 时保留旧行为；只有调用方显式传 null 才跳过。
 */
function isStaleReconnectTrace(
  attempt: LooseOptional<number>,
  eventKind: ChatTraceEvent['kind']
): boolean {
  return eventKind === 'reconnecting' && !isPresent(attempt)
}

function findLatestTurnTraceEvent(
  trace: ChatTraceEvent[],
  turn: Nullable<number>,
  connectionRetryAttempt: LooseOptional<number>
): ChatTraceEvent | undefined {
  for (let index = trace.length - 1; index >= 0; index -= 1) {
    const event = trace[index]
    if (isPresent(turn) && (event.turn ?? turn) !== turn) {
      continue
    }
    if (isStaleReconnectTrace(connectionRetryAttempt, event.kind)) {
      continue
    }
    return event
  }
  return undefined
}

function findLatestRunningToolBlock(blocks: ToolCallBlock[]): ToolCallBlock | undefined {
  for (let index = blocks.length - 1; index >= 0; index -= 1) {
    const block = blocks[index]
    if (block?.isRunning) return block
  }

  return undefined
}

function liveTraceKindsPredicate(
  event: ChatTraceEvent,
  connectionRetryAttempt: LooseOptional<number>
): boolean {
  if (isStaleReconnectTrace(connectionRetryAttempt, event.kind)) return false
  return (
    event.kind === 'tool-start' ||
    event.kind === 'tool-finish' ||
    event.kind === 'context-compaction' ||
    event.kind === 'turn-context' ||
    event.kind === 'turn-start' ||
    event.kind === 'awaiting-confirmation' ||
    event.kind === 'awaiting-input' ||
    event.kind === 'reconnecting' ||
    event.kind === 'error'
  )
}

function getTraceTurnStatus(
  trace: ChatTraceEvent[],
  turn: Nullable<number>,
  blocks: ToolCallBlock[],
  locale: AppLocale,
  pathFormatter?: PathDisplayFormatter,
  connectionRetryAttempt?: LooseOptional<number>
): { text: string; tone: ChatTraceTone } {
  const latest = findLatestTurnTraceEvent(trace, turn, connectionRetryAttempt)
  const latestRunningTool = findLatestRunningToolBlock(blocks)

  if (latest?.kind === 'error' || blocks.some((block) => block.error)) return { text: translateMessage(locale, 'trace.hitError'), tone: 'error' }

  switch (latest?.kind) {
    case 'awaiting-confirmation':
      return {
        text: latest.summary ?? translateMessage(locale, 'trace.awaitingConfirmationTitle'),
        tone: 'warning',
      }
    case 'awaiting-input':
      return {
        text: latest.summary ?? translateMessage(locale, 'trace.awaitingInputTitle'),
        tone: 'warning',
      }
    case 'reconnecting':
      return {
        text: latest.summary ?? translateMessage(locale, 'trace.liveReconnecting'),
        tone: 'warning',
      }
    case 'context-compaction':
      return { text: translateMessage(locale, 'trace.liveCompacting'), tone: 'running' }
    case 'run-start':
      return {
        text: latest.summary
          ? translateMessage(locale, 'trace.receivedTask', { summary: truncate(latest.summary, 48) })
          : translateMessage(locale, 'trace.runStartTitle'),
        tone: 'running',
      }
  }

  if (latestRunningTool) return {
      text:
        getToolActivitySummary(latestRunningTool, locale, pathFormatter) ??
        translateMessage(locale, 'trace.liveTool'),
      tone: 'running',
    }

  switch (latest?.kind) {
    case 'turn-start':
      return {
        text: translateMessage(locale, 'trace.analyzingContext'),
        tone: 'running',
      }
    case 'turn-context':
      return { text: translateMessage(locale, 'trace.sentModelContext'), tone: 'neutral' }
    case 'aborted':
      return {
        text: latest.summary ?? translateMessage(locale, 'trace.abortedTitle'),
        tone: 'warning',
      }
  }

  if (latest?.kind === 'done' || latest?.kind === 'turn-end') return { text: translateMessage(locale, 'trace.turnCompleted'), tone: 'success' }

  return {
    text: latest?.summary ?? translateMessage(locale, 'trace.processing'),
    tone: 'neutral',
  }
}

export function getLatestTraceTurnActivitySummary(
  trace: ChatTraceEvent[],
  locale: AppLocale,
  pathFormatter?: PathDisplayFormatter,
  connectionRetryAttempt?: LooseOptional<number>
): TraceTurnActivitySummary | undefined {
  if (isEmpty(trace)) return undefined

  const latestRunTrace = getLatestRunTrace(trace)
  const turn = findLatestTraceTurn(latestRunTrace)
  const latest = latestRunTrace.at(-1)
  const blocks = buildToolBlocksForTurn(latestRunTrace, turn)
  const activitySummary = getToolActivityGroupSummary(blocks, locale)
  const status = getTraceTurnStatus(
    latestRunTrace,
    turn,
    blocks,
    locale,
    pathFormatter,
    connectionRetryAttempt
  )
  const label = formatTurnLabel(turn, locale)
  const title = `${label}${translateMessage(locale, 'trace.activityTitleSeparator')}${activitySummary || status.text}`
  const detail = optionalWhen((activitySummary && status.text !== activitySummary), status.text)

  return {
    turn,
    timestamp: latest?.timestamp ?? Date.now(),
    title,
    detail,
    tone: status.tone,
  }
}

export function getLiveTraceSummary(
  trace: ChatTraceEvent[],
  locale: AppLocale,
  pathFormatter?: (path: string) => string,
  connectionRetryAttempt?: LooseOptional<number>
): string | undefined {
  let latest: ChatTraceEvent | undefined
  for (let index = trace.length - 1; index >= 0; index -= 1) {
    const event = trace[index]
    if (!liveTraceKindsPredicate(event, connectionRetryAttempt)) {
      continue
    }

    latest = event
    break
  }

  if (!latest) return undefined

  switch (latest.kind) {
    case 'tool-start': {
      if (!latest.toolName) return translateMessage(locale, 'trace.liveTool')

      return (
        getToolActivitySummary(
          {
            toolName: latest.toolName,
            args: latest.args ?? {},
            isRunning: true,
          },
          locale,
          pathFormatter
        ) ??
        `${translateMessage(locale, 'trace.liveTool')} · ${getToolDisplayName(latest.toolName, locale)}`
      )
    }
    case 'tool-finish':
      if (latest.error) return latest.toolName
          ? `${translateMessage(locale, 'trace.liveFailed')} · ${getToolDisplayName(
              latest.toolName,
              locale
            )}`
          : translateMessage(locale, 'trace.liveFailed')
      return latest.toolName
        ? `${translateMessage(locale, 'trace.liveCompleted')} · ${getToolDisplayName(
            latest.toolName,
            locale
          )}`
        : translateMessage(locale, 'trace.liveCompleted')
    case 'context-compaction':
      return translateMessage(locale, 'trace.liveCompacting')
    case 'turn-context':
      return latest.turn
        ? `${translateMessage(locale, 'status.phasePreparing')} · ${translateMessage(
            locale,
            'status.turn',
            {
              count: latest.turn,
            }
          )}`
        : translateMessage(locale, 'status.phasePreparing')
    case 'turn-start':
      return latest.turn
        ? `${translateMessage(locale, 'trace.liveProcessing')} · ${translateMessage(
            locale,
            'status.turn',
            {
              count: latest.turn,
            }
          )}`
        : translateMessage(locale, 'trace.liveProcessing')
    case 'awaiting-confirmation':
      return isPresent(latest.summary)
        ? truncate(latest.summary, 48)
        : translateMessage(locale, 'trace.awaitingConfirmationTitle')
    case 'awaiting-input':
      return isPresent(latest.summary)
        ? truncate(latest.summary, 48)
        : translateMessage(locale, 'trace.awaitingInputTitle')
    case 'reconnecting':
      return isPresent(latest.summary)
        ? truncate(latest.summary, 48)
        : translateMessage(locale, 'trace.liveReconnecting')
    case 'error':
      return isPresent(latest.error)
        ? truncate(latest.error, 48)
        : isPresent(latest.summary)
          ? truncate(latest.summary, 48)
          : translateMessage(locale, 'trace.liveError')
  }

  return undefined
}
