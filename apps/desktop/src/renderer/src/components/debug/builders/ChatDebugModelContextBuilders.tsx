import type { ReactElement, ReactNode } from 'react'

import { isArray, isEmpty,isFiniteNumber, isNull, isNumber, isObject, isPlainObject, isString, Log, toNullable } from '@velaros/core'
import { type AppLocale } from '@velaros/core/types'
import { Paragraph } from '@velaros/ui/primitives/display/Paragraph'
import { Text } from '@velaros/ui/primitives/display/Text'

import { type ChatRuntimeContextUsageEstimate, type ChatTurnContextSnapshot } from '@hooks/chat'
import { formatDebugValue } from '@utils/chat/chatTrace.utils'
import { formatExactNumber } from '@utils/format/numberFormat.utils'
import { translateMessage } from '@/i18n'

import { type DisclosureItem, renderBlocks, renderSection } from '../panel/ChatDebug.shared'

import styles from '@/styles/components/debug/panel/ChatDebugPanel.module.css'

const log = Log.tag('chat-debug-model-context-builders')

const RedactedSecret = '[REDACTED_SECRET]'
const SensitiveKeyPattern =
  /(?:api[_-]?key|access[_-]?token|auth[_-]?token|authorization|bearer|password|passwd|secret|private[_-]?key|client[_-]?secret|refresh[_-]?token)/iu
const SecretValuePatterns: readonly RegExp[] = [
  /\b(api[_-]?key|access[_-]?token|auth[_-]?token|password|passwd|secret|client[_-]?secret|refresh[_-]?token)\s*(?:=|:|\bis\b)\s*[^,\n"'}\]]+/giu,
  /\bsk-[A-Za-z0-9_-]{8,}\b/gu,
  /\bgh[pousr]_[A-Za-z0-9_]{8,}\b/gu,
  /\bBearer\s+[A-Za-z0-9._~+/-]+=*\b/giu,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/gu,
]

function redactSecretText(value: string): string {
  return SecretValuePatterns.reduce(
    (current, pattern) =>
      current.replace(pattern, (match: string, key?: string) =>
        key ? `${key}=${RedactedSecret}` : RedactedSecret
      ),
    value
  )
}

function redactDebugSnapshotSecrets(value: unknown, seen: WeakSet<object> = new WeakSet()): unknown {
  if (isString(value)) return redactSecretText(value)
  if (!isObject(value)) return value
  if (seen.has(value)) return '[Circular]'
  seen.add(value)

  if (isArray(value)) {
    const redacted = value.map((item) => redactDebugSnapshotSecrets(item, seen))
    seen.delete(value)
    return redacted
  }

  const record = value as Record<string, unknown>
  const redacted = Object.fromEntries(
    Object.entries(record).map(([key, entry]) => [
      key,
      SensitiveKeyPattern.test(key)
        ? RedactedSecret
        : redactDebugSnapshotSecrets(entry, seen),
    ])
  )
  seen.delete(value)
  return redacted
}

function renderValueBlock(value: any): ReactElement {
  return <pre className={styles.code}>{formatDebugValue(value)}</pre>
}

function countSerializedChars(value: any): number {
  try {
    return JSON.stringify(value)?.length ?? 0
  } catch (error) {
    log.debug('序列化调试上下文失败，使用字符串长度估算', {
      error: String(error),
    })
    return String(value).length
  }
}

function finiteNumberOrNull(value: unknown): Nullable<number> {
  return isFiniteNumber(value) ? value : null
}

function readProviderRequestSnapshot(
  snapshot: ChatTurnContextSnapshot
): Nullable<Record<string, any>> {
  const response = snapshot.assistantResponse
  if (!isPlainObject(response)) return null

  const request = (response as Record<string, unknown>).request
  return isPlainObject(request) ? request as Record<string, any> : null
}

function readProviderAvailableToolNames(snapshot: ChatTurnContextSnapshot): string[] {
  const request = readProviderRequestSnapshot(snapshot)
  const names = request?.availableToolNames
  if (!isArray(names)) return []

  return names.filter(isString)
}

function mergeZoneBudgetNumber(
  current: Nullable<number>,
  next: Nullable<number>
): Nullable<number> {
  if (isNull(next)) return current

  return isNull(current) ? next : Math.max(current, next)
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
): Record<string, any> {
  const telemetry = snapshot.toolSchemaTelemetry
  if (!telemetry) return {
      source: 'fallback',
      toolSchemaReserveChars: snapshot.allowedTools.length * 800,
      fallbackRule: 'allowedTools.length * 800',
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

export interface ProviderRequestLedgerZoneTotal {
  zone: string
  chars: number
  estimatedTokens: number
  entries: number
  reservedTokens: Nullable<number>
  limitTokens: Nullable<number>
  effectiveLimitTokens: Nullable<number>
  usedTokens: Nullable<number>
  overBudgetTokens: Nullable<number>
}

export interface ProviderRequestLedgerDetails {
  source: string
  turn: Nullable<number>
  model: string
  pressureKind: Nullable<string>
  estimatedTokens: number
  contextWindow: number
  usableContextWindow: number
  reservedOutputTokens: number
  percent: number
  tokenPercent: number
  payloadPercent: number
  zoneTotals: ProviderRequestLedgerZoneTotal[]
  topLedgerEntries: NonNullable<ChatRuntimeContextUsageEstimate['ledger']>
  attentionActionTotals: Array<{ action: string; entries: number }>
  topAttentionEntries: NonNullable<ChatRuntimeContextUsageEstimate['attentionTrace']>
}

export function buildProviderRequestLedgerDetails(
  estimate: Nullable<ChatRuntimeContextUsageEstimate>
): Nullable<ProviderRequestLedgerDetails> {
  if (!estimate?.ledger?.length) return null

  const totalsByZone = new Map<string, ProviderRequestLedgerZoneTotal>()
  const attentionActionTotalsByAction = new Map<string, number>()
  for (const entry of estimate.attentionTrace ?? []) {
    attentionActionTotalsByAction.set(
      entry.action,
      (attentionActionTotalsByAction.get(entry.action) ?? 0) + 1
    )
  }

  for (const entry of estimate.ledger) {
    const current = totalsByZone.get(entry.zone) ?? {
      zone: entry.zone,
      chars: 0,
      estimatedTokens: 0,
      entries: 0,
      reservedTokens: null,
      limitTokens: null,
      effectiveLimitTokens: null,
      usedTokens: null,
      overBudgetTokens: null,
    }
    current.chars += Math.max(0, entry.chars)
    current.estimatedTokens += Math.max(0, entry.estimatedTokens)
    current.entries += 1
    current.reservedTokens = mergeZoneBudgetNumber(
      current.reservedTokens,
      finiteNumberOrNull(entry.zoneReservedTokens)
    )
    current.limitTokens = mergeZoneBudgetNumber(
      current.limitTokens,
      finiteNumberOrNull(entry.zoneLimitTokens)
    )
    current.effectiveLimitTokens = mergeZoneBudgetNumber(
      current.effectiveLimitTokens,
      finiteNumberOrNull(entry.zoneEffectiveLimitTokens)
    )
    current.usedTokens = mergeZoneBudgetNumber(
      current.usedTokens,
      finiteNumberOrNull(entry.zoneUsedTokens)
    )
    current.overBudgetTokens = mergeZoneBudgetNumber(
      current.overBudgetTokens,
      finiteNumberOrNull(entry.zoneOverBudgetTokens)
    )
    totalsByZone.set(entry.zone, current)
  }

  return {
    source: estimate.source,
    turn: toNullable(estimate.turn),
    model: estimate.model,
    pressureKind: toNullable(estimate.pressureKind),
    estimatedTokens: estimate.estimatedTokens,
    contextWindow: estimate.contextWindow,
    usableContextWindow: estimate.usableContextWindow,
    reservedOutputTokens: estimate.reservedOutputTokens,
    percent: estimate.percent,
    tokenPercent: estimate.tokenPercent,
    payloadPercent: estimate.payloadPercent,
    zoneTotals: [...totalsByZone.values()].sort(
      (left, right) => right.estimatedTokens - left.estimatedTokens
    ),
    topLedgerEntries: [...estimate.ledger]
      .sort((left, right) => right.estimatedTokens - left.estimatedTokens)
      .slice(0, 12),
    attentionActionTotals: [...attentionActionTotalsByAction.entries()]
      .map(([action, entries]) => ({ action, entries }))
      .sort((left, right) => right.entries - left.entries || left.action.localeCompare(right.action)),
    topAttentionEntries: [...(estimate.attentionTrace ?? [])]
      .sort((left, right) => (right.score ?? 0) - (left.score ?? 0))
      .slice(0, 12),
  }
}

function resolveProviderRequestEstimateTargetSnapshotId(
  sorted: ChatTurnContextSnapshot[],
  providerRequestEstimate: Nullable<ChatRuntimeContextUsageEstimate>
): Nullable<string> {
  if (isNumber(providerRequestEstimate?.turn)) {
    const matching = sorted.find((snapshot) => snapshot.turn === providerRequestEstimate.turn)
    if (matching) return matching.id
  }

  return toNullable(sorted.at(-1)?.id)
}

function sortTurnContextSnapshots(
  snapshots: ChatTurnContextSnapshot[]
): ChatTurnContextSnapshot[] {
  return [...snapshots].sort(
    (left, right) => left.turn - right.turn || left.timestamp - right.timestamp
  )
}

function formatTimestampForDownload(timestamp: number, locale: AppLocale): string {
  return new Intl.DateTimeFormat(locale, {
    dateStyle: 'medium',
    timeStyle: 'medium',
  }).format(timestamp)
}

function formatDownloadSection(title: string, content: any): string {
  return [`## ${title}`, formatDebugValue(content)].join('\n')
}

function formatProviderRequestLedgerTitle(locale: AppLocale): string {
  return translateMessage(locale, 'debug.providerRequestLedger')
}

function formatProviderRequestRawSnapshotTitle(locale: AppLocale): string {
  return translateMessage(locale, 'debug.providerRequestRawSnapshot')
}

function hasProviderRequestDebugData(
  estimate: Nullable<ChatRuntimeContextUsageEstimate>
): estimate is ChatRuntimeContextUsageEstimate {
  return !!(
    estimate &&
      (
        !isEmpty(estimate.ledger) ||
        !!(estimate.attentionTrace && !isEmpty(estimate.attentionTrace)) ||
        !!(estimate.zoneDiagnostics && !isEmpty(estimate.zoneDiagnostics)) ||
        isNumber(estimate.reclaimAttempts)
      )
  )
}

function formatDownloadMessageSections(
  snapshot: ChatTurnContextSnapshot,
  locale: AppLocale
): string {
  if (isEmpty(snapshot.messages)) return translateMessage(locale, 'debug.noData')

  return snapshot.messages
    .map((message, index) =>
      [
        `### ${translateMessage(locale, 'debug.modelContextMessageTitle', {
          index: index + 1,
          role: message.role,
        })}`,
        formatDebugValue(redactDebugSnapshotSecrets(message)),
      ].join('\n')
    )
    .join('\n\n')
}

function buildSnapshotDownloadText(
  snapshot: ChatTurnContextSnapshot,
  locale: AppLocale,
  providerRequestEstimate: Nullable<ChatRuntimeContextUsageEstimate> = null
): string {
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
      toolAllocatorTelemetry: snapshot.toolAllocatorTelemetry,
      turnPlanningTelemetry: snapshot.turnPlanningTelemetry,
    }),
    providerRequestEstimate?.ledger?.length
      ? formatDownloadSection(
          formatProviderRequestLedgerTitle(locale),
          redactDebugSnapshotSecrets(buildProviderRequestLedgerDetails(providerRequestEstimate))
        )
      : null,
    hasProviderRequestDebugData(providerRequestEstimate)
      ? formatDownloadSection(
          formatProviderRequestRawSnapshotTitle(locale),
          redactDebugSnapshotSecrets(providerRequestEstimate)
        )
      : null,
    formatDownloadSection(
      translateMessage(locale, 'debug.actualRuntimeModel'),
      (toNullable(snapshot.roleRuntimeModel))
    ),
    formatDownloadSection(
      translateMessage(locale, 'debug.modelContextSystem'),
      redactDebugSnapshotSecrets(snapshot.systemPrompt)
    ),
    [
      `## ${translateMessage(locale, 'debug.modelContextMessages')}`,
      formatDownloadMessageSections(snapshot, locale),
    ].join('\n'),
    formatDownloadSection(translateMessage(locale, 'debug.modelContextTools'), {
      providerRequest: readProviderRequestSnapshot(snapshot),
      allowedTools: snapshot.allowedTools,
      enabledToolCategories: snapshot.enabledToolCategories,
    }),
  ]
    .filter((item): item is string => !!item)
    .join('\n\n')
}

function renderRuntime(snapshot: ChatTurnContextSnapshot, locale: AppLocale): ReactNode {
  const runtime = snapshot.roleRuntimeModel
  if (!runtime) return (
      <Paragraph spacing="none" className={styles.empty}>
        -
      </Paragraph>
    )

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
  if (isEmpty(snapshot.messages)) return (
      <Paragraph spacing="none" className={styles.empty}>
        {translateMessage(locale, 'debug.noData')}
      </Paragraph>
    )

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
  if (isEmpty(values)) return (
      <Paragraph spacing="none" className={styles.empty}>
        -
      </Paragraph>
    )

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
  const providerAvailableToolNames = readProviderAvailableToolNames(snapshot)
  const blocks = [
    ...(!isEmpty(providerAvailableToolNames)
      ? [
          renderSection(
            translateMessage(locale, 'debug.modelContextProviderTools'),
            renderBadgeList(providerAvailableToolNames),
            `${snapshot.id}-provider-tools`
          ),
        ]
      : []),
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

function buildModelContextContent(
  snapshot: ChatTurnContextSnapshot,
  locale: AppLocale,
  providerRequestEstimate: Nullable<ChatRuntimeContextUsageEstimate> = null
): ReactNode {
  const size = buildModelContextSize(snapshot)
  const providerRequestLedger = buildProviderRequestLedgerDetails(providerRequestEstimate)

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
          toolAllocatorTelemetry: snapshot.toolAllocatorTelemetry,
          turnPlanningTelemetry: snapshot.turnPlanningTelemetry,
        }),
        `${snapshot.id}-model-context-size`
      )}
      {providerRequestLedger
        ? renderSection(
            formatProviderRequestLedgerTitle(locale),
            renderValueBlock(providerRequestLedger),
            `${snapshot.id}-provider-request-ledger`
          )
        : null}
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
  locale: AppLocale,
  providerRequestEstimate: Nullable<ChatRuntimeContextUsageEstimate> = null
): DisclosureItem[] {
  const sorted = sortTurnContextSnapshots(turnContexts)
  const targetSnapshotId = resolveProviderRequestEstimateTargetSnapshotId(
    sorted,
    providerRequestEstimate
  )

  return sorted.map((snapshot) => {
    const snapshotProviderRequestEstimate =
      snapshot.id === targetSnapshotId ? providerRequestEstimate : null
    return {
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
      content: buildModelContextContent(snapshot, locale, snapshotProviderRequestEstimate),
    }
  })
}

export function buildModelContextDownloadText(
  turnContexts: ChatTurnContextSnapshot[],
  locale: AppLocale,
  providerRequestEstimate: Nullable<ChatRuntimeContextUsageEstimate> = null
): string {
  const sorted = sortTurnContextSnapshots(turnContexts)
  if (isEmpty(sorted)) {
    if (!hasProviderRequestDebugData(providerRequestEstimate)) return ''

    return [
      `# ${translateMessage(locale, 'debug.modelContextDownloadTitle')}`,
      `${translateMessage(locale, 'debug.downloadGeneratedAt')}: ${formatTimestampForDownload(
        Date.now(),
        locale
      )}`,
      '',
      formatDownloadSection(
        formatProviderRequestLedgerTitle(locale),
        redactDebugSnapshotSecrets(buildProviderRequestLedgerDetails(providerRequestEstimate))
      ),
      formatDownloadSection(
        formatProviderRequestRawSnapshotTitle(locale),
        redactDebugSnapshotSecrets(providerRequestEstimate)
      ),
    ].join('\n')
  }

  const targetSnapshotId = resolveProviderRequestEstimateTargetSnapshotId(
    sorted,
    providerRequestEstimate
  )
  return [
    `# ${translateMessage(locale, 'debug.modelContextDownloadTitle')}`,
    `${translateMessage(locale, 'debug.downloadGeneratedAt')}: ${formatTimestampForDownload(
      Date.now(),
      locale
    )}`,
    `${translateMessage(locale, 'debug.downloadTurnCount')}: ${formatExactNumber(locale, sorted.length)}`,
    '',
    sorted
      .map((snapshot) =>
        buildSnapshotDownloadText(
          snapshot,
          locale,
          snapshot.id === targetSnapshotId ? providerRequestEstimate : null
        )
      )
      .join('\n\n---\n\n'),
  ].join('\n')
}
