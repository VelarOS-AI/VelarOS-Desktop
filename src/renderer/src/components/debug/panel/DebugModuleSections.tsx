import { Paragraph } from '@velaros/ui/primitives/display/Paragraph'
import { ScrollArea } from '@velaros/ui/primitives/layout/ScrollArea'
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
  useDebugConsoleEntries,
  useDebugIpcTrace,
  useDebugLogRecords,
  useDebugMemoryDiagnostics,
  useDebugNetworkTrace,
  type DebugSessionSnapshot,
} from '@hooks/debug'
import type { DebugModuleId } from '@hooks/debug/debugPanelStore'
import { useDebugPanelStore } from '@hooks/debug/debugPanelStore'
import { formatTraceTimestamp, getTraceEventMeta } from '@utils/chat/chatTrace.utils'
import { useI18n } from '@/i18n'

import { buildContextItems } from '../builders/ChatDebugContextBuilders'
import { buildExecutionItems } from '../builders/ChatDebugExecutionBuilders'
import { buildModelContextItems } from '../builders/ChatDebugModelContextBuilders'
import { buildContextViewItem } from '../builders/ChatDebugContextViewBuilders'
import { ContextOSTabPanel } from '../context/ContextOSTabPanel'
import { buildToolItems } from '../builders/ChatDebugToolBuilders'

import { isToolRelatedIpcChannel } from '@hooks/debug/debugIpcChannels.utils'

import { ChatDebugPromptSection } from './ChatDebugPromptSection'
import { ChatDebugTimeline } from './ChatDebugTimeline'
import { DebugConsoleRow } from './DebugConsoleRow'
import { DebugIpcRow } from './DebugIpcRow'
import { DebugJsonBlock } from './DebugJsonBlock'
import { DebugNetworkRow } from './DebugNetworkRow'
import { DebugPanelTabBar, type DebugPanelTabDefinition } from './DebugPanelTabBar'

import styles from '@/styles/components/debug/panel/DebugPanelShell.module.css'

const MAX_DEBUG_LIST_ITEMS = 50

const DEBUG_MODULE_ORDER: DebugModuleId[] = [
  'runtime',
  'prompt',
  'execution',
  'context',
  'tools',
  'trace',
  'ipc',
  'requests',
  'memory',
  'console',
  'logs',
]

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

function buildContextOsTimelineItems(
  turnContexts: ChatTurnContextSnapshot[],
  locale: ReturnType<typeof useI18n>['locale'],
  lastContextUsageEstimate: LooseOptional<ChatRuntimeContextUsageEstimate>,
  contextView: LooseOptional<ChatSessionContextView>,
  contextViews: ChatSessionContextView[],
  onRestoreContextView?: DebugModuleSectionsProps['onRestoreContextView']
) {
  return [
    ...(contextView
      ? [
          buildContextViewItem(
            contextView,
            locale,
            contextViews,
            onRestoreContextView,
            contextView.id
          ),
        ]
      : []),
    ...buildContextItems(turnContexts, locale),
    ...buildModelContextItems(turnContexts, locale, lastContextUsageEstimate),
  ]
}

function countContextOsTabItems(
  turnContexts: ChatTurnContextSnapshot[],
  locale: ReturnType<typeof useI18n>['locale'],
  lastContextUsageEstimate: LooseOptional<ChatRuntimeContextUsageEstimate>,
  contextView: LooseOptional<ChatSessionContextView>,
  contextViews: ChatSessionContextView[],
  retrievalIndexDiagnostics: LooseOptional<ChatContextRetrievalIndexDiagnostics>,
  activeContextGovernanceReport: LooseOptional<ActiveContextGovernanceReport>,
  onRestoreContextView?: DebugModuleSectionsProps['onRestoreContextView']
): number {
  const timelineCount = buildContextOsTimelineItems(
    turnContexts,
    locale,
    lastContextUsageEstimate,
    contextView,
    contextViews,
    onRestoreContextView
  ).length

  const hasLiveState = !!retrievalIndexDiagnostics || !!activeContextGovernanceReport
  return timelineCount + (hasLiveState ? 1 : 0)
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
  const { activeModule, setActiveModule } = useDebugPanelStore()

  const networkEntries = useDebugNetworkTrace(collectorsEnabled, sessionId)
  const ipcEvents = useDebugIpcTrace(collectorsEnabled, sessionId)
  const memoryDiagnostics = useDebugMemoryDiagnostics(collectorsEnabled && activeModule === 'memory')
  const consoleEntries = useDebugConsoleEntries(collectorsEnabled)
  const logRecords = useDebugLogRecords(collectorsEnabled)

  const executionItems = useMemo(
    () =>
      activeModule === 'execution'
        ? buildExecutionItems(snapshot.executionGraph, locale)
        : [],
    [activeModule, locale, snapshot.executionGraph]
  )

  const toolItems = useMemo(
    () => (activeModule === 'tools' ? buildToolItems(snapshot.trace, locale) : []),
    [activeModule, locale, snapshot.trace]
  )

  const contextOsTimelineItems = useMemo(
    () =>
      activeModule === 'context'
        ? buildContextOsTimelineItems(
            snapshot.turnContexts,
            locale,
            lastContextUsageEstimate,
            contextView,
            contextViews,
            onRestoreContextView
          )
        : [],
    [
      activeModule,
      contextView,
      contextViews,
      lastContextUsageEstimate,
      locale,
      onRestoreContextView,
      snapshot.turnContexts,
    ]
  )

  const runtimePayload = useMemo(
    () =>
      activeModule === 'runtime'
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
    [activeModule, snapshot]
  )

  const traceItems = useMemo(() => {
    if (activeModule !== 'trace') return []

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
  }, [activeModule, locale, snapshot.trace])

  const memoryPayload = useMemo(
    () =>
      activeModule === 'memory'
        ? {
            autoMemoryEnabled: snapshot.autoMemoryEnabled,
            evidenceLedger: snapshot.runtime.evidenceLedger,
            lastContextUsageEstimate: snapshot.runtime.lastContextUsageEstimate,
            memoryDiagnostics,
          }
        : null,
    [activeModule, memoryDiagnostics, snapshot]
  )

  const networkEntriesNewestFirst = useMemo(
    () =>
      activeModule === 'requests'
        ? networkEntries.slice().reverse().slice(0, MAX_DEBUG_LIST_ITEMS)
        : [],
    [activeModule, networkEntries]
  )

  const ipcEventsNewestFirst = useMemo(
    () =>
      activeModule === 'ipc' ? ipcEvents.slice().reverse().slice(0, MAX_DEBUG_LIST_ITEMS) : [],
    [activeModule, ipcEvents]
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
      activeModule === 'console'
        ? consoleEntries
            .slice()
            .reverse()
            .slice(0, MAX_DEBUG_LIST_ITEMS)
        : [],
    [activeModule, consoleEntries]
  )

  const logRecordsVisible = useMemo(
    () =>
      activeModule === 'logs'
        ? logRecords
            .slice()
            .reverse()
            .slice(0, MAX_DEBUG_LIST_ITEMS)
        : [],
    [activeModule, logRecords]
  )

  const tabDefinitions = useMemo((): DebugPanelTabDefinition[] => {
    const sectionLabel = (moduleId: DebugModuleId): string => {
      switch (moduleId) {
        case 'runtime':
          return t('debug.sections.runtime')
        case 'prompt':
          return t('debug.sections.prompt')
        case 'execution':
          return t('debug.sections.execution')
        case 'context':
          return t('debug.sections.context')
        case 'tools':
          return t('debug.sections.tools')
        case 'trace':
          return t('debug.sections.trace')
        case 'ipc':
          return t('debug.sections.ipc')
        case 'requests':
          return t('debug.sections.requests')
        case 'memory':
          return t('debug.sections.memory')
        case 'console':
          return t('debug.sections.console')
        case 'logs':
          return t('debug.sections.logs')
      }
    }

    const badgeCounts: Record<DebugModuleId, number> = {
      runtime: snapshot.isStreaming ? 1 : 0,
      prompt: snapshot.latestTurnContext?.systemPrompt ? 1 : 0,
      execution: snapshot.executionTaskCount,
      context: countContextOsTabItems(
        snapshot.turnContexts,
        locale,
        lastContextUsageEstimate,
        contextView,
        contextViews,
        retrievalIndexDiagnostics,
        activeContextGovernanceReport,
        onRestoreContextView
      ),
      tools: buildToolItems(snapshot.trace, locale).length,
      trace: Math.min(snapshot.trace.length, MAX_DEBUG_LIST_ITEMS),
      ipc: ipcEvents.length,
      requests: networkEntries.length,
      memory: snapshot.memoryEvidenceCount,
      console: consoleEntries.length,
      logs: logRecords.length,
    }

    return DEBUG_MODULE_ORDER.map((moduleId) => ({
      id: moduleId,
      label: sectionLabel(moduleId),
      badgeCount: badgeCounts[moduleId],
    }))
  }, [
    activeContextGovernanceReport,
    consoleEntries.length,
    contextView,
    contextViews,
    ipcEvents.length,
    lastContextUsageEstimate,
    locale,
    logRecords.length,
    networkEntries.length,
    onApplyGovernanceDecision,
    onRestoreContextView,
    pendingGovernanceSuggestionIds,
    retrievalIndexDiagnostics,
    snapshot,
    t,
  ])

  const activeTabPanel = useMemo((): ReactElement => {
    switch (activeModule) {
      case 'runtime':
        return runtimePayload ? <DebugJsonBlock value={runtimePayload} /> : <DebugEmptyLine />
      case 'prompt':
        return <ChatDebugPromptSection snapshot={snapshot.latestTurnContext} />
      case 'execution':
        return <ChatDebugTimeline items={executionItems} />
      case 'context':
        return (
          <ContextOSTabPanel
            timelineItems={contextOsTimelineItems}
            retrievalIndexDiagnostics={retrievalIndexDiagnostics}
            activeContextGovernanceReport={activeContextGovernanceReport}
            pendingGovernanceSuggestionIds={pendingGovernanceSuggestionIds}
            onApplyGovernanceDecision={onApplyGovernanceDecision}
          />
        )
      case 'tools':
        return <ChatDebugTimeline items={toolItems} />
      case 'trace':
        return !traceItems.length ? <DebugEmptyLine /> : <ChatDebugTimeline items={traceItems} />
      case 'ipc':
        return !ipcEvents.length ? (
          <DebugEmptyLine />
        ) : (
          <div className={styles.consoleList}>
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
          </div>
        )
      case 'requests':
        return !networkEntries.length ? (
          <DebugEmptyLine />
        ) : (
          <div className={styles.consoleList}>
            {networkEntriesNewestFirst.map((entry) => (
              <DebugNetworkRow key={entry.id} entry={entry} locale={locale} />
            ))}
          </div>
        )
      case 'memory':
        return !snapshot.memoryEvidenceCount &&
          !snapshot.autoMemoryEnabled &&
          !memoryDiagnostics ? (
          <DebugEmptyLine />
        ) : memoryPayload ? (
          <DebugJsonBlock value={memoryPayload} />
        ) : (
          <DebugEmptyLine />
        )
      case 'console':
        return !consoleEntriesVisible.length ? (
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
        )
      case 'logs':
        return !logRecordsVisible.length ? (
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
        )
    }
  }, [
    activeModule,
    consoleEntriesVisible,
    contextOsTimelineItems,
    activeContextGovernanceReport,
    onApplyGovernanceDecision,
    pendingGovernanceSuggestionIds,
    retrievalIndexDiagnostics,
    executionItems,
    generalIpcEvents,
    ipcEvents.length,
    locale,
    logRecordsVisible,
    memoryDiagnostics,
    memoryPayload,
    networkEntries.length,
    networkEntriesNewestFirst,
    runtimePayload,
    snapshot,
    t,
    toolIpcEvents,
    toolItems,
    traceItems,
  ])

  return (
    <div className={styles.tabLayout}>
      <DebugPanelTabBar
        tabs={tabDefinitions}
        activeTab={activeModule}
        onTabChange={setActiveModule}
      />
      <ScrollArea className={styles.tabContentScroll}>
        <div
          className={styles.tabContent}
          role="tabpanel"
          id={`debug-tabpanel-${activeModule}`}
          aria-labelledby={`debug-tab-${activeModule}`}
        >
          <div className={styles.tabPanel}>{activeTabPanel}</div>
        </div>
      </ScrollArea>
    </div>
  )
}
