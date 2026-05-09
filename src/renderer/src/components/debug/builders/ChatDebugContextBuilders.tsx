import type { ReactNode } from 'react'
import type { AppLocale } from '@shared/types'
import type { ChatTurnContextSnapshot } from '@/hooks/chat'
import { interpolate, readMessage } from '@/i18n/core/i18n.shared'
import { formatDebugValue } from '@/utils/chat/chatTrace.utils'
import styles from '@/styles/components/debug/panel/ChatDebugPanel.module.css'
import { renderBlocks, renderSection, type DisclosureItem } from '../panel/ChatDebug.shared'

function translate(
  locale: AppLocale,
  key: Parameters<typeof readMessage>[1],
  params?: Record<string, string | number>
): string {
  return interpolate(readMessage(locale, key), params)
}

function buildModelRequestPayload(snapshot: ChatTurnContextSnapshot): Record<string, unknown> {
  return {
    turn: snapshot.turn,
    stableCutoff: snapshot.stableCutoff,
    devEnvironmentContext: snapshot.devEnvironmentContext,
    promptSegments: snapshot.promptSegments,
    skippedPromptSegments: snapshot.skippedPromptSegments,
    messages: snapshot.messages,
    allowedTools: snapshot.allowedTools,
    enabledToolCategories: snapshot.enabledToolCategories,
  }
}

function extractChangedValue(current: unknown, previous: unknown): unknown | undefined {
  if (previous === undefined) {
    return current
  }

  if (JSON.stringify(current) === JSON.stringify(previous)) {
    return undefined
  }

  if (
    typeof current !== 'object' ||
    current === null ||
    typeof previous !== 'object' ||
    previous === null
  ) {
    return current
  }

  if (Array.isArray(current) || Array.isArray(previous)) {
    return current
  }

  const currentRecord = current as Record<string, unknown>
  const previousRecord = previous as Record<string, unknown>
  const diff: Record<string, unknown> = {}

  Object.keys(currentRecord).forEach((key) => {
    const changed = extractChangedValue(currentRecord[key], previousRecord[key])
    if (changed !== undefined) {
      diff[key] = changed
    }
  })

  return Object.keys(diff).length ? diff : current
}

function buildContextDescription(
  snapshot: ChatTurnContextSnapshot,
  previous: ChatTurnContextSnapshot | null,
  locale: AppLocale
): string {
  const requestDiff = extractChangedValue(
    buildModelRequestPayload(snapshot),
    previous ? buildModelRequestPayload(previous) : undefined
  )
  const responseDiff = extractChangedValue(snapshot.assistantResponse, previous?.assistantResponse)

  const changedLabels: string[] = []

  if (previous && previous.roleId !== snapshot.roleId) {
    changedLabels.push(
      translate(locale, 'debug.contextSwitchedToRole', {
        role: snapshot.roleLabel ?? snapshot.roleId ?? '',
      })
    )
  }

  if (!requestDiff && !responseDiff) {
    return changedLabels.length
      ? changedLabels.join(' · ')
      : translate(locale, 'debug.contextNoChanges')
  }

  if (requestDiff && responseDiff) {
    changedLabels.push(translate(locale, 'debug.contextRequestAndResponseChanged'))
    return changedLabels.join(' · ')
  }

  changedLabels.push(
    requestDiff
      ? translate(locale, 'debug.contextRequestChanged')
      : translate(locale, 'debug.contextResponseChanged')
  )
  return changedLabels.join(' · ')
}

function buildContextContent(
  snapshot: ChatTurnContextSnapshot,
  previous: ChatTurnContextSnapshot | null,
  locale: AppLocale
): ReactNode {
  const blocks: ReactNode[] = []
  const requestDiff = extractChangedValue(
    buildModelRequestPayload(snapshot),
    previous ? buildModelRequestPayload(previous) : undefined
  )
  const responseDiff = extractChangedValue(snapshot.assistantResponse, previous?.assistantResponse)

  blocks.push(
    renderSection(
      translate(locale, 'debug.devEnvironmentContext'),
      snapshot.devEnvironmentContext ? (
        <pre className={styles.code}>{snapshot.devEnvironmentContext}</pre>
      ) : (
        <p className={styles.empty}>{translate(locale, 'debug.contextNoInjectedDevContext')}</p>
      )
    )
  )

  blocks.push(
    renderSection(
      translate(locale, 'debug.contextModelRequest'),
      requestDiff !== undefined ? (
        <pre className={styles.code}>{formatDebugValue(requestDiff)}</pre>
      ) : (
        <p className={styles.empty}>{translate(locale, 'debug.contextNoChangeThisTurn')}</p>
      )
    )
  )

  blocks.push(
    renderSection(
      translate(locale, 'debug.contextModelResponse'),
      responseDiff !== undefined ? (
        <pre className={styles.code}>{formatDebugValue(responseDiff)}</pre>
      ) : (
        <p className={styles.empty}>{translate(locale, 'debug.contextNoChangeThisTurn')}</p>
      )
    )
  )

  return renderBlocks(blocks, locale)
}

export function buildContextItems(
  turnContexts: ChatTurnContextSnapshot[],
  locale: AppLocale
): DisclosureItem[] {
  const sorted = [...turnContexts].sort((left, right) => left.timestamp - right.timestamp)

  return sorted.map((snapshot, index) => {
    const previous = index > 0 ? sorted[index - 1] : null

    return {
      id: snapshot.id,
      timestamp: snapshot.timestamp,
      tone: snapshot.assistantResponse ? 'success' : 'neutral',
      title: snapshot.roleLabel
        ? translate(locale, 'debug.contextTurnTitleWithRole', {
            turn: snapshot.turn,
            role: snapshot.roleLabel,
          })
        : translate(locale, 'debug.contextTurnTitle', { turn: snapshot.turn }),
      description: buildContextDescription(snapshot, previous, locale),
      content: buildContextContent(snapshot, previous, locale),
    }
  })
}
