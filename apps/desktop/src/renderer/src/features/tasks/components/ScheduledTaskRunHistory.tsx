import { type ReactElement, useEffect, useState } from 'react'
import { CheckCircleIcon, ProhibitIcon, WarningCircleIcon } from '@phosphor-icons/react'
import { isEmpty } from '@velaros-ai/core'
import { StyleUtils } from '@velaros-ai/ui'
import { Spin } from '@velaros-ai/ui/primitives/display/Spin'

import type { ScheduledTaskRun } from '@velaros/ipc'
import { type ScheduledTaskRunStatus } from '@velaros/ipc'

import { useI18n } from '@/i18n'

import { formatTaskRunExecutionDuration } from '../models/runHistoryPresentation'
import { formatTimestamp } from '../models/scheduleFormat'

import styles from '@/styles/features/tasks/TasksPage.module.css'

const cx = StyleUtils.bindCx(styles)

const RunStatusIcon: Record<ScheduledTaskRunStatus, typeof CheckCircleIcon> = {
  success: CheckCircleIcon,
  failed: WarningCircleIcon,
  skipped: ProhibitIcon,
}

interface ScheduledTaskRunHistoryProps {
  taskId: string
  listRuns: (taskId: string, limit?: number) => Promise<ScheduledTaskRun[]>
  selectedRunId?: Nullable<string>
  onOpenReplay: (run: ScheduledTaskRun) => void
}

export function ScheduledTaskRunHistory({
  taskId,
  listRuns,
  selectedRunId,
  onOpenReplay,
}: ScheduledTaskRunHistoryProps): ReactElement {
  const { t } = useI18n()
  const [runs, setRuns] = useState<ScheduledTaskRun[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let active = true
    setLoading(true)
    void listRuns(taskId, 10).then((result) => {
      if (!active) return
      setRuns(result)
      setLoading(false)
    })
    return () => {
      active = false
    }
  }, [taskId, listRuns])

  const statusLabel = (status: ScheduledTaskRunStatus): string =>
    t(`tasksPage.runStatus.${status}` as Parameters<typeof t>[0])

  if (loading)
    return (
      <div className={cx('runHistory')}>
        <div className={cx('loadingRow')}>
          <Spin spinning />
        </div>
      </div>
    )

  if (isEmpty(runs))
    return (
      <div className={cx('runHistory')}>
        <span className={cx('sectionDescription')}>{t('tasksPage.noRuns')}</span>
      </div>
    )

  return (
    <div className={cx('runHistory')}>
      {runs.map((run) => {
        const detail = run.detail ?? ''
        const startedAtLabel = formatTimestamp(run.startedAt)
        const duration = formatTaskRunExecutionDuration(
          run.startedAt,
          run.finishedAt,
          Date.now(),
          t
        )
        const durationLabel = t('tasksPage.runExecutionDuration', { duration })
        const StatusIcon = RunStatusIcon[run.status]
        const replayLabel = detail
          ? `${statusLabel(run.status)} · ${startedAtLabel} · ${durationLabel} · ${detail}`
          : `${statusLabel(run.status)} · ${startedAtLabel} · ${durationLabel}`
        return (
          <button
            key={run.id}
            type="button"
            className={cx('runRow', 'runRowClickable', selectedRunId === run.id && 'runRowActive')}
            title={t('tasksPage.runReplayOpen')}
            aria-label={replayLabel}
            onClick={() => onOpenReplay(run)}
          >
            <span
              className={cx('runHistoryStatusIcon')}
              data-status={run.status}
              aria-hidden="true"
            >
              <StatusIcon size={15} weight="regular" />
            </span>
            <span>{startedAtLabel}</span>
            <span className={cx('runDuration')}>{durationLabel}</span>
            <span className={cx('runDetail')} title={detail}>
              {detail}
            </span>
          </button>
        )
      })}
    </div>
  )
}
