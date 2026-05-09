import type { ReactNode } from 'react'
import type { AppLocale } from '@shared/types'
import type { ChatTraceEvent } from '@/hooks/chat'
import { interpolate, readMessage } from '@/i18n/core/i18n.shared'
import { formatDebugValue } from '@/utils/chat/chatTrace.utils'
import { getToolDisplayName } from '@/utils/tool/toolCallSummary.utils'
import styles from '@/styles/components/debug/panel/ChatDebugPanel.module.css'
import {
  renderBlocks,
  renderSection,
  type DisclosureItem,
  type ToolTraceRecord,
} from '../panel/ChatDebug.shared'

function translate(
  locale: AppLocale,
  key: Parameters<typeof readMessage>[1],
  params?: Record<string, string | number>
): string {
  return interpolate(readMessage(locale, key), params)
}

function buildToolContent(record: ToolTraceRecord, locale: AppLocale): ReactNode {
  const blocks: ReactNode[] = []

  if (record.args) {
    blocks.push(
      renderSection(
        translate(locale, 'debug.toolArgs'),
        <pre className={styles.code}>{formatDebugValue(record.args)}</pre>
      )
    )
  }

  if (!record.error && record.result !== undefined) {
    blocks.push(
      renderSection(
        translate(locale, 'debug.toolResult'),
        <pre className={styles.code}>{formatDebugValue(record.result)}</pre>
      )
    )
  }

  if (record.error) {
    blocks.push(
      renderSection(
        translate(locale, 'debug.toolError'),
        <pre className={styles.code}>{record.error}</pre>
      )
    )
  }

  return renderBlocks(blocks, locale)
}

function buildToolTraceRecords(trace: ChatTraceEvent[]): ToolTraceRecord[] {
  const records = new Map<string, ToolTraceRecord>()

  trace.forEach((event) => {
    if (event.kind !== 'tool-start' && event.kind !== 'tool-finish') {
      return
    }

    const id = event.toolCallId || event.id
    const current = records.get(id)

    if (!current) {
      records.set(id, {
        id,
        timestamp: event.timestamp,
        toolName: event.toolName || 'unknown',
        args: event.kind === 'tool-start' ? event.args : undefined,
        result: event.kind === 'tool-finish' ? event.result : undefined,
        error: event.kind === 'tool-finish' ? event.error : undefined,
        isRunning: event.kind === 'tool-start',
      })
      return
    }

    records.set(id, {
      ...current,
      timestamp: Math.min(current.timestamp, event.timestamp),
      toolName: event.toolName || current.toolName,
      args: event.kind === 'tool-start' ? event.args : current.args,
      result: event.kind === 'tool-finish' ? event.result : current.result,
      error: event.kind === 'tool-finish' ? event.error : current.error,
      isRunning: event.kind === 'tool-start',
    })
  })

  return [...records.values()].sort((left, right) => left.timestamp - right.timestamp)
}

export function buildToolItems(trace: ChatTraceEvent[], locale: AppLocale): DisclosureItem[] {
  return buildToolTraceRecords(trace).map((record) => ({
    id: record.id,
    timestamp: record.timestamp,
    tone: record.error ? 'error' : record.isRunning ? 'running' : 'success',
    title: getToolDisplayName(record.toolName, locale),
    description: record.error
      ? record.error
      : record.isRunning
        ? translate(locale, 'debug.toolRunning')
        : undefined,
    content: buildToolContent(record, locale),
  }))
}
