import { type AppLocale } from '@velaros-ai/agent/protocol'
import { isPresent, optionalWhen, optionalWhenLazy } from '@velaros-ai/core'
import { getToolDisplayName } from '@velaros-ai/ui/conversation'
import type { ReactNode } from 'react'

import { type ChatTraceEvent } from '@hooks/chat'
import { formatDebugValue } from '@utils/chat/chatTrace.utils'
import { translateMessage } from '@/i18n'

import {
  type DisclosureItem,
  renderBlocks,
  renderSection,
  type ToolTraceRecord,
} from '../panel/ChatDebug.shared'

import styles from '@/styles/components/debug/panel/ChatDebugPanel.module.css'

function buildToolContent(record: ToolTraceRecord, locale: AppLocale): ReactNode {
  const blocks: ReactNode[] = []

  if (record.args) {
    blocks.push(
      renderSection(
        translateMessage(locale, 'debug.toolArgs'),
        <pre className={styles.code}>{formatDebugValue(record.args)}</pre>
      )
    )
  }

  if (!record.error && isPresent(record.result)) {
    blocks.push(
      renderSection(
        translateMessage(locale, 'debug.toolResult'),
        <pre className={styles.code}>{formatDebugValue(record.result)}</pre>
      )
    )
  }

  if (record.error) {
    blocks.push(
      renderSection(
        translateMessage(locale, 'debug.toolError'),
        <pre className={styles.code}>{record.error}</pre>
      )
    )
  }

  return renderBlocks(blocks, locale)
}

function buildToolTraceRecords(trace: ChatTraceEvent[]): ToolTraceRecord[] {
  const records = new Map<string, ToolTraceRecord>()

  trace.forEach((event) => {
    if (event.kind !== 'tool-start' && event.kind !== 'tool-finish') return

    const id = event.toolCallId || event.id
    const current = records.get(id)

    if (!current) {
      records.set(id, {
        id,
        timestamp: event.timestamp,
        toolName: event.toolName || 'unknown',
        args: optionalWhen((event.kind === 'tool-start'), event.args),
        result: optionalWhen((event.kind === 'tool-finish'), event.result),
        error: optionalWhen((event.kind === 'tool-finish'), event.error),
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
      : optionalWhenLazy(record.isRunning, () => translateMessage(locale, 'debug.toolRunning')),
    content: buildToolContent(record, locale),
  }))
}
