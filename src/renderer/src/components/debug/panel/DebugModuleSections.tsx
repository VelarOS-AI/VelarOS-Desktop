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
} from '@velaros/core/types'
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

import { isToolRelatedIpcChannel } from '@hooks/debug/debugIpcChannels.utils'

import { ChatDebugPromptSection } from './ChatDebugPromptSection'
import { ChatDebugTimeline } from './ChatDebugTimeline'
import { DebugConsoleRow } from './DebugConsoleRow'
import { DebugIpcRow } from './DebugIpcRow'
import { DebugJsonBlock } from './DebugJsonBlock'
import { DebugNetworkRow } from './DebugNetworkRow'
import { DebugSectionAccordion } from './DebugSectionAccordion'

import styles from '@/styles/components/debug/panel/DebugPanelShell.module.css'

const MAX_DEBUG_LIST_ITEMS = 50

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

function DebugNetworkSubsection({
  title,
  children,
}: {
  title: string
  children: ReactElement | ReactElement[]
}): ReactElement {
  return (
    <div className={styles.networkSubsection}>
      <div className={styles.networkSubsectionTitle}>{title}</div>
      {children}
    </div>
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
  const { isModuleVisible, isSectionCollapsed } = useDebugPanelStore()

  const runtimeOpen = !isSectionCollapsed('runtime')
  const executionOpen = !isSectionCollapsed('execution')
  const contextOpen = !isSectionCollapsed('context')
  const toolsOpen = !isSectionCollapsed('tools')
  const traceOpen = !isSectionCollapsed('trace')
  const networkOpen = !isSectionCollapsed('network')
  const memoryOpen = !isSectionCollapsed('memory')
  const consoleOpen = !isSectionCollapsed('console')
  const logsOpen = !isSectionCollapsed('logs')

  const networkEntries = useDebugNetworkTrace(collectorsEnabled && networkOpen)
  const ipcEvents = useDebugIpcTrace(collectorsEnabled && networkOpen)
  const backgroundTasks = useDebugBackgroundTasks(collectorsEnabled && networkOpen, sessionId)
  const memoryDiagnostics = useDebugMemoryDiagnostics(collectorsEnabled && memoryOpen)
  const consoleEntries = useDebugConsoleEntries(collectorsEnabled && consoleOpen)
  const logRecords = useDebugLogRecords(collectorsEnabled && logsOpen)

  const executionItems = useMemo(
    () => (executionOpen ? buildExecutionItems(snapshot.executionGraph, locale) : []),
    [executionOpen, locale, snapshot.executionGraph]
  )
  const toolItems = useMemo(
    () => (toolsOpen ? buildToolItems(snapshot.trace, locale) : []),
    [toolsOpen, locale, snapshot.trace]
  )
  const contextOsItems = useMemo(
    () =>
      contextOpen
        ? buildContextOsItems(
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
          )
        : [],
    [
      contextOpen,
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
    () =>
      runtimeOpen
        ? {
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
          }
        : null,
    [runtimeOpen, snapshot]
  )

  const traceItems = useMemo(() => {
    if (!traceOpen) return []

    return [...snapshot.trace]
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
  }, [traceOpen, locale, snapshot.trace])

  const memoryPayload = useMemo(
    () =>
      memoryOpen
        ? {
            autoMemoryEnabled: snapshot.autoMemoryEnabled,
            evidenceLedger: snapshot.runtime.evidenceLedger,
            lastContextUsageEstimate: snapshot.runtime.lastContextUsageEstimate,
            memoryDiagnostics,
          }
        : null,
    [memoryOpen, memoryDiagnostics, snapshot]
  )

  const networkEntriesNewestFirst = useMemo(
    () => (networkOpen ? networkEntries.slice().reverse().slice(0, MAX_DEBUG_LIST_ITEMS) : []),
    [networkOpen, networkEntries]
  )

  const ipcEventsNewestFirst = useMemo(
    () => (networkOpen ? ipcEvents.slice().reverse().slice(0, MAX_DEBUG_LIST_ITEMS) : []),
    [networkOpen, ipcEvents]
  )

  const toolIpcEvents = useMemo(
    () => ipcEventsNewestFirst.filter((entry) => isToolRelatedIpcChannel(entry.channel)),
    [ipcEventsNewestFirst]
  )

  const generalIpcEvents = useMemo(
    () => ipcEventsNewestFirst.filter((entry) => !isToolRelatedIpcChannel(entry.channel)),
    [ipcEventsNewestFirst]
  )

  const consoleEntriesVisible = useMemo(
    () =>
      consoleOpen
        ? consoleEntries
            .slice()
            .reverse()
            .slice(0, MAX_DEBUG_LIST_ITEMS)
        : [],
    [consoleOpen, consoleEntries]
  )

  const logRecordsVisible = useMemo(
    () =>
      logsOpen
        ? logRecords
            .slice()
            .reverse()
            .slice(0, MAX_DEBUG_LIST_ITEMS)
        : [],
    [logsOpen, logRecords]
  )

  const sections: ReactElement[] = []

  if (isModuleVisible('runtime')) {
    sections.push(
      <DebugSectionAccordion
        key="runtime"
        sectionId="runtime"
        title={t('debug.sections.runtime')}
        badgeCount={runtimePayload ? (snapshot.isStreaming ? 1 : 0) : 0}
      >
        {runtimePayload ? <DebugJsonBlock value={runtimePayload} /> : null}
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
            {networkEntries.length ? (
              <DebugNetworkSubsection title={t('debug.sections.fetchRequests')}>
                {networkEntriesNewestFirst.map((entry) => (
                  <DebugNetworkRow key={entry.id} entry={entry} locale={locale} />
                ))}
              </DebugNetworkSubsection>
            ) : null}

            {toolIpcEvents.length ? (
              <DebugNetworkSubsection title={t('debug.sections.toolIpc')}>
                {toolIpcEvents.map((entry) => (
                  <DebugIpcRow key={entry.id} entry={entry} locale={locale} />
                ))}
              </DebugNetworkSubsection>
            ) : null}

            {generalIpcEvents.length ? (
              <DebugNetworkSubsection title={t('debug.sections.ipcCalls')}>
                {generalIpcEvents.map((entry) => (
                  <DebugIpcRow key={entry.id} entry={entry} locale={locale} />
                ))}
              </DebugNetworkSubsection>
            ) : null}

            {backgroundTasks.length ? (
              <DebugNetworkSubsection title={t('debug.sections.backgroundTasks')}>
                {backgroundTasks.map((task) => (
                  <DebugConsoleRow
                    key={task.id}
                    primary={`task ${task.command}`}
                    meta={`pid ${task.pid}${!task.ports.isEmpty ? ` · ${task.ports.join(',')}` : ''}`}
                    detail={task.cwd}
                  />
                ))}
              </DebugNetworkSubsection>
            ) : null}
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
        ) : memoryPayload ? (
          <DebugJsonBlock value={memoryPayload} />
        ) : (
          <DebugEmptyLine />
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
        {!consoleEntriesVisible.length ? (
          <DebugEmptyLine />
        ) : (
          <div className={styles.consoleList}>
            {consoleEntriesVisible.map((entry) => (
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
        {!logRecordsVisible.length ? (
          <DebugEmptyLine />
        ) : (
          <div className={styles.consoleList}>
            {logRecordsVisible.map((entry) => (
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
