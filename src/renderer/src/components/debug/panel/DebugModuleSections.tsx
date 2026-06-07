import { Paragraph } from '@velaros/ui/primitives/display/Paragraph'
import { Stack } from '@velaros/ui/primitives/layout/Stack'
import type { ReactElement } from 'react'
import { useMemo } from 'react'

import type {
  ActiveContextGovernanceDecision,
  ActiveContextGovernanceReport,
  ActiveContextGovernanceSuggestion,
  ChatContextRetrievalIndexDiagnostics,
  ChatSessionContextView,
} from '@shared/types'
import type { ChatRuntimeContextUsageEstimate, ChatTurnContextSnapshot } from '@hooks/chat'
import {
  useDebugBackgroundTasks,
  useDebugConsoleEntries,
  useDebugIpcTrace,
  useDebugLogRecords,
  useDebugMemoryDiagnostics,
  useDebugNetworkTrace,
  type DebugSessionSnapshot,
} from '@hooks/debug'
import { useDebugPanelStore } from '@hooks/debug/debugPanelStore'
import { formatDebugValue, formatTraceTimestamp, getTraceEventMeta } from '@utils/chat/chatTrace.utils'
import { useI18n } from '@/i18n'

import { buildContextItems } from '../builders/ChatDebugContextBuilders'
import { buildExecutionItems } from '../builders/ChatDebugExecutionBuilders'
import { buildModelContextItems } from '../builders/ChatDebugModelContextBuilders'
import {
  buildContextOSDiagnosticsItem,
  buildContextViewItem,
} from '../builders/ChatDebugContextViewBuilders'
import { buildToolItems } from '../builders/ChatDebugToolBuilders'

import type { DebugIpcTapEvent } from '@hooks/debug/debugIpcTap'

import { ChatDebugPromptSection } from './ChatDebugPromptSection'
import { ChatDebugTimeline } from './ChatDebugTimeline'
import { DebugConsoleRow } from './DebugConsoleRow'
import { DebugJsonBlock } from './DebugJsonBlock'
import { DebugNetworkRow } from './DebugNetworkRow'
import { DebugSectionAccordion } from './DebugSectionAccordion'
import { groupDebugEntriesByKey } from './debugEntryGrouping'

import styles from '@/styles/components/debug/panel/DebugPanelShell.module.css'

interface DebugModuleSectionsProps {
  sessionId: string
  snapshot: DebugSessionSnapshot
  lastContextUsageEstimate?: LooseOptional<ChatRuntimeContextUsageEstimate>
  contextView?: LooseOptional<ChatSessionContextView>
  contextViews?: ChatSessionContextView[]
  retrievalIndexDiagnostics?: LooseOptional<ChatContextRetrievalIndexDiagnostics>
  activeContextGovernanceReport?: LooseOptional<ActiveContextGovernanceReport>
  pendingGovernanceSuggestionIds?: string[]
  onApplyGovernanceDecision?: (
    suggestion: ActiveContextGovernanceSuggestion,
    decision: ActiveContextGovernanceDecision
  ) => void | Promise<any>
  onRestoreContextView?: (viewId: string) => void | Promise<any>
  collectorsEnabled: boolean
}

function buildContextOsItems(
  turnContexts: ChatTurnContextSnapshot[],
  locale: ReturnType<typeof useI18n>['locale'],
  lastContextUsageEstimate: LooseOptional<ChatRuntimeContextUsageEstimate>,
  contextView: LooseOptional<ChatSessionContextView>,
  contextViews: ChatSessionContextView[],
  retrievalIndexDiagnostics: LooseOptional<ChatContextRetrievalIndexDiagnostics>,
  activeContextGovernanceReport: LooseOptional<ActiveContextGovernanceReport>,
  pendingGovernanceSuggestionIds: string[],
  onApplyGovernanceDecision?: DebugModuleSectionsProps['onApplyGovernanceDecision'],
  onRestoreContextView?: DebugModuleSectionsProps['onRestoreContextView']
) {
  return [
    ...(contextView
      ? [
          buildContextViewItem(
            contextView,
            locale,
            contextViews,
            retrievalIndexDiagnostics,
            activeContextGovernanceReport,
            pendingGovernanceSuggestionIds,
            onApplyGovernanceDecision,
            onRestoreContextView,
            contextView.id
          ),
        ]
      : []),
    ...(!contextView && (retrievalIndexDiagnostics || activeContextGovernanceReport)
      ? [
          buildContextOSDiagnosticsItem(
            locale,
            retrievalIndexDiagnostics,
            activeContextGovernanceReport,
            pendingGovernanceSuggestionIds,
            onApplyGovernanceDecision
          ),
        ]
      : []),
    ...buildContextItems(turnContexts, locale),
    ...buildModelContextItems(turnContexts, locale, lastContextUsageEstimate),
  ]
}

function DebugEmptyLine(): ReactElement {
  return (
    <Paragraph spacing="none" className={styles.empty}>
      —
    </Paragraph>
  )
}

export function DebugModuleSections({
  sessionId,
  snapshot,
  lastContextUsageEstimate = null,
  contextView = null,
  contextViews = [],
  retrievalIndexDiagnostics = null,
  activeContextGovernanceReport = null,
  pendingGovernanceSuggestionIds = [],
  onApplyGovernanceDecision,
  onRestoreContextView,
  collectorsEnabled,
}: DebugModuleSectionsProps): ReactElement {
  const { t, locale } = useI18n()
  const { isModuleVisible } = useDebugPanelStore()
  const networkEntries = useDebugNetworkTrace(collectorsEnabled)
  const ipcEvents = useDebugIpcTrace(collectorsEnabled)
  const backgroundTasks = useDebugBackgroundTasks(collectorsEnabled, sessionId)
  const memoryDiagnostics = useDebugMemoryDiagnostics(collectorsEnabled)
  const consoleEntries = useDebugConsoleEntries(collectorsEnabled)
  const logRecords = useDebugLogRecords(collectorsEnabled)

  const executionItems = useMemo(
    () => buildExecutionItems(snapshot.executionGraph, locale),
    [locale, snapshot.executionGraph]
  )
  const toolItems = useMemo(
    () => buildToolItems(snapshot.trace, locale),
    [locale, snapshot.trace]
  )
  const contextOsItems = useMemo(
    () =>
      buildContextOsItems(
        snapshot.turnContexts,
        locale,
        lastContextUsageEstimate,
        contextView,
        contextViews,
        retrievalIndexDiagnostics,
        activeContextGovernanceReport,
        pendingGovernanceSuggestionIds,
        onApplyGovernanceDecision,
        onRestoreContextView
      ),
    [
      activeContextGovernanceReport,
      contextView,
      contextViews,
      lastContextUsageEstimate,
      locale,
      onApplyGovernanceDecision,
      onRestoreContextView,
      pendingGovernanceSuggestionIds,
      retrievalIndexDiagnostics,
      snapshot.turnContexts,
    ]
  )

  const runtimePayload = useMemo(
    () => ({
      status: snapshot.runtime.status,
      teamPhase: snapshot.runtime.teamPhase,
      activeTurn: snapshot.runtime.activeTurn,
      completedTurns: snapshot.runtime.completedTurns,
      isStreaming: snapshot.isStreaming,
      runProfile: snapshot.runProfile,
      goalMode: snapshot.goalMode,
      autoMemoryEnabled: snapshot.autoMemoryEnabled,
      lastError: snapshot.runtime.lastError,
      connectionRetryAttempt: snapshot.runtime.connectionRetryAttempt,
      connectionRetryMaxAttempts: snapshot.runtime.connectionRetryMaxAttempts,
      connectionRetryMessage: snapshot.runtime.connectionRetryMessage,
      lastRunStartedAt: snapshot.runtime.lastRunStartedAt,
      lastRunFinishedAt: snapshot.runtime.lastRunFinishedAt,
      contextCompaction: snapshot.runtime.contextCompaction,
      isContextCompacting: snapshot.runtime.isContextCompacting,
      lastContextUsageEstimate: snapshot.runtime.lastContextUsageEstimate,
      usageTelemetry: snapshot.runtime.usageTelemetry,
      evidenceLedger: snapshot.runtime.evidenceLedger,
      stickyDockItems: snapshot.runtime.stickyDockItems,
      awaitingConfirmation: {
        executionId: snapshot.runtime.awaitingConfirmationExecutionId,
        message: snapshot.runtime.awaitingConfirmationMessage,
        cards: snapshot.runtime.awaitingConfirmationUserActionCards,
      },
      awaitingInput: {
        executionId: snapshot.runtime.awaitingInputExecutionId,
        question: snapshot.runtime.awaitingInputQuestion,
      },
    }),
    [snapshot]
  )

  const traceItems = useMemo(
    () =>
      [...snapshot.trace]
        .sort((left, right) => left.timestamp - right.timestamp)
        .map((event) => {
          const meta = getTraceEventMeta(event, locale)
          return {
            id: event.id,
            timestamp: event.timestamp,
            tone: meta.tone,
            title: meta.title,
            content: <DebugJsonBlock value={event} previewLines={4} />,
          }
        }),
    [locale, snapshot.trace]
  )

  const memoryPayload = useMemo(
    () => ({
      autoMemoryEnabled: snapshot.autoMemoryEnabled,
      evidenceLedger: snapshot.runtime.evidenceLedger,
      lastContextUsageEstimate: snapshot.runtime.lastContextUsageEstimate,
      memoryDiagnostics,
    }),
    [memoryDiagnostics, snapshot]
  )

  const groupedIpcEvents = useMemo(
    () =>
      groupDebugEntriesByKey<DebugIpcTapEvent>(
        ipcEvents,
        (entry) => `${entry.channel}:${entry.ok ? 'ok' : 'failed'}`
      ).reverse(),
    [ipcEvents]
  )

  const networkEntriesNewestFirst = useMemo(
    () => networkEntries.slice().reverse(),
    [networkEntries]
  )

  const sections: ReactElement[] = []

  if (isModuleVisible('runtime')) {
    sections.push(
      <DebugSectionAccordion
        key="runtime"
        sectionId="runtime"
        title={t('debug.sections.runtime')}
        badgeCount={snapshot.isStreaming ? 1 : 0}
      >
        <DebugJsonBlock value={runtimePayload} />
      </DebugSectionAccordion>
    )
  }

  if (isModuleVisible('prompt')) {
    sections.push(
      <DebugSectionAccordion
        key="prompt"
        sectionId="prompt"
        title={t('debug.sections.prompt')}
        badgeCount={snapshot.latestTurnContext?.systemPrompt ? 1 : 0}
      >
        <ChatDebugPromptSection snapshot={snapshot.latestTurnContext} />
      </DebugSectionAccordion>
    )
  }

  if (isModuleVisible('execution')) {
    sections.push(
      <DebugSectionAccordion
        key="execution"
        sectionId="execution"
        title={t('debug.sections.execution')}
        badgeCount={snapshot.executionTaskCount}
      >
        <ChatDebugTimeline items={executionItems} />
      </DebugSectionAccordion>
    )
  }

  if (isModuleVisible('context')) {
    sections.push(
      <DebugSectionAccordion
        key="context"
        sectionId="context"
        title={t('debug.sections.context')}
        badgeCount={contextOsItems.length}
      >
        <ChatDebugTimeline items={contextOsItems} />
      </DebugSectionAccordion>
    )
  }

  if (isModuleVisible('tools')) {
    sections.push(
      <DebugSectionAccordion
        key="tools"
        sectionId="tools"
        title={t('debug.sections.tools')}
        badgeCount={toolItems.length}
      >
        <ChatDebugTimeline items={toolItems} />
      </DebugSectionAccordion>
    )
  }

  if (isModuleVisible('trace')) {
    sections.push(
      <DebugSectionAccordion
        key="trace"
        sectionId="trace"
        title={t('debug.sections.trace')}
        badgeCount={traceItems.length}
      >
        {!traceItems.length ? (
          <DebugEmptyLine />
        ) : (
          <ChatDebugTimeline items={traceItems} />
        )}
      </DebugSectionAccordion>
    )
  }

  if (isModuleVisible('network')) {
    sections.push(
      <DebugSectionAccordion
        key="network"
        sectionId="network"
        title={t('debug.sections.network')}
        badgeCount={networkEntries.length + ipcEvents.length + backgroundTasks.length}
      >
        {!networkEntries.length && !ipcEvents.length && !backgroundTasks.length ? (
          <DebugEmptyLine />
        ) : (
          <div className={styles.consoleList}>
            {networkEntriesNewestFirst.map((entry) => (
              <DebugNetworkRow key={entry.id} entry={entry} locale={locale} />
            ))}
            {groupedIpcEvents.map((group) => {
              const entry = group.latest
              return (
                <DebugConsoleRow
                  key={`ipc-${group.key}`}
                  primary={`IPC ${entry.channel} ${entry.ok ? 'ok' : 'failed'}`}
                  meta={`${formatTraceTimestamp(entry.startedAt, locale)} · ${entry.durationMs}ms`}
                  detail={entry.error}
                  tone={entry.ok ? 'ok' : 'error'}
                  repeatCount={group.count}
                />
              )
            })}
            {backgroundTasks.map((task) => (
              <DebugConsoleRow
                key={task.id}
                primary={`task ${task.command}`}
                meta={`pid ${task.pid}${!task.ports.isEmpty ? ` · ${task.ports.join(',')}` : ''}`}
                detail={task.cwd}
              />
            ))}
          </div>
        )}
      </DebugSectionAccordion>
    )
  }

  if (isModuleVisible('memory')) {
    sections.push(
      <DebugSectionAccordion
        key="memory"
        sectionId="memory"
        title={t('debug.sections.memory')}
        badgeCount={snapshot.memoryEvidenceCount}
      >
        {!snapshot.memoryEvidenceCount &&
        !snapshot.autoMemoryEnabled &&
        !memoryDiagnostics ? (
          <DebugEmptyLine />
        ) : (
          <DebugJsonBlock value={memoryPayload} />
        )}
      </DebugSectionAccordion>
    )
  }

  if (isModuleVisible('console')) {
    sections.push(
      <DebugSectionAccordion
        key="console"
        sectionId="console"
        title={t('debug.sections.console')}
        badgeCount={consoleEntries.length}
      >
        {!consoleEntries.length ? (
          <DebugEmptyLine />
        ) : (
          <div className={styles.consoleList}>
            {consoleEntries
              .slice()
              .reverse()
              .map((entry) => (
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
        )}
      </DebugSectionAccordion>
    )
  }

  if (isModuleVisible('logs')) {
    sections.push(
      <DebugSectionAccordion
        key="logs"
        sectionId="logs"
        title={t('debug.sections.logs')}
        badgeCount={logRecords.length}
      >
        {!logRecords.length ? (
          <DebugEmptyLine />
        ) : (
          <div className={styles.consoleList}>
            {logRecords
              .slice()
              .reverse()
              .map((entry) => (
                <DebugConsoleRow
                  key={entry.id}
                  primary={`${entry.scope} ${entry.message}`}
                  meta={`${entry.level} · ${formatTraceTimestamp(entry.timestamp, locale)}`}
                  detail={entry.detail}
                  tone={
                    entry.level === 'error'
                      ? 'error'
                      : entry.level === 'warn'
                        ? 'warn'
                        : 'neutral'
                  }
                />
              ))}
          </div>
        )}
      </DebugSectionAccordion>
    )
  }

  return <Stack className={styles.sections}>{sections}</Stack>
}
