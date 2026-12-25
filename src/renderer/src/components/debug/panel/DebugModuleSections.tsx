import { useState, type ReactElement } from 'react'

import { ArrowClockwiseIcon } from '@phosphor-icons/react/dist/csr/ArrowClockwise'
import { MagnifyingGlassIcon } from '@phosphor-icons/react/dist/csr/MagnifyingGlass'
import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'
import { Input } from '@velaros-ai/ui/primitives/forms/Input'
import { debugTraceBranchOptions } from '@/utils/debug/debugTurns'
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

function Logs({
  ipc,
  collected,
}: {
  ipc: boolean
  collected: DebugModuleSectionsProps['collected']
}): ReactElement {
  const { t, locale } = useI18n()
  const [text, setText] = useState('')
  const [issues, setIssues] = useState(false)
  const query = text.trim().toLowerCase()
  const data = ipc ? collected.ipcEvents : collected.consoleEntries
  const rows = data.filter((entry) => {
    if ('channel' in entry)
      return (
        (!issues || !entry.ok) &&
        (!query || [entry.channel, entry.error].some((v) => v?.toLowerCase().includes(query)))
      )
    return (
      (!issues || ['error', 'exception', 'warn'].includes(entry.level)) &&
      (!query || entry.message.toLowerCase().includes(query))
    )
  })
  const label = t(ipc ? 'debug.searchIpc' : 'debug.searchLogs')
  return (
    <>
      <div className={styles.filters}>
        <Input
          size="sm"
          type="search"
          value={text}
          aria-label={label}
          placeholder={label}
          onChange={(e) => setText(e.target.value)}
        />
        <button
          type="button"
          className={styles.filterToggle}
          aria-pressed={issues}
          onClick={() => setIssues(!issues)}
        >
          {t('debug.issuesOnly')}
        </button>
      </div>
      <div
        className={styles.consoleList}
        aria-label={ipc ? t('debug.sections.ipcCalls') : t('debug.sections.console')}
      >
        {isEmpty(rows) && (
          <div className={styles.empty}>
            <MagnifyingGlassIcon size={22} />
            {t(isEmpty(data) ? 'debug.emptyEvents' : 'debug.noResults')}
          </div>
        )}
        {newestFirst(rows).map((entry) =>
          'channel' in entry ? (
            <DebugIpcRow key={entry.id} entry={entry} locale={locale} />
          ) : (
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
          )
        )}
      </div>
    </>
  )
}

export function DebugModuleSections({
  activeModule,
  onActiveModuleChange,
  turnTrace,
  collected,
}: DebugModuleSectionsProps): ReactElement {
  const { t, locale } = useI18n()

  const [focus, setFocus] = useState<Nullable<{ scope: string; sequence: number }>>(null)
  const [selected, select] = useState<Nullable<{ scope: string; id: string }>>(null)
  const scope = JSON.stringify([
    turnTrace.rootSessionId,
    turnTrace.page?.contextId,
    turnTrace.branch,
  ])
  const openTrace = activeModule === 'turns' || activeModule === 'evaluation'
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
        onTabChange={(value) => {
          setFocus(null)
          onActiveModuleChange(value)
        }}
      />
      {openTrace && (
        <div className={styles.traceControls}>
          {turnTrace.contexts.length > 1 && (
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
              onChange={(value) => {
                setFocus(null)
                turnTrace.setContextId(value === '__current__' ? null : value)
              }}
            />
          )}
          <Select
            size="xs"
            aria-label={t('debug.turns.branchRoot')}
            value={turnTrace.branch ?? '__root__'}
            options={[
              { value: '__root__', label: t('debug.turns.branchRoot') },
              ...debugTraceBranchOptions(turnTrace.branches, turnTrace.branch, t),
            ]}
            disabled={!turnTrace.branch && isEmpty(turnTrace.branches)}
            onChange={(value) => {
              setFocus(null)
              turnTrace.setBranch(value === '__root__' ? null : value)
            }}
          />
          <IconButton
            label={t('debug.turns.reload')}
            size="icon-sm"
            disabled={turnTrace.loading}
            onClick={turnTrace.reload}
          >
            <ArrowClockwiseIcon size={15} />
          </IconButton>
        </div>
      )}
      <ScrollArea key={activeModule} className={styles.tabContentScroll}>
        <div
          className={styles.tabContent}
          role="tabpanel"
          id={`debug-tabpanel-${activeModule}`}
          aria-labelledby={`debug-tab-${activeModule}`}
        >
          <div className={styles.tabPanel}>
            {activeModule === 'evaluation' ? (
              <DebugEvaluationPanel
                key={scope}
                trace={turnTrace}
                selected={selected?.scope === scope ? selected.id : ''}
                setSelected={(id) => select({ scope, id })}
                onInspect={(sequence) => {
                  setFocus({ scope, sequence })
                  onActiveModuleChange('turns')
                }}
              />
            ) : activeModule === 'turns' ? (
              <ChatDebugTurns
                trace={turnTrace}
                focusSequence={focus?.scope === scope ? focus.sequence : null}
              />
            ) : (
              <Logs ipc={activeModule === 'ipc'} collected={collected} />
            )}
          </div>
        </div>
      </ScrollArea>
    </div>
  )
}
