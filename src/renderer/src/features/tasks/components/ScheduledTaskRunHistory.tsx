import { type ReactElement, useEffect, useState } from 'react'

import type {
  ScheduledTaskRun,
  ScheduledTaskRunStatus,
  ScheduledTaskRunTranscript,
} from '@velaros/core/types'
import { Badge } from '@velaros/ui/primitives/display/Badge'
import { Spin } from '@velaros/ui/primitives/display/Spin'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@velaros/ui/primitives/overlays/Dialog'

import { AssistantMessageBubble } from '@components/chat/conversation/bubbles/AssistantMessageBubble'
import { UserMessageBubble } from '@components/chat/conversation/bubbles/UserMessageBubble'
import { StyleUtils } from '@utils/style/style.utils'
import { useI18n } from '@/i18n'
import { rendererIpc } from '@/ipc'

import { formatTimestamp } from '../models/scheduleFormat'
import { transcriptToReplayMessages } from '../models/transcriptReplay'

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

/** 回放对话：用既有聊天气泡组件渲染存档的运行 transcript。 */
function RunReplayDialog({
  runId,
  open,
  onOpenChange,
}: {
  runId: string
  open: boolean
  onOpenChange: (open: boolean) => void
}): ReactElement {
  const { t } = useI18n()
  const [loading, setLoading] = useState(true)
  const [transcript, setTranscript] = useState<Nullable<ScheduledTaskRunTranscript>>(null)

  useEffect(() => {
    if (!open) return
    let active = true
    setLoading(true)
    setTranscript(null)
    void rendererIpc.scheduler.loadScheduledTaskRunTranscript(runId).then((result) => {
      if (!active) return
      setTranscript(result.ok ? result.data : null)
      setLoading(false)
    })
    return () => {
      active = false
    }
  }, [open, runId])

  const replay = transcript ? transcriptToReplayMessages(transcript) : null
  const sessionId = `scheduled-run-${runId}`

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('tasksPage.runReplayTitle')}</DialogTitle>
        </DialogHeader>
        <div className={cx('runReplayBody')}>
          {loading ? (
            <div className={cx('loadingRow')}>
              <Spin spinning />
            </div>
          ) : !replay ? (
            <span className={cx('sectionDescription')}>{t('tasksPage.runReplayEmpty')}</span>
          ) : (
            <>
              <UserMessageBubble message={replay.userMessage} canRewindToMessage={false} />
              {replay.assistantMessage ? (
                <AssistantMessageBubble
                  message={replay.assistantMessage}
                  sessionId={sessionId}
                  canShowFileChangeSummary={false}
                />
              ) : (
                <span className={cx('sectionDescription')}>
                  {t('tasksPage.runReplayNoOutput')}
                </span>
              )}
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}

export function ScheduledTaskRunHistory({
  taskId,
  listRuns,
}: ScheduledTaskRunHistoryProps): ReactElement {
  const { t } = useI18n()
  const [runs, setRuns] = useState<ScheduledTaskRun[]>([])
  const [loading, setLoading] = useState(true)
  const [replayRunId, setReplayRunId] = useState<Nullable<string>>(null)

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
          <button
            key={run.id}
            type="button"
            className={cx('runRow', 'runRowClickable')}
            title={t('tasksPage.runReplayOpen')}
            onClick={() => setReplayRunId(run.id)}
          >
            <Badge variant={StatusTone[run.status]}>{statusLabel(run.status)}</Badge>
            <span>{formatTimestamp(run.startedAt)}</span>
            <span className={cx('runDetail')} title={detail}>
              {detail}
            </span>
          </button>
        )
      })}
      {isPresent(replayRunId) && (
        <RunReplayDialog
          runId={replayRunId}
          open
          onOpenChange={(next) => {
            if (!next) setReplayRunId(null)
          }}
        />
      )}
    </div>
  )
}
