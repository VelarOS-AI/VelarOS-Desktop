import { type ReactElement, useCallback, useState } from 'react'
import { CaretRightIcon, StopIcon } from '@phosphor-icons/react'

import { AppError } from '@velaros/core/error'
import { Result } from '@velaros/core/result'
import { IconButton } from '@velaros/ui/primitives/buttons/IconButton'

import type { ChatWorkerThread } from '@hooks/chat'
import { formatWorkerThreadDisplayName } from '@utils/chat/workerThreadDisplay.utils'
import { StyleUtils } from '@utils/style/style.utils'
import { useI18n } from '@/i18n'
import { rendererIpc } from '@/ipc'

import {
  formatWorkerThreadKindMeta,
  formatWorkerThreadTarget,
  getWorkerThreadStatusLabel,
  getWorkerThreadSummaryLabel,
  getWorkerThreadSummaryText,
  isWorkerThreadActive,
  resolveWorkerThreadLayoutKind,
  resolveWorkerThreadSummaryTone,
} from './workerThreadPresentation.pure'

import styles from '@/styles/components/chat/ChatWindow.module.css'

const cx = StyleUtils.bindCx(styles)

export interface WorkerThreadPanelProps {
  threads: ChatWorkerThread[]
  sessionId: string
  variant?: 'default' | 'side'
  selectedThreadId?: LooseOptional<string>
  onOpenThread?: (threadId: string) => void
}

function WorkerThreadStopButton({
  sessionId,
  thread,
}: {
  sessionId: string
  thread: ChatWorkerThread
}): Nullable<ReactElement> {
  const { t } = useI18n()
  const [isAborting, setIsAborting] = useState(false)

  const handleAbort = useCallback(async (): Promise<void> => {
    if (isAborting) return

    setIsAborting(true)
    try {
      const response = Result.unwrap(
        await rendererIpc.chat.abortSubAgentWorker({
          sessionId,
          threadId: thread.threadId,
          reason: t('chat.workerThreadStopReason'),
        })
      )
      if (!response.aborted) {
        throw new AppError('VALIDATION', t('chat.workerThreadStopUnavailable'))
      }
    } catch {
      // Worker status events will reflect the final state; avoid noisy toasts on race.
    } finally {
      setIsAborting(false)
    }
  }, [isAborting, sessionId, t, thread.threadId])

  if (!isWorkerThreadActive(thread)) return null

  return (
    <IconButton
      className={styles.workerThreadStopButton}
      label={t('chat.workerThreadStop')}
      title={t('chat.workerThreadStop')}
      disabled={isAborting}
      onClick={() => {
        void handleAbort()
      }}
    >
      <StopIcon size={14} />
    </IconButton>
  )
}

export function WorkerThreadPanel({
  threads,
  sessionId,
  variant,
  selectedThreadId = null,
  onOpenThread,
}: WorkerThreadPanelProps): Nullable<ReactElement> {
  const { t } = useI18n()

  if (threads.length === 0) return null

  const layoutKind = resolveWorkerThreadLayoutKind(threads.length)
  const activeThreadIndex = threads.findIndex(isWorkerThreadActive)
  const focusThreadIndex = activeThreadIndex >= 0 ? activeThreadIndex : threads.length - 1
  const focusThread = threads[focusThreadIndex]!
  const focusThreadLabel = t('chat.workerThreadActivityLabel', {
    name: formatWorkerThreadDisplayName(focusThread, focusThreadIndex, t),
    status: getWorkerThreadStatusLabel(focusThread, t),
  })
  const groupLabel = t('chat.workerThreadsGroupLabel', {
    title: t('chat.workerThreadsGroupTitle'),
    count: threads.length,
    current: focusThreadLabel,
  })

  return (
    <section
      className={cx(
        'workerThreadPanel',
        variant === 'side' && 'workerThreadPanelSide',
        layoutKind === 'single' && 'workerThreadPanelSingle',
        layoutKind === 'two' && 'workerThreadPanelTwo',
        layoutKind === 'three' && 'workerThreadPanelThree',
        layoutKind === 'grid' && 'workerThreadPanelGrid'
      )}
      aria-label={groupLabel}
    >
      <div className={styles.workerThreadPanelViewport}>
        <div
          className={cx(
            'workerThreadSummaryGrid',
            layoutKind === 'single' && 'workerThreadSummaryGridSingle',
            layoutKind === 'two' && 'workerThreadSummaryGridTwo',
            layoutKind === 'three' && 'workerThreadSummaryGridThree',
            layoutKind === 'grid' && 'workerThreadSummaryGridGrid'
          )}
        >
          {threads.map((thread, index) => {
            const targetLabel = formatWorkerThreadTarget(thread)
            const kindMeta = formatWorkerThreadKindMeta(thread)
            const displayName = formatWorkerThreadDisplayName(thread, index, t)
            const statusLabel = getWorkerThreadStatusLabel(thread, t)
            const summaryLabel = getWorkerThreadSummaryLabel(thread, t)
            const summaryText = getWorkerThreadSummaryText(thread, t)
            const metaLabel = [thread.title, kindMeta, targetLabel]
              .filter((value): value is string => !!value)
              .join(' · ')
            const activityLabel = metaLabel
              ? t('chat.workerThreadActivityLabelWithMeta', {
                  name: displayName,
                  status: statusLabel,
                  meta: metaLabel,
                })
              : t('chat.workerThreadActivityLabel', {
                  name: displayName,
                  status: statusLabel,
                })
            const isSelected = selectedThreadId === thread.threadId

            return (
              <article
                key={thread.threadId}
                className={cx(
                  'workerThreadSummaryCard',
                  isWorkerThreadActive(thread) && 'workerThreadSummaryCardRunning'
                )}
                data-active={isSelected ? 'true' : 'false'}
                data-status={resolveWorkerThreadSummaryTone(thread)}
              >
                <button
                  type="button"
                  className={styles.workerThreadSummaryCardButton}
                  aria-label={activityLabel}
                  title={activityLabel}
                  onClick={() => onOpenThread?.(thread.threadId)}
                >
                  <div className={styles.workerThreadSummaryHeader}>
                    <div className={styles.workerThreadTitleGroup}>
                      <div className={styles.workerThreadTitle}>{displayName}</div>
                      {metaLabel ? (
                        <div className={styles.workerThreadMeta}>{metaLabel}</div>
                      ) : null}
                    </div>
                    <span
                      className={cx(
                        'workerThreadStatus',
                        thread.status === 'completed' && 'workerThreadStatusCompleted',
                        (thread.status === 'failed' || thread.status === 'aborted') &&
                          'workerThreadStatusFailed'
                      )}
                    >
                      {statusLabel}
                    </span>
                  </div>
                  <div className={styles.workerThreadSummaryText}>
                    <span className={styles.workerThreadSummaryLabel}>{summaryLabel}</span>
                    <span>{summaryText}</span>
                  </div>
                  <div className={styles.workerThreadSummaryFooter}>
                    <span>{targetLabel || kindMeta || t('chat.workerThreadsTitle')}</span>
                    <CaretRightIcon size={14} aria-hidden="true" />
                  </div>
                </button>
                <div className={styles.workerThreadSummaryActions}>
                  <WorkerThreadStopButton sessionId={sessionId} thread={thread} />
                </div>
              </article>
            )
          })}
        </div>
      </div>
    </section>
  )
}
