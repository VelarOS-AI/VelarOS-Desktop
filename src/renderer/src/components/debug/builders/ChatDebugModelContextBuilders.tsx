import type { ReactElement, ReactNode } from 'react'

import { Paragraph, Text } from '@velaros/ui-foundation'

import { type AppLocale } from '@shared/types'
import { type ChatTurnContextSnapshot } from '@hooks/chat'
import { formatDebugValue } from '@utils/chat/chatTrace.utils'
import { formatExactNumber } from '@utils/format/numberFormat.utils'
import { translateMessage } from '@/i18n'

import { type DisclosureItem, renderBlocks, renderSection } from '../panel/ChatDebug.shared'

import styles from '@/styles/components/debug/panel/ChatDebugPanel.module.css'

const log = Log.tag('chat-debug-model-context-builders')

function renderValueBlock(value: unknown): ReactElement {
  return <pre className={styles.code}>{formatDebugValue(value)}</pre>
}

function countSerializedChars(value: unknown): number {
  try {
    return JSON.stringify(value)?.length ?? 0
  } catch (error) {
    log.debug('序列化调试上下文失败，使用字符串长度估算', {
      error: String(error),
    })
    return String(value).length
  }
}

function buildModelContextSize(snapshot: ChatTurnContextSnapshot): {
  total: number
  systemPrompt: number
  messages: number
  tools: number
  toolSchemaReserve: number
} {
  const tools = {
    allowedTools: snapshot.allowedTools,
    enabledToolCategories: snapshot.enabledToolCategories,
  }
  const systemPrompt = countSerializedChars(snapshot.systemPrompt)
  const messages = countSerializedChars(snapshot.messages)
  const toolChars = countSerializedChars(tools)
  const toolSchemaReserve =
    snapshot.toolSchemaTelemetry?.currentSerializedChars ?? snapshot.allowedTools.length * 800

  return {
    total: systemPrompt + messages + toolChars + toolSchemaReserve,
    systemPrompt,
    messages,
    tools: toolChars,
    toolSchemaReserve,
  }
}

function buildToolSchemaTelemetryDetails(
  snapshot: ChatTurnContextSnapshot
): Record<string, unknown> {
  const telemetry = snapshot.toolSchemaTelemetry
  if (!telemetry) {
    return {
      source: 'fallback',
      toolSchemaReserveChars: snapshot.allowedTools.length * 800,
      fallbackRule: 'allowedTools.length * 800',
    }
  }

  return {
    source: 'registry',
    currentProfile: telemetry.currentProfile,
    baselineProfile: telemetry.baselineProfile,
    currentSerializedChars: telemetry.currentSerializedChars,
    baselineSerializedChars: telemetry.baselineSerializedChars,
    savedChars: telemetry.savedChars,
    overheadChars: telemetry.overheadChars,
    savedPercent: telemetry.savedPercent,
    currentEstimatedTokens: telemetry.currentEstimatedTokens,
    baselineEstimatedTokens: telemetry.baselineEstimatedTokens,
    savedTokens: telemetry.savedTokens,
  }
}

function formatTimestampForDownload(timestamp: number, locale: AppLocale): string {
  return new Intl.DateTimeFormat(locale, {
    dateStyle: 'medium',
    timeStyle: 'medium',
  }).format(timestamp)
}

function formatDownloadSection(title: string, content: unknown): string {
  return [`## ${title}`, formatDebugValue(content)].join('\n')
}

function formatDownloadMessageSections(
  snapshot: ChatTurnContextSnapshot,
  locale: AppLocale
): string {
  if (snapshot.messages.isEmpty) {
    return translateMessage(locale, 'debug.noData')
  }

  return snapshot.messages
    .map((message, index) =>
      [
        `### ${translateMessage(locale, 'debug.modelContextMessageTitle', {
          index: index + 1,
          role: message.role,
        })}`,
        formatDebugValue(message),
      ].join('\n')
    )
    .join('\n\n')
}

function buildSnapshotDownloadText(snapshot: ChatTurnContextSnapshot, locale: AppLocale): string {
  const size = buildModelContextSize(snapshot)
  const title = snapshot.roleLabel
    ? translateMessage(locale, 'debug.contextTurnTitleWithRole', {
        turn: snapshot.turn,
        role: snapshot.roleLabel,
      })
    : translateMessage(locale, 'debug.contextTurnTitle', { turn: snapshot.turn })

  return [
    `# ${title}`,
    `${translateMessage(locale, 'debug.downloadCapturedAt')}: ${formatTimestampForDownload(
      snapshot.timestamp,
      locale
    )}`,
    '',
    formatDownloadSection(translateMessage(locale, 'debug.modelContextSize'), {
      totalChars: size.total,
      systemPromptChars: size.systemPrompt,
      messagesChars: size.messages,
      toolsChars: size.tools,
      toolSchemaReserveChars: size.toolSchemaReserve,
      toolSchemaTelemetry: buildToolSchemaTelemetryDetails(snapshot),
      runProfileTelemetry: snapshot.runProfileTelemetry,
    }),
    formatDownloadSection(
      translateMessage(locale, 'debug.actualRuntimeModel'),
      (toNullable(snapshot.roleRuntimeModel))
    ),
    formatDownloadSection(
      translateMessage(locale, 'debug.modelContextSystem'),
      snapshot.systemPrompt
    ),
    [
      `## ${translateMessage(locale, 'debug.modelContextMessages')}`,
      formatDownloadMessageSections(snapshot, locale),
    ].join('\n'),
    formatDownloadSection(translateMessage(locale, 'debug.modelContextTools'), {
      allowedTools: snapshot.allowedTools,
      enabledToolCategories: snapshot.enabledToolCategories,
    }),
  ].join('\n\n')
}

function renderRuntime(snapshot: ChatTurnContextSnapshot, locale: AppLocale): ReactNode {
  const runtime = snapshot.roleRuntimeModel
  if (!runtime) {
    return (
      <Paragraph spacing="none" className={styles.empty}>
        -
      </Paragraph>
    )
  }

  return (
    <Paragraph spacing="none" className={styles.empty}>
      {runtime.provider} / {runtime.model}
      {runtime.contextWindow ? ` · ${runtime.contextWindow}` : ''}
      {snapshot.toolSchemaTelemetry
        ? ` · ${translateMessage(locale, 'debug.toolSchemaSavingsSummary', {
            profile: snapshot.toolSchemaTelemetry.currentProfile,
            current: formatExactNumber(locale, snapshot.toolSchemaTelemetry.currentSerializedChars),
            baseline: formatExactNumber(
              locale,
              snapshot.toolSchemaTelemetry.baselineSerializedChars
            ),
            percent: snapshot.toolSchemaTelemetry.savedPercent,
          })}`
        : ''}
    </Paragraph>
  )
}

function renderMessages(snapshot: ChatTurnContextSnapshot, locale: AppLocale): ReactNode {
  if (snapshot.messages.isEmpty) {
    return (
      <Paragraph spacing="none" className={styles.empty}>
        {translateMessage(locale, 'debug.noData')}
      </Paragraph>
    )
  }

  return (
    <div className={styles.messageListFlat}>
      {snapshot.messages.map((message, index) => (
        <section key={`${snapshot.id}-message-${index}`} className={styles.messageCard}>
          <div className={styles.messageHead}>
            <Text className={styles.messageIndex}>
              {translateMessage(locale, 'debug.modelContextMessageTitle', {
                index: index + 1,
                role: message.role,
              })}
            </Text>
            <Text className={styles.messageBadge}>{message.role}</Text>
          </div>
          {renderValueBlock(message.content)}
        </section>
      ))}
    </div>
  )
}

function renderBadgeList(values: string[]): ReactNode {
  if (values.isEmpty) {
    return (
      <Paragraph spacing="none" className={styles.empty}>
        -
      </Paragraph>
    )
  }

  return (
    <div className={styles.badgeWrap}>
      {values.map((value) => (
        <Text key={value} className={styles.toolBadge}>
          {value}
        </Text>
      ))}
    </div>
  )
}

function renderTools(snapshot: ChatTurnContextSnapshot, locale: AppLocale): ReactNode {
  const blocks = [
    renderSection(
      translateMessage(locale, 'debug.modelContextAllowedTools'),
      renderBadgeList(snapshot.allowedTools),
      `${snapshot.id}-allowed-tools`
    ),
    renderSection(
      translateMessage(locale, 'debug.modelContextEnabledCategories'),
      renderBadgeList(snapshot.enabledToolCategories),
      `${snapshot.id}-enabled-categories`
    ),
    renderSection(
      translateMessage(locale, 'debug.modelContextToolSchemaTelemetry'),
      renderValueBlock(buildToolSchemaTelemetryDetails(snapshot)),
      `${snapshot.id}-tool-schema-telemetry`
    ),
    renderSection(
      translateMessage(locale, 'debug.modelRunProfileTelemetry'),
      renderValueBlock(toNullable(snapshot.runProfileTelemetry)),
      `${snapshot.id}-run-profile-telemetry`
    ),
  ]

  return renderBlocks(blocks, locale)
}

function buildModelContextContent(snapshot: ChatTurnContextSnapshot, locale: AppLocale): ReactNode {
  const size = buildModelContextSize(snapshot)

  return (
    <div className={styles.contextBlocks}>
      {renderSection(
        translateMessage(locale, 'debug.modelContextSize'),
        renderValueBlock({
          totalChars: size.total,
          systemPromptChars: size.systemPrompt,
          messagesChars: size.messages,
          toolsChars: size.tools,
          toolSchemaReserveChars: size.toolSchemaReserve,
          toolSchemaTelemetry: buildToolSchemaTelemetryDetails(snapshot),
          runProfileTelemetry: snapshot.runProfileTelemetry,
        }),
        `${snapshot.id}-model-context-size`
      )}
      {renderSection(
        translateMessage(locale, 'debug.actualRuntimeModel'),
        renderRuntime(snapshot, locale),
        `${snapshot.id}-runtime-model`
      )}
      {renderSection(
        translateMessage(locale, 'debug.modelContextSystem'),
        renderValueBlock(snapshot.systemPrompt),
        `${snapshot.id}-system-prompt`
      )}
      {renderSection(
        translateMessage(locale, 'debug.modelContextMessages'),
        renderMessages(snapshot, locale),
        `${snapshot.id}-messages`
      )}
      {renderSection(
        translateMessage(locale, 'debug.modelContextTools'),
        renderTools(snapshot, locale),
        `${snapshot.id}-tools`
      )}
    </div>
  )
}

function buildModelContextDescription(
  snapshot: ChatTurnContextSnapshot,
  locale: AppLocale
): string {
  const size = buildModelContextSize(snapshot)
  return translateMessage(locale, 'debug.modelContextDescription', {
    model: snapshot.roleRuntimeModel?.model ?? '-',
    messages: snapshot.messages.length,
    tools: snapshot.allowedTools.length,
    chars: formatExactNumber(locale, size.total),
  })
}

export function buildModelContextItems(
  turnContexts: ChatTurnContextSnapshot[],
  locale: AppLocale
): DisclosureItem[] {
  return [...turnContexts]
    .sort((left, right) => left.timestamp - right.timestamp)
    .map((snapshot) => ({
      id: snapshot.id,
      timestamp: snapshot.timestamp,
      tone: 'neutral',
      title: snapshot.roleLabel
        ? translateMessage(locale, 'debug.contextTurnTitleWithRole', {
            turn: snapshot.turn,
            role: snapshot.roleLabel,
          })
        : translateMessage(locale, 'debug.contextTurnTitle', { turn: snapshot.turn }),
      description: buildModelContextDescription(snapshot, locale),
      content: buildModelContextContent(snapshot, locale),
    }))
}

export function buildModelContextDownloadText(
  turnContexts: ChatTurnContextSnapshot[],
  locale: AppLocale
): string {
  const sorted = [...turnContexts].sort((left, right) => left.timestamp - right.timestamp)
  if (sorted.isEmpty) {
    return ''
  }

  return [
    `# ${translateMessage(locale, 'debug.modelContextDownloadTitle')}`,
    `${translateMessage(locale, 'debug.downloadGeneratedAt')}: ${formatTimestampForDownload(
      Date.now(),
      locale
    )}`,
    `${translateMessage(locale, 'debug.downloadTurnCount')}: ${formatExactNumber(locale, sorted.length)}`,
    '',
    sorted.map((snapshot) => buildSnapshotDownloadText(snapshot, locale)).join('\n\n---\n\n'),
  ].join('\n')
}
