import type { ReactElement, ReactNode } from 'react'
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

function renderValueBlock(value: unknown): ReactElement {
  return <pre className={styles.code}>{formatDebugValue(value)}</pre>
}

function countSerializedChars(value: unknown): number {
  try {
    return JSON.stringify(value)?.length ?? 0
  } catch {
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
  const toolSchemaReserve = snapshot.allowedTools.length * 800

  return {
    total: systemPrompt + messages + toolChars + toolSchemaReserve,
    systemPrompt,
    messages,
    tools: toolChars,
    toolSchemaReserve,
  }
}

function formatCount(locale: AppLocale, value: number): string {
  return new Intl.NumberFormat(locale).format(value)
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
  if (!snapshot.messages.length) {
    return translate(locale, 'debug.noData')
  }

  return snapshot.messages
    .map((message, index) =>
      [
        `### ${translate(locale, 'debug.modelContextMessageTitle', {
          index: index + 1,
          role: message.role,
        })}`,
        formatDebugValue(message),
      ].join('\n')
    )
    .join('\n\n')
}

function buildSnapshotDownloadText(
  snapshot: ChatTurnContextSnapshot,
  locale: AppLocale
): string {
  const size = buildModelContextSize(snapshot)
  const title = snapshot.roleLabel
    ? translate(locale, 'debug.contextTurnTitleWithRole', {
        turn: snapshot.turn,
        role: snapshot.roleLabel,
      })
    : translate(locale, 'debug.contextTurnTitle', { turn: snapshot.turn })

  return [
    `# ${title}`,
    `${translate(locale, 'debug.downloadCapturedAt')}: ${formatTimestampForDownload(
      snapshot.timestamp,
      locale
    )}`,
    '',
    formatDownloadSection(translate(locale, 'debug.modelContextSize'), {
      totalChars: size.total,
      systemPromptChars: size.systemPrompt,
      messagesChars: size.messages,
      toolsChars: size.tools,
      toolSchemaReserveChars: size.toolSchemaReserve,
    }),
    formatDownloadSection(
      translate(locale, 'debug.actualRuntimeModel'),
      snapshot.roleRuntimeModel ?? null
    ),
    formatDownloadSection(translate(locale, 'debug.modelContextSystem'), snapshot.systemPrompt),
    [
      `## ${translate(locale, 'debug.modelContextMessages')}`,
      formatDownloadMessageSections(snapshot, locale),
    ].join('\n'),
    formatDownloadSection(translate(locale, 'debug.modelContextTools'), {
      allowedTools: snapshot.allowedTools,
      enabledToolCategories: snapshot.enabledToolCategories,
    }),
  ].join('\n\n')
}

function renderRuntime(snapshot: ChatTurnContextSnapshot): ReactNode {
  const runtime = snapshot.roleRuntimeModel
  if (!runtime) {
    return <p className={styles.empty}>-</p>
  }

  return (
    <p className={styles.empty}>
      {runtime.provider} / {runtime.model}
      {runtime.contextWindow ? ` · ${runtime.contextWindow}` : ''}
    </p>
  )
}

function renderMessages(snapshot: ChatTurnContextSnapshot, locale: AppLocale): ReactNode {
  if (!snapshot.messages.length) {
    return <p className={styles.empty}>{translate(locale, 'debug.noData')}</p>
  }

  return (
    <div className={styles.messageListFlat}>
      {snapshot.messages.map((message, index) => (
        <section key={`${snapshot.id}-message-${index}`} className={styles.messageCard}>
          <div className={styles.messageHead}>
            <span className={styles.messageIndex}>
              {translate(locale, 'debug.modelContextMessageTitle', {
                index: index + 1,
                role: message.role,
              })}
            </span>
            <span className={styles.messageBadge}>{message.role}</span>
          </div>
          {renderValueBlock(message.content)}
        </section>
      ))}
    </div>
  )
}

function renderBadgeList(values: string[]): ReactNode {
  if (!values.length) {
    return <p className={styles.empty}>-</p>
  }

  return (
    <div className={styles.badgeWrap}>
      {values.map((value) => (
        <span key={value} className={styles.toolBadge}>
          {value}
        </span>
      ))}
    </div>
  )
}

function renderTools(snapshot: ChatTurnContextSnapshot, locale: AppLocale): ReactNode {
  const blocks = [
    renderSection(
      translate(locale, 'debug.modelContextAllowedTools'),
      renderBadgeList(snapshot.allowedTools),
      `${snapshot.id}-allowed-tools`
    ),
    renderSection(
      translate(locale, 'debug.modelContextEnabledCategories'),
      renderBadgeList(snapshot.enabledToolCategories),
      `${snapshot.id}-enabled-categories`
    ),
  ]

  return renderBlocks(blocks, locale)
}

function buildModelContextContent(
  snapshot: ChatTurnContextSnapshot,
  locale: AppLocale
): ReactNode {
  const size = buildModelContextSize(snapshot)

  return (
    <div className={styles.contextBlocks}>
      {renderSection(
        translate(locale, 'debug.modelContextSize'),
        renderValueBlock({
          totalChars: size.total,
          systemPromptChars: size.systemPrompt,
          messagesChars: size.messages,
          toolsChars: size.tools,
          toolSchemaReserveChars: size.toolSchemaReserve,
        }),
        `${snapshot.id}-model-context-size`
      )}
      {renderSection(
        translate(locale, 'debug.actualRuntimeModel'),
        renderRuntime(snapshot),
        `${snapshot.id}-runtime-model`
      )}
      {renderSection(
        translate(locale, 'debug.modelContextSystem'),
        renderValueBlock(snapshot.systemPrompt),
        `${snapshot.id}-system-prompt`
      )}
      {renderSection(
        translate(locale, 'debug.modelContextMessages'),
        renderMessages(snapshot, locale),
        `${snapshot.id}-messages`
      )}
      {renderSection(
        translate(locale, 'debug.modelContextTools'),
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
  return translate(locale, 'debug.modelContextDescription', {
    model: snapshot.roleRuntimeModel?.model ?? '-',
    messages: snapshot.messages.length,
    tools: snapshot.allowedTools.length,
    chars: formatCount(locale, size.total),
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
        ? translate(locale, 'debug.contextTurnTitleWithRole', {
            turn: snapshot.turn,
            role: snapshot.roleLabel,
          })
        : translate(locale, 'debug.contextTurnTitle', { turn: snapshot.turn }),
      description: buildModelContextDescription(snapshot, locale),
      content: buildModelContextContent(snapshot, locale),
    }))
}

export function buildModelContextDownloadText(
  turnContexts: ChatTurnContextSnapshot[],
  locale: AppLocale
): string {
  const sorted = [...turnContexts].sort((left, right) => left.timestamp - right.timestamp)
  if (!sorted.length) {
    return ''
  }

  return [
    `# ${translate(locale, 'debug.modelContextDownloadTitle')}`,
    `${translate(locale, 'debug.downloadGeneratedAt')}: ${formatTimestampForDownload(
      Date.now(),
      locale
    )}`,
    `${translate(locale, 'debug.downloadTurnCount')}: ${formatCount(locale, sorted.length)}`,
    '',
    sorted.map((snapshot) => buildSnapshotDownloadText(snapshot, locale)).join('\n\n---\n\n'),
  ].join('\n')
}
