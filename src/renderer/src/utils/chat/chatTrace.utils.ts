import type { AppLocale } from '@velaros/ipc/protocol'

import { isPresent, truncate } from '@velaros-ai/core'
import { getToolActivitySummary } from '@velaros-ai/ui/conversation'

import { type ChatTraceEvent } from '@/hooks/chat/runtime/hooks/useChat/index'
import { translateMessage } from '@/i18n/core/i18n.shared'

export type ChatTraceTone = 'neutral' | 'running' | 'success' | 'warning' | 'error'

export function formatTraceTimestamp(value: number, locale: AppLocale): string {
  return new Intl.DateTimeFormat(locale, {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).format(value)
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
        ) ?? `${translateMessage(locale, 'trace.liveTool')} · ${latest.toolName}`
      )
    }
    case 'tool-finish':
      if (latest.error)
        return latest.toolName
          ? `${translateMessage(locale, 'trace.liveFailed')} · ${latest.toolName}`
          : translateMessage(locale, 'trace.liveFailed')
      return latest.toolName
        ? `${translateMessage(locale, 'trace.liveCompleted')} · ${latest.toolName}`
        : translateMessage(locale, 'trace.liveCompleted')
    case 'turn-context':
      return latest.turn
        ? `${translateMessage(locale, 'status.phaseBuildingPrompt')} · ${translateMessage(
            locale,
            'status.turn',
            {
              count: latest.turn,
            }
          )}`
        : translateMessage(locale, 'status.phaseBuildingPrompt')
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
