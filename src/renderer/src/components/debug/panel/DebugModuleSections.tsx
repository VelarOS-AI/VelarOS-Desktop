import type { ReactElement } from 'react'

import { isEmpty } from '@velaros-ai/core'
import { Paragraph } from '@velaros-ai/ui/primitives/display/Paragraph'
import { ScrollArea } from '@velaros-ai/ui/primitives/layout/ScrollArea'

import type { DebugSessionSnapshot } from '@/hooks/debug'
import type { DebugLogPanelRecord } from '@/hooks/debug/debugLogBridge'
import type { DebugModuleId } from '@/hooks/debug/debugPanelStore'
import type { DebugIpcTapEvent } from '@/hooks/debug/debugTraceTypes'
import { type MessageKey, useI18n } from '@/i18n'
import { formatTraceTimestamp, getTraceEventMeta } from '@/utils/chat/chatTrace.utils'
import type { RuntimeInspectionConsoleEntry } from '@/utils/debug'

import { ChatDebugContextSection } from './ChatDebugContextSection'
import { ChatDebugTimeline } from './ChatDebugTimeline'
import { ChatDebugTurns, type ChatDebugTurnTrace } from './ChatDebugTurns'
import { DebugConsoleRow } from './DebugConsoleRow'
import { DebugIpcRow } from './DebugIpcRow'
import { DebugJsonBlock } from './DebugJsonBlock'
import { DebugPanelTabBar, type DebugPanelTabDefinition } from './DebugPanelTabBar'

import styles from '@/styles/components/debug/panel/DebugPanelShell.module.css'

const MAX_DEBUG_LIST_ITEMS = 50

/** 分区按这张表的顺序排在标签栏上。 */
const DebugModuleLabels: Record<DebugModuleId, MessageKey> = {
  turns: 'debug.sections.turns',
  overview: 'debug.sections.overview',
  stream: 'debug.sections.stream',
  ipc: 'debug.sections.ipc',
  console: 'debug.sections.console',
  logs: 'debug.sections.logs',
}

interface DebugModuleSectionsProps {
  sessionId: string
  activeModule: DebugModuleId
  onActiveModuleChange: (moduleId: DebugModuleId) => void
  snapshot: DebugSessionSnapshot
  turnTrace: ChatDebugTurnTrace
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
  sessionId,
  snapshot,
  turnTrace,
  collected,
}: {
  moduleId: DebugModuleId
  sessionId: string
  snapshot: DebugSessionSnapshot
  turnTrace: ChatDebugTurnTrace
  collected: DebugModuleSectionsProps['collected']
}): ReactElement {
  const { t, locale } = useI18n()
  const { runtime } = snapshot

  switch (moduleId) {
    case 'turns':
      return <ChatDebugTurns sessionId={sessionId} trace={turnTrace} />
    case 'overview':
      return (
        <>
          <ChatDebugContextSection estimate={runtime.lastContextUsageEstimate} />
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
              },
              awaitingInput: {
                executionId: runtime.awaitingInputExecutionId,
                question: runtime.awaitingInputQuestion,
              },
            }}
          />
        </>
      )
    case 'stream': {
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
  sessionId,
  activeModule,
  onActiveModuleChange,
  snapshot,
  turnTrace,
  collected,
}: DebugModuleSectionsProps): ReactElement {
  const { t } = useI18n()

  const badgeCounts: Record<DebugModuleId, number> = {
    turns: turnTrace.page?.turns.length ?? 0,
    overview: 0,
    stream: Math.min(snapshot.trace.length, MAX_DEBUG_LIST_ITEMS),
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
            <DebugModulePanel
              moduleId={activeModule}
              sessionId={sessionId}
              snapshot={snapshot}
              turnTrace={turnTrace}
              collected={collected}
            />
          </div>
        </div>
      </ScrollArea>
    </div>
  )
}
