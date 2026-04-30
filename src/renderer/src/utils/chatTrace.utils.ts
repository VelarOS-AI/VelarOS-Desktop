import type { AppLocale, ChatMessage } from '@shared/types'
import type { ChatTraceEvent } from '@/hooks/chat'
import { interpolate, readMessage } from '@/i18n/core/i18n.shared'
import { getToolActivitySummary, getToolDisplayName } from '@/utils/toolCallSummary.utils'

export type ChatTraceTone = 'neutral' | 'running' | 'success' | 'warning' | 'error'

export interface ChatTraceMeta {
  title: string
  detail?: string
  tone: ChatTraceTone
}

function translate(
  locale: AppLocale,
  key: Parameters<typeof readMessage>[1],
  params?: Record<string, string | number>
): string {
  return interpolate(readMessage(locale, key), params)
}

export function formatTraceTimestamp(value: number, locale: AppLocale): string {
  return new Intl.DateTimeFormat(locale, {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).format(value)
}

export function getTraceEventMeta(event: ChatTraceEvent, locale: AppLocale): ChatTraceMeta {
  const unknown = translate(locale, 'common.unknown')

  switch (event.kind) {
    case 'run-start':
      return {
        title: translate(locale, 'trace.runStartTitle'),
        detail: event.summary,
        tone: 'neutral',
      }
    case 'turn-context':
      return {
        title: translate(locale, 'trace.turnContextTitle', { turn: event.turn ?? '?' }),
        detail: event.summary ?? translate(locale, 'trace.turnContextDetail'),
        tone: 'neutral',
      }
    case 'context-compaction':
      return {
        title: translate(locale, 'trace.contextCompactionTitle'),
        detail: event.summary ?? translate(locale, 'trace.contextCompactionDetail'),
        tone: 'running',
      }
    case 'turn-start':
      return {
        title: translate(locale, 'trace.turnStartTitle', { turn: event.turn ?? '?' }),
        detail: translate(locale, 'trace.turnStartDetail'),
        tone: 'running',
      }
    case 'turn-end':
      return {
        title: translate(locale, 'trace.turnEndTitle', { turn: event.turn ?? '?' }),
        detail: translate(locale, 'trace.turnEndDetail'),
        tone: 'neutral',
      }
    case 'reconnecting':
      return {
        title: translate(locale, 'trace.reconnectingTitle'),
        detail: event.summary,
        tone: 'warning',
      }
    case 'tool-start':
      return {
        title: translate(locale, 'trace.toolStartTitle', {
          name: event.toolName ? getToolDisplayName(event.toolName, locale) : unknown,
        }),
        detail: translate(locale, 'trace.toolStartDetail'),
        tone: 'running',
      }
    case 'tool-finish':
      return {
        title: translate(locale, event.error ? 'trace.toolFailTitle' : 'trace.toolFinishTitle', {
          name: event.toolName ? getToolDisplayName(event.toolName, locale) : unknown,
        }),
        detail: event.error ?? translate(locale, 'trace.toolFinishDetail'),
        tone: event.error ? 'error' : 'success',
      }
    case 'done':
      return {
        title: translate(locale, 'trace.doneTitle'),
        detail: event.summary,
        tone: 'success',
      }
    case 'aborted':
      return {
        title: translate(locale, 'trace.abortedTitle'),
        detail: event.summary,
        tone: 'warning',
      }
    case 'max-steps':
      return {
        title: translate(locale, 'trace.maxStepsTitle'),
        detail: event.summary,
        tone: 'warning',
      }
    case 'error':
      return {
        title: translate(locale, 'trace.errorTitle'),
        detail: event.error ?? event.summary,
        tone: 'error',
      }
    case 'awaiting-input':
      return {
        title: translate(locale, 'trace.awaitingInputTitle'),
        detail: event.summary,
        tone: 'warning',
      }
    case 'awaiting-confirmation':
      return {
        title: translate(locale, 'trace.awaitingConfirmationTitle'),
        detail: event.summary,
        tone: 'warning',
      }
  }
}

export function getLatestAssistantOutput(messages: ChatMessage[]): string | null {
  const assistantMessages = messages.filter((message) => message.role === 'assistant')
  const latestMessage = assistantMessages.last

  if (!latestMessage) {
    return null
  }

  const text = latestMessage.blocks
    .filter((block) => block.type === 'text')
    .map((block) => block.text)
    .join('')
    .trim()

  return text || null
}

export function formatDebugValue(value: unknown): string {
  if (value === undefined) {
    return ''
  }

  if (typeof value === 'string') {
    return value
  }

  try {
    return JSON.stringify(value, null, 2)
  } catch {
    return String(value)
  }
}

export function getLiveTraceSummary(
  trace: ChatTraceEvent[],
  locale: AppLocale,
  pathFormatter?: (path: string) => string
): string | undefined {
  const latest = [...trace]
    .reverse()
    .find(
      (event) =>
        event.kind === 'tool-start' ||
        event.kind === 'tool-finish' ||
        event.kind === 'context-compaction' ||
        event.kind === 'turn-context' ||
        event.kind === 'turn-start' ||
        event.kind === 'awaiting-confirmation' ||
        event.kind === 'awaiting-input' ||
        event.kind === 'reconnecting' ||
        event.kind === 'error' ||
        event.kind === 'max-steps'
    )

  if (!latest) {
    return undefined
  }

  switch (latest.kind) {
    case 'tool-start': {
      if (!latest.toolName) {
        return translate(locale, 'trace.liveTool')
      }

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
        `${translate(locale, 'trace.liveTool')} · ${getToolDisplayName(latest.toolName, locale)}`
      )
    }
    case 'tool-finish':
      if (latest.error) {
        return latest.toolName
          ? `${translate(locale, 'trace.liveFailed')} · ${getToolDisplayName(
              latest.toolName,
              locale
            )}`
          : translate(locale, 'trace.liveFailed')
      }
      return latest.toolName
        ? `${translate(locale, 'trace.liveCompleted')} · ${getToolDisplayName(
            latest.toolName,
            locale
          )}`
        : translate(locale, 'trace.liveCompleted')
    case 'context-compaction':
      return translate(locale, 'trace.liveCompacting')
    case 'turn-context':
      return latest.turn
        ? `${translate(locale, 'trace.liveContext')} · ${translate(locale, 'status.turn', {
            count: latest.turn,
          })}`
        : translate(locale, 'trace.liveContext')
    case 'turn-start':
      return latest.turn
        ? `${translate(locale, 'trace.liveProcessing')} · ${translate(locale, 'status.turn', {
            count: latest.turn,
          })}`
        : translate(locale, 'trace.liveProcessing')
    case 'awaiting-confirmation':
      return latest.summary?.truncate(48) ?? translate(locale, 'trace.awaitingConfirmationTitle')
    case 'awaiting-input':
      return latest.summary?.truncate(48) ?? translate(locale, 'trace.awaitingInputTitle')
    case 'reconnecting':
      return latest.summary?.truncate(48) ?? translate(locale, 'trace.liveReconnecting')
    case 'error':
      return (
        latest.error?.truncate(48) ??
        latest.summary?.truncate(48) ??
        translate(locale, 'trace.liveError')
      )
    case 'max-steps':
      return latest.summary?.truncate(48) ?? translate(locale, 'trace.maxStepsTitle')
  }

  return undefined
}
