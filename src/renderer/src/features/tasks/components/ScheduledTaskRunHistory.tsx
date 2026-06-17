import { type ReactElement, useEffect, useState } from 'react'

import type { ScheduledTaskRun, ScheduledTaskRunStatus } from '@velaros/core/types'
import { Badge } from '@velaros/ui/primitives/display/Badge'
import { Spin } from '@velaros/ui/primitives/display/Spin'

import { StyleUtils } from '@utils/style/style.utils'
import { useI18n } from '@/i18n'

import { formatTimestamp } from '../models/scheduleFormat'

import styles from '@/styles/features/tasks/TasksPage.module.css'

const cx = StyleUtils.bindCx(styles)

const StatusTone: Record<ScheduledTaskRunStatus, 'default' | 'outline' | 'destructive'> = {
  success: 'default',
  skipped: 'outline',
  failed: 'destructive',
}

interface ScheduledTaskRunHistoryProps {
  taskId: string
  listRuns: (taskId: string, limit?: number) => Promise<ScheduledTaskRun[]>
}

export function ScheduledTaskRunHistory({
  taskId,
  listRuns,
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

  if (loading) return (
      <div className={cx('runHistory')}>
        <div className={cx('loadingRow')}>
          <Spin spinning />
        </div>
      </div>
    )

  if (runs.isEmpty) return (
      <div className={cx('runHistory')}>
        <span className={cx('sectionDescription')}>{t('tasksPage.noRuns')}</span>
      </div>
    )

  return (
    <div className={cx('runHistory')}>
      {runs.map((run) => {
        const detail = run.detail ?? ''
        return (
          <div key={run.id} className={cx('runRow')}>
            <Badge variant={StatusTone[run.status]}>{statusLabel(run.status)}</Badge>
            <span>{formatTimestamp(run.startedAt)}</span>
            <span className={cx('runDetail')} title={detail}>
              {detail}
            </span>
          </div>
        )
      })}
    </div>
  )
}
