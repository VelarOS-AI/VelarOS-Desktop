import type { ReactNode } from 'react'

import { isArray, isEmpty, isObject, isPresent, optionalWhenLazy } from '@velaros/core'
import { type AppLocale } from '@velaros/core/types'
import { Paragraph } from '@velaros/ui/primitives/display/Paragraph'

import { type ChatTurnContextSnapshot } from '@hooks/chat'
import { formatDebugValue } from '@utils/chat/chatTrace.utils'
import { translateMessage } from '@/i18n'

import { type DisclosureItem, renderBlocks, renderSection } from '../panel/ChatDebug.shared'

import styles from '@/styles/components/debug/panel/ChatDebugPanel.module.css'

function buildModelRequestPayload(snapshot: ChatTurnContextSnapshot): Record<string, any> {
  return {
    turn: snapshot.turn,
    stableCutoff: snapshot.stableCutoff,
    devEnvironmentContext: snapshot.devEnvironmentContext,
    promptSegments: snapshot.promptSegments,
    skippedPromptSegments: snapshot.skippedPromptSegments,
    messages: snapshot.messages,
    allowedTools: snapshot.allowedTools,
    enabledToolCategories: snapshot.enabledToolCategories,
    toolSchemaTelemetry: snapshot.toolSchemaTelemetry,
    runProfileTelemetry: snapshot.runProfileTelemetry,
    toolAllocatorTelemetry: snapshot.toolAllocatorTelemetry,
    turnPlanningTelemetry: snapshot.turnPlanningTelemetry,
  }
}

function extractChangedValue(current: unknown, previous: unknown): unknown | undefined {
  if (!isPresent(previous)) return current

  if (JSON.stringify(current) === JSON.stringify(previous)) return undefined

  if (
    !isPresent(current) ||
    !isObject(current) ||
    !isPresent(previous) ||
    !isObject(previous)
  ) return current

  if (isArray(current) || isArray(previous)) return current

  const currentRecord = current as Record<string, unknown>
  const previousRecord = previous as Record<string, unknown>
  const diff: Record<string, unknown> = {}

  Object.keys(currentRecord).forEach((key) => {
    const changed = extractChangedValue(currentRecord[key], previousRecord[key])
    if (isPresent(changed)) {
      diff[key] = changed
    }
  })

  return !isEmpty(Object.keys(diff)) ? diff : current
}

function buildContextDescription(
  snapshot: ChatTurnContextSnapshot,
  previous: Nullable<ChatTurnContextSnapshot>,
  locale: AppLocale
): string {
  const requestDiff = extractChangedValue(
    buildModelRequestPayload(snapshot),
    optionalWhenLazy(previous, () => buildModelRequestPayload(previous!))
  )
  const responseDiff = extractChangedValue(snapshot.assistantResponse, previous?.assistantResponse)

  const changedLabels: string[] = []

  if (previous && previous.roleId !== snapshot.roleId) {
    changedLabels.push(
      translateMessage(locale, 'debug.contextSwitchedToRole', {
        role: snapshot.roleLabel ?? snapshot.roleId ?? '',
      })
    )
  }

  if (!requestDiff && !responseDiff) return !isEmpty(changedLabels)
      ? changedLabels.join(' · ')
      : translateMessage(locale, 'debug.contextNoChanges')

  if (requestDiff && responseDiff) {
    changedLabels.push(translateMessage(locale, 'debug.contextRequestAndResponseChanged'))
    return changedLabels.join(' · ')
  }

  changedLabels.push(
    requestDiff
      ? translateMessage(locale, 'debug.contextRequestChanged')
      : translateMessage(locale, 'debug.contextResponseChanged')
  )
  return changedLabels.join(' · ')
}

function buildContextContent(
  snapshot: ChatTurnContextSnapshot,
  previous: Nullable<ChatTurnContextSnapshot>,
  locale: AppLocale
): ReactNode {
  const blocks: ReactNode[] = []
  const requestDiff = extractChangedValue(
    buildModelRequestPayload(snapshot),
    optionalWhenLazy(previous, () => buildModelRequestPayload(previous!))
  )
  const responseDiff = extractChangedValue(snapshot.assistantResponse, previous?.assistantResponse)

  blocks.push(
    renderSection(
      translateMessage(locale, 'debug.devEnvironmentContext'),
      snapshot.devEnvironmentContext ? (
        <pre className={styles.code}>{snapshot.devEnvironmentContext}</pre>
      ) : (
        <Paragraph spacing="none" className={styles.empty}>
          {translateMessage(locale, 'debug.contextNoInjectedDevContext')}
        </Paragraph>
      )
    )
  )

  blocks.push(
    renderSection(
      translateMessage(locale, 'debug.contextModelRequest'),
      isPresent(requestDiff) ? (
        <pre className={styles.code}>{formatDebugValue(requestDiff)}</pre>
      ) : (
        <Paragraph spacing="none" className={styles.empty}>
          {translateMessage(locale, 'debug.contextNoChangeThisTurn')}
        </Paragraph>
      )
    )
  )

  blocks.push(
    renderSection(
      translateMessage(locale, 'debug.contextModelResponse'),
      isPresent(responseDiff) ? (
        <pre className={styles.code}>{formatDebugValue(responseDiff)}</pre>
      ) : (
        <Paragraph spacing="none" className={styles.empty}>
          {translateMessage(locale, 'debug.contextNoChangeThisTurn')}
        </Paragraph>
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
        ? translateMessage(locale, 'debug.contextTurnTitleWithRole', {
            turn: snapshot.turn,
            role: snapshot.roleLabel,
          })
        : translateMessage(locale, 'debug.contextTurnTitle', { turn: snapshot.turn }),
      description: buildContextDescription(snapshot, previous, locale),
      content: buildContextContent(snapshot, previous, locale),
    }
  })
}
