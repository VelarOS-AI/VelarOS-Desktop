import type { AppLocale, ChatMessage, ToolCallBlock } from '@shared/types'
import type { ChatTraceEvent } from '@/hooks/chat'
import { interpolate, readMessage } from '@/i18n/core/i18n.shared'
import { getToolActivityGroupSummary } from '@/utils/toolActivitySummary.utils'
import { getToolActivitySummary, getToolDisplayName } from '@/utils/toolCallSummary.utils'

export type ChatTraceTone = 'neutral' | 'running' | 'success' | 'warning' | 'error'
type PathDisplayFormatter = (path: string) => string

export interface ChatTraceMeta {
  title: string
  detail?: string
  tone: ChatTraceTone
}

export interface TraceTurnActivitySummary {
  turn: number | null
  timestamp: number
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

function formatTurnLabel(turn: number | null, locale: AppLocale): string {
  if (turn === null) {
    return locale === 'zh-CN' ? '本轮' : 'Current turn'
  }

  return locale === 'zh-CN' ? `第 ${turn} 轮` : `Turn ${turn}`
}

function findLatestTraceTurn(trace: ChatTraceEvent[]): number | null {
  for (const event of [...trace].reverse()) {
    if (typeof event.turn === 'number') {
      return event.turn
    }
  }

  return null
}

function getLatestRunTrace(trace: ChatTraceEvent[]): ChatTraceEvent[] {
  for (let index = trace.length - 1; index >= 0; index -= 1) {
    if (trace[index]?.kind === 'run-start') {
      return trace.slice(index)
    }
  }

  return trace
}

function buildToolBlocksForTurn(trace: ChatTraceEvent[], turn: number | null): ToolCallBlock[] {
  const records = new Map<string, { timestamp: number; block: ToolCallBlock }>()

  trace.forEach((event) => {
    if (event.kind !== 'tool-start' && event.kind !== 'tool-finish') {
      return
    }

    if ((event.turn ?? null) !== turn) {
      return
    }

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

function getTraceTurnStatus(
  trace: ChatTraceEvent[],
  turn: number | null,
  blocks: ToolCallBlock[],
  locale: AppLocale,
  pathFormatter?: PathDisplayFormatter
): { text: string; tone: ChatTraceTone } {
  const latest = [...trace]
    .reverse()
    .find((event) => (turn === null ? true : (event.turn ?? turn) === turn))
  const latestRunningTool = [...blocks].reverse().find((block) => block.isRunning)

  if (latest?.kind === 'error' || blocks.some((block) => block.error)) {
    return { text: locale === 'zh-CN' ? '遇到错误' : 'hit an error', tone: 'error' }
  }

  if (latest?.kind === 'awaiting-confirmation') {
    return {
      text: latest.summary ?? translate(locale, 'trace.awaitingConfirmationTitle'),
      tone: 'warning',
    }
  }

  if (latest?.kind === 'awaiting-input') {
    return {
      text: latest.summary ?? translate(locale, 'trace.awaitingInputTitle'),
      tone: 'warning',
    }
  }

  if (latest?.kind === 'reconnecting') {
    return { text: latest.summary ?? translate(locale, 'trace.liveReconnecting'), tone: 'warning' }
  }

  if (latest?.kind === 'context-compaction') {
    return { text: translate(locale, 'trace.liveCompacting'), tone: 'running' }
  }

  if (latest?.kind === 'run-start') {
    return {
      text: latest.summary
        ? locale === 'zh-CN'
          ? `收到新任务：${latest.summary.truncate(48)}`
          : `received task: ${latest.summary.truncate(48)}`
        : translate(locale, 'trace.runStartTitle'),
      tone: 'running',
    }
  }

  if (latestRunningTool) {
    return {
      text:
        getToolActivitySummary(latestRunningTool, locale, pathFormatter) ??
        translate(locale, 'trace.liveTool'),
      tone: 'running',
    }
  }

  if (latest?.kind === 'turn-start') {
    return {
      text:
        locale === 'zh-CN'
          ? '正在分析上下文并准备下一步'
          : 'analyzing context and preparing next step',
      tone: 'running',
    }
  }

  if (latest?.kind === 'turn-context') {
    return { text: locale === 'zh-CN' ? '已发送模型上下文' : 'sent model context', tone: 'neutral' }
  }

  if (latest?.kind === 'max-steps') {
    return {
      text: latest.summary ?? translate(locale, 'trace.maxStepsTitle'),
      tone: 'warning',
    }
  }

  if (latest?.kind === 'aborted') {
    return {
      text: latest.summary ?? translate(locale, 'trace.abortedTitle'),
      tone: 'warning',
    }
  }

  if (latest?.kind === 'done' || latest?.kind === 'turn-end') {
    return { text: locale === 'zh-CN' ? '本轮已完成' : 'turn completed', tone: 'success' }
  }

  return {
    text: latest?.summary ?? (locale === 'zh-CN' ? '正在处理' : 'processing'),
    tone: 'neutral',
  }
}

export function getLatestTraceTurnActivitySummary(
  trace: ChatTraceEvent[],
  locale: AppLocale,
  pathFormatter?: PathDisplayFormatter
): TraceTurnActivitySummary | undefined {
  if (!trace.length) {
    return undefined
  }

  const latestRunTrace = getLatestRunTrace(trace)
  const turn = findLatestTraceTurn(latestRunTrace)
  const latest = latestRunTrace.at(-1)
  const blocks = buildToolBlocksForTurn(latestRunTrace, turn)
  const activitySummary = getToolActivityGroupSummary(blocks, locale)
  const status = getTraceTurnStatus(latestRunTrace, turn, blocks, locale, pathFormatter)
  const label = formatTurnLabel(turn, locale)
  const title = `${label}${locale === 'zh-CN' ? '：' : ': '}${activitySummary || status.text}`
  const detail = activitySummary && status.text !== activitySummary ? status.text : undefined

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
