import type { ReactElement } from 'react'

import { Paragraph } from '@velaros-ai/ui/primitives/display/Paragraph'
import { Select } from '@velaros-ai/ui/primitives/forms/Select'
import { ScrollArea } from '@velaros-ai/ui/primitives/layout/ScrollArea'
import { isEmpty } from '@velaros-ai/velaros/core'

import type { DebugModuleId } from '@/hooks/debug/debugPanelStore'
import type { DebugIpcTapEvent } from '@/hooks/debug/debugTraceTypes'
import { useI18n } from '@/i18n/core/I18nContext'
import { type MessageKey } from '@/i18n/messages/index'
import { formatTraceTimestamp } from '@/utils/chat/chatTrace.utils'
import { type RuntimeInspectionConsoleEntry } from '@/utils/debug/runtimeInspectionBuffer'

import { ChatDebugTurns, type ChatDebugTurnTrace } from './ChatDebugTurns'
import { DebugConsoleRow } from './DebugConsoleRow'
import { DebugEvaluationPanel } from './DebugEvaluationPanel'
import { DebugIpcRow } from './DebugIpcRow'
import { DebugPanelTabBar, type DebugPanelTabDefinition } from './DebugPanelTabBar'

import styles from '@/styles/components/debug/panel/DebugPanelShell.module.css'

/** 分区按这张表的顺序排在标签栏上。 */
const DebugModuleLabels: Record<DebugModuleId, MessageKey> = {
  evaluation: 'debug.sections.evaluation',
  turns: 'debug.sections.turns',
  ipc: 'debug.sections.ipc',
  console: 'debug.sections.console',
}

interface DebugModuleSectionsProps {
  activeModule: DebugModuleId
  onActiveModuleChange: (moduleId: DebugModuleId) => void
  turnTrace: ChatDebugTurnTrace
  collected: {
    ipcEvents: DebugIpcTapEvent[]
    consoleEntries: RuntimeInspectionConsoleEntry[]
  }
}

function newestFirst<T>(entries: T[]): T[] {
  return [...entries].reverse()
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
  turnTrace,
  collected,
}: {
  moduleId: DebugModuleId
  turnTrace: ChatDebugTurnTrace
  collected: DebugModuleSectionsProps['collected']
}): ReactElement {
  const { t, locale } = useI18n()

  switch (moduleId) {
    case 'evaluation':
      return (
        <DebugEvaluationPanel
          key={`${turnTrace.page?.contextId}:${turnTrace.page?.sessionId}`}
          trace={turnTrace}
        />
      )
    case 'turns':
      return <ChatDebugTurns trace={turnTrace} />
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
  }
}

export function DebugModuleSections({
  activeModule,
  onActiveModuleChange,
  turnTrace,
  collected,
}: DebugModuleSectionsProps): ReactElement {
  const { t, locale } = useI18n()

  const badgeCounts: Record<DebugModuleId, number> = {
    evaluation: new Set(turnTrace.page?.turns.map((turn) => turn.runId)).size,
    turns: turnTrace.page?.turns.length ?? 0,
    ipc: collected.ipcEvents.length,
    console: collected.consoleEntries.length,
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
            {(activeModule === 'turns' || activeModule === 'evaluation') &&
              turnTrace.contexts.length > 1 && (
                <Select
                  size="xs"
                  aria-label={t('debug.turns.contextSelection')}
                  value={turnTrace.contextId ?? '__current__'}
                  options={[
                    { value: '__current__', label: t('debug.turns.contextCurrent') },
                    ...turnTrace.contexts
                      .map((context, index) => ({
                        value: context.id,
                        label: t('debug.turns.contextEntry', {
                          number: index + 1,
                          time: new Intl.DateTimeFormat(locale, {
                            month: '2-digit',
                            day: '2-digit',
                            hour: '2-digit',
                            minute: '2-digit',
                          }).format(context.createdAt),
                        }),
                      }))
                      .reverse(),
                  ]}
                  onChange={(value) =>
                    turnTrace.setContextId(value === '__current__' ? null : value)
                  }
                />
              )}
            <DebugModulePanel
              moduleId={activeModule}

              turnTrace={turnTrace}
              collected={collected}
            />
          </div>
        </div>
      </ScrollArea>
    </div>
  )
}
