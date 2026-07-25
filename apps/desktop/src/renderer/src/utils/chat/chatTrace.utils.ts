import { getToolActivitySummary, getToolDisplayName } from '@velaros-ai/conversation-ui'
import { isPresent, isString, Log,stringifyPretty, truncate } from '@velaros-ai/core'
import type { AppLocale } from '@velaros-ai/core/types'

import { type ChatTraceEvent } from '@hooks/chat'
import { translateMessage } from '@/i18n'

const log = Log.tag('chat-trace-utils')

export type ChatTraceTone = 'neutral' | 'running' | 'success' | 'warning' | 'error'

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
