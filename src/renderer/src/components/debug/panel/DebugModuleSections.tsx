import { useMemo, useState, type ReactElement } from 'react'

import { ArrowClockwiseIcon } from '@phosphor-icons/react/dist/csr/ArrowClockwise'
import { MagnifyingGlassIcon } from '@phosphor-icons/react/dist/csr/MagnifyingGlass'
import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'
import { Input } from '@velaros-ai/ui/primitives/forms/Input'
import { ChartBarIcon } from '@phosphor-icons/react/dist/csr/ChartBar'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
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
  const { groups, selected: selectedRun } = turnTrace
  const scope = selectedRun
  const [focus, setFocus] = useState<Nullable<{ scope: string; sequence: number }>>(null)
  const [comparisonScope, setComparisonScope] = useState<Nullable<string>>(null)
  const comparing = comparisonScope === turnTrace.rootSessionId && groups.size > 1
  const runOptions = useMemo(() => {
    const time = new Intl.DateTimeFormat(locale, {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
    const labels = new Map(
      debugTraceBranchOptions(turnTrace.branches, null, t).map((item) => [item.value, item.label])
    )
    return [...groups.values()].reverse().map((run) => ({
      value: run.key,
      label: [
        t('debug.eval.run', { number: run.number }),
        run.startedAt === null ? null : time.format(run.startedAt),
        run.branch ? labels.get(run.branch) : null,
      ]
        .filter(Boolean)
        .join(' · '),
    }))
  }, [groups, turnTrace.branches, locale, t])
  const selectRun = (id: string) => {
    turnTrace.selectRun(id)
    setFocus(null)
    setComparisonScope(null)
  }
  const openTrace = activeModule === 'turns' || activeModule === 'evaluation'
  const badgeCounts: Record<DebugModuleId, number> = {
    evaluation: groups.size,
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
          setComparisonScope(null)
          onActiveModuleChange(value)
        }}
      />
      {openTrace && (
        <div className={styles.traceControls}>
          {groups.size > 0 && !comparing && (
            <div className={styles.runPicker}>
              <label className="sr-only" htmlFor="debug-evaluation-run">
                {t('debug.eval.current')}
              </label>
              <Select
                id="debug-evaluation-run"
                size="xs"
                value={selectedRun}
                options={runOptions}
                onChange={selectRun}
                disabled={groups.size < 2}
              />
            </div>
          )}
          {activeModule === 'evaluation' && groups.size > 1 && (
            <Button
              size="sm"
              className={styles.compareButton}
              variant="ghost"
              aria-pressed={comparing}
              aria-label={t(comparing ? 'debug.runView' : 'debug.compare')}
              title={t(comparing ? 'debug.runView' : 'debug.compare')}
              onClick={() => setComparisonScope(comparing ? null : turnTrace.rootSessionId)}
            >
              <ChartBarIcon size={15} />
              <span>{t(comparing ? 'debug.runView' : 'debug.compare')}</span>
            </Button>
          )}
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
                key={turnTrace.rootSessionId}
                trace={turnTrace}
                selected={selectedRun}
                comparing={comparing}
                setSelected={selectRun}
                onInspect={(sequence) => {
                  setFocus({ scope, sequence })
                  onActiveModuleChange('turns')
                }}
              />
            ) : activeModule === 'turns' ? (
              <ChatDebugTurns
                key={scope}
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
