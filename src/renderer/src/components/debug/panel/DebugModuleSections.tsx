import { isEmpty } from '@velaros-ai/core'
import { Paragraph } from '@velaros-ai/ui/primitives/display/Paragraph'
import { ScrollArea } from '@velaros-ai/ui/primitives/layout/ScrollArea'
import type { ReactElement } from 'react'

import type { DebugSessionSnapshot } from '@hooks/debug'
import type { DebugLogPanelRecord } from '@hooks/debug/debugLogBridge'
import type { DebugModuleId } from '@hooks/debug/debugPanelStore'
import type { DebugIpcTapEvent } from '@hooks/debug/debugTraceTypes'
import { formatTraceTimestamp, getTraceEventMeta } from '@utils/chat/chatTrace.utils'
import type { RuntimeInspectionConsoleEntry } from '@utils/debug'
import { type MessageKey, useI18n } from '@/i18n'

import { ChatDebugContextSection } from './ChatDebugContextSection'
import { ChatDebugPromptSection } from './ChatDebugPromptSection'
import { ChatDebugTimeline } from './ChatDebugTimeline'
import { DebugConsoleRow } from './DebugConsoleRow'
import { DebugIpcRow } from './DebugIpcRow'
import { DebugJsonBlock } from './DebugJsonBlock'
import { DebugPanelTabBar, type DebugPanelTabDefinition } from './DebugPanelTabBar'

import styles from '@/styles/components/debug/panel/DebugPanelShell.module.css'

const MAX_DEBUG_LIST_ITEMS = 50

/** 分区按这张表的顺序排在标签栏上。 */
const DebugModuleLabels: Record<DebugModuleId, MessageKey> = {
  runtime: 'debug.sections.runtime',
  prompt: 'debug.sections.prompt',
  context: 'debug.sections.context',
  trace: 'debug.sections.trace',
  ipc: 'debug.sections.ipc',
  console: 'debug.sections.console',
  logs: 'debug.sections.logs',
}

interface DebugModuleSectionsProps {
  activeModule: DebugModuleId
  onActiveModuleChange: (moduleId: DebugModuleId) => void
  snapshot: DebugSessionSnapshot
  collected: {
    ipcEvents: DebugIpcTapEvent[]
    consoleEntries: RuntimeInspectionConsoleEntry[]
    logRecords: DebugLogPanelRecord[]
  }
}

function newestFirst<T>(entries: T[]): T[] {
  return entries.slice(-MAX_DEBUG_LIST_ITEMS).reverse()
}

function DebugEmptyLine(): ReactElement {
  return (
    <Paragraph spacing="none" className={styles.empty}>
      —
    </Paragraph>
  )
}

function DebugModulePanel({
  moduleId,
  snapshot,
  collected,
}: {
  moduleId: DebugModuleId
  snapshot: DebugSessionSnapshot
  collected: DebugModuleSectionsProps['collected']
}): ReactElement {
  const { t, locale } = useI18n()
  const { runtime } = snapshot

  switch (moduleId) {
    case 'runtime':
      return (
        <DebugJsonBlock
          value={{
            status: runtime.status,
            teamPhase: runtime.teamPhase,
            activeTurn: runtime.activeTurn,
            completedTurns: runtime.completedTurns,
            isStreaming: snapshot.isStreaming,
            goalMode: snapshot.goalMode,
            lastError: runtime.lastError,
            connectionRetryAttempt: runtime.connectionRetryAttempt,
            connectionRetryMaxAttempts: runtime.connectionRetryMaxAttempts,
            connectionRetryMessage: runtime.connectionRetryMessage,
            lastRunStartedAt: runtime.lastRunStartedAt,
            lastRunFinishedAt: runtime.lastRunFinishedAt,
            usageTelemetry: runtime.usageTelemetry,
            awaitingConfirmation: {
              executionId: runtime.awaitingConfirmationExecutionId,
              message: runtime.awaitingConfirmationMessage,
              cards: runtime.awaitingConfirmationUserActionCards,
            },
            awaitingInput: {
              executionId: runtime.awaitingInputExecutionId,
              question: runtime.awaitingInputQuestion,
            },
          }}
        />
      )
    case 'prompt':
      return <ChatDebugPromptSection request={snapshot.latestRequest} />
    case 'context':
      return <ChatDebugContextSection estimate={runtime.lastContextUsageEstimate} />
    case 'trace': {
      const items = [...snapshot.trace]
        .sort((left, right) => left.timestamp - right.timestamp)
        .slice(-MAX_DEBUG_LIST_ITEMS)
        .map((event) => {
          const meta = getTraceEventMeta(event, locale)
          return {
            id: event.id,
            timestamp: event.timestamp,
            tone: meta.tone,
            title: meta.title,
            content: <DebugJsonBlock value={event} previewLines={4} />,
          }
        })
      return isEmpty(items) ? <DebugEmptyLine /> : <ChatDebugTimeline items={items} />
    }
    case 'ipc':
      return isEmpty(collected.ipcEvents) ? (
        <DebugEmptyLine />
      ) : (
        <div className={styles.consoleList}>
          <div className={styles.networkSubsection}>
            <div className={styles.networkSubsectionTitle}>{t('debug.sections.ipcCalls')}</div>
            {newestFirst(collected.ipcEvents).map((entry) => (
              <DebugIpcRow key={entry.id} entry={entry} locale={locale} />
            ))}
          </div>
        </div>
      )
    case 'console':
      return isEmpty(collected.consoleEntries) ? (
        <DebugEmptyLine />
      ) : (
        <div className={styles.consoleList}>
          {newestFirst(collected.consoleEntries).map((entry) => (
            <DebugConsoleRow
              key={entry.id}
              primary={entry.message}
              meta={`${entry.level} · ${formatTraceTimestamp(entry.timestamp, locale)}`}
              tone={
                entry.level === 'error' || entry.level === 'exception'
                  ? 'error'
                  : entry.level === 'warn'
                    ? 'warn'
                    : 'neutral'
              }
            />
          ))}
        </div>
      )
    case 'logs':
      return isEmpty(collected.logRecords) ? (
        <DebugEmptyLine />
      ) : (
        <div className={styles.consoleList}>
          {newestFirst(collected.logRecords).map((entry) => (
            <DebugConsoleRow
              key={entry.id}
              primary={`${entry.scope} ${entry.message}`}
              meta={`${entry.level} · ${formatTraceTimestamp(entry.timestamp, locale)}`}
              detail={entry.detail}
              tone={entry.level === 'error' ? 'error' : entry.level === 'warn' ? 'warn' : 'neutral'}
            />
          ))}
        </div>
      )
  }
}

export function DebugModuleSections({
  activeModule,
  onActiveModuleChange,
  snapshot,
  collected,
}: DebugModuleSectionsProps): ReactElement {
  const { t } = useI18n()

  const badgeCounts: Record<DebugModuleId, number> = {
    runtime: snapshot.isStreaming ? 1 : 0,
    prompt: snapshot.latestRequest ? 1 : 0,
    context: snapshot.runtime.lastContextUsageEstimate ? 1 : 0,
    trace: Math.min(snapshot.trace.length, MAX_DEBUG_LIST_ITEMS),
    ipc: collected.ipcEvents.length,
    console: collected.consoleEntries.length,
    logs: collected.logRecords.length,
  }
  const tabDefinitions: DebugPanelTabDefinition[] = (
    Object.keys(DebugModuleLabels) as DebugModuleId[]
  ).map((moduleId) => ({
    id: moduleId,
    label: t(DebugModuleLabels[moduleId]),
    badgeCount: badgeCounts[moduleId],
  }))

  return (
    <div className={styles.tabLayout}>
      <DebugPanelTabBar
        tabs={tabDefinitions}
        activeTab={activeModule}
        onTabChange={onActiveModuleChange}
      />
      <ScrollArea className={styles.tabContentScroll}>
        <div
          className={styles.tabContent}
          role="tabpanel"
          id={`debug-tabpanel-${activeModule}`}
          aria-labelledby={`debug-tab-${activeModule}`}
        >
          <div className={styles.tabPanel}>
            <DebugModulePanel moduleId={activeModule} snapshot={snapshot} collected={collected} />
          </div>
        </div>
      </ScrollArea>
    </div>
  )
}
