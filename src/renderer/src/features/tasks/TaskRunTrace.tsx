/** 只在选中的运行上读取聊天追踪，复用回合增量游标和支线选择。 */
import { type ReactElement, useEffect, useState } from 'react'
import { ArrowClockwiseIcon } from '@phosphor-icons/react/dist/csr/ArrowClockwise'
import type { ChatDebugTurn, ScheduledTaskRun } from '@velaros/ipc'

import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'
import { Select } from '@velaros-ai/ui/primitives/forms/Select'
import { ToolDisclosureCard } from '@velaros-ai/ui/product/layout/ToolDisclosureCard'

import { scheduledTaskSessionId } from '@shared/ScheduledTaskSchedule'

import { ChatDebugTurnBody } from '@/components/debug/panel/ChatDebugTurnBody'
import { useDebugTurnDetail } from '@/hooks/debug/useDebugTurnDetail'
import { useDebugTurnTrace } from '@/hooks/debug/useDebugTurnTrace'
import { useTimerScope } from '@/hooks/ui/useTimerScope'
import { useI18n } from '@/i18n/core/I18nContext'
import { debugTraceBranchOptions, debugTurnTone } from '@/utils/debug/debugTurns'

import styles from '@/styles/pages/TasksPage.module.css'

const RefreshMs = 3000
const RootBranch = '__root__'

export function TaskRunTrace({ run }: { run: ScheduledTaskRun }): ReactElement {
  const { t } = useI18n()
  const sessionId = scheduledTaskSessionId(run.id)
  const [branch, setBranch] = useState<Nullable<string>>(null)
  const [tick, setTick] = useState(0)
  const timers = useTimerScope('TaskRunTrace')
  const running = run.status === 'running'
  const { page, branches, loading, error, reload } = useDebugTurnTrace({
    open: true,
    sessionId,
    branch,
    contextId: null,
    revision: `${run.status}:${tick}`,
  })
  // 静默会话没有聊天流。只在运行中、上次读取完毕且面板可见时刷新。
  useEffect(() => {
    if (!running || loading) return
    const timer = timers.every(RefreshMs, () => {
      if (!document.hidden) setTick((value) => value + 1)
    })
    return () => {
      timer.cancel()
    }
  }, [running, loading, timers])
  const turns = page?.turns ?? []
  const options = debugTraceBranchOptions(branches, branch, t)
  return (
    <section className={styles.trace}>
      <div className={styles.traceHeader}>
        <h3>{t('tasksPage.process')}</h3>
        {options.length > 0 && (
          <Select
            size="xs"
            value={branch ?? RootBranch}
            options={[{ value: RootBranch, label: t('debug.turns.branchRoot') }, ...options]}
            onChange={(value) => setBranch(value === RootBranch ? null : value)}
          />
        )}
        <IconButton size="icon-sm" label={t('common.refresh')} disabled={loading} onClick={reload}>
          <ArrowClockwiseIcon size={15} />
        </IconButton>
      </div>
      {error && (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      )}
      {!error && turns.length === 0 && (
        <p className={styles.note}>
          {t(
            loading
              ? 'common.loading'
              : running
                ? 'tasksPage.runStatus.running'
                : 'debug.turns.empty'
          )}
        </p>
      )}
      {page?.contextId &&
        turns
          .toReversed()
          .map((turn) => (
            <RunTurn
              key={`${page.sessionId}:${turn.turnId}`}
              turn={turn}
              sessionId={sessionId}
              contextId={page.contextId!}
              branch={branch}
              onOpenBranch={setBranch}
              running={running}
            />
          ))}
    </section>
  )
}

interface TurnProps {
  turn: ChatDebugTurn
  sessionId: string
  contextId: string
  branch: Nullable<string>
  onOpenBranch(id: string): void
  running: boolean
}

function RunTurn(props: TurnProps): ReactElement {
  const { t } = useI18n()
  const { turn, onOpenBranch, running } = props
  const [open, setOpen] = useState(false)
  const calls = turn.executions.flatMap((entry) => entry.calls)
  const truncated =
    turn.executions.some((entry) => entry.sourceTruncated) || calls.some((call) => call.truncated)
  const summary =
    turn.error ||
    turn.executions.find((entry) => entry.failure)?.failure?.message ||
    calls.map((call) => call.operation).join(' · ') ||
    turn.agents[0]?.task ||
    turn.message ||
    (turn.done ? t('debug.turns.done') : turn.model)
  const tone = debugTurnTone(turn)
  return (
    <ToolDisclosureCard
      open={open}
      onOpenChange={setOpen}
      statusTone={tone}
      title={t('debug.turns.title', { turn: turn.turn })}
      subtitle={summary && <span className={styles.turnSummary}>{summary}</span>}
      meta={running && tone === 'running' ? t('tasksPage.runStatus.running') : undefined}
    >
      {open &&
        (truncated && !running ? (
          <FullTurn {...props} />
        ) : (
          <ChatDebugTurnBody turn={turn} onOpenBranch={onOpenBranch} executionOnly />
        ))}
    </ToolDisclosureCard>
  )
}

function FullTurn({ sessionId, contextId, branch, turn, onOpenBranch }: TurnProps): ReactElement {
  const { t } = useI18n()
  const detail = useDebugTurnDetail(sessionId, contextId, branch, turn.sequence)
  return detail.turn ? (
    <ChatDebugTurnBody turn={detail.turn} onOpenBranch={onOpenBranch} executionOnly />
  ) : (
    <p className={styles.note}>{detail.error ?? t('common.loading')}</p>
  )
}
