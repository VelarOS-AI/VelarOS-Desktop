import { type ReactElement, useCallback, useState } from 'react'
import {
  CheckCircleIcon,
  ClockIcon,
  SpinnerGapIcon,
  StopCircleIcon,
  StopIcon,
  XCircleIcon,
} from '@phosphor-icons/react'

import { AppError } from '@velaros/core/error'
import { Result } from '@velaros/core/result'
import { IconButton } from '@velaros/ui/primitives/buttons/IconButton'
import { ToolDisclosureCard } from '@velaros/ui/product/layout/ToolDisclosureCard'

import type { ChatWorkerThread } from '@hooks/chat'
import { useQueuedLiveStatusText } from '@hooks/chat/conversation/useQueuedLiveStatusText'
import { formatWorkerThreadDisplayName } from '@utils/chat/workerThreadDisplay.utils'
import { StyleUtils } from '@utils/style/style.utils'
import { useI18n } from '@/i18n'
import { rendererIpc } from '@/ipc'

import {
  formatWorkerThreadTarget,
  getWorkerThreadStatusLabel,
  getWorkerThreadSummaryText,
  isWorkerThreadActive,
  resolveWorkerThreadLayoutKind,
} from './workerThreadPresentation.pure'
import { WorkerThreadThreadBody } from './WorkerThreadThreadBody'

import styles from '@/styles/components/chat/ChatWindow.module.css'

const cx = StyleUtils.bindCx(styles)
const log = Log.tag('worker-thread-panel')
const InlineWorkerThreadDetailsEnabled = false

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
    } catch (error) {
      log.debug('停止 worker thread 失败，等待状态事件修正最终状态', {
        error: String(error),
        sessionId,
        threadId: thread.threadId,
      })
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
      onClick={(event) => {
        event.preventDefault()
        event.stopPropagation()
        void handleAbort()
      }}
    >
      <StopIcon size={14} />
    </IconButton>
  )
}

function renderWorkerThreadStatusIcon(
  thread: ChatWorkerThread,
  statusLabel: string
): ReactElement {
  const isWaitingForUser =
    thread.status === 'awaiting_confirmation' || thread.status === 'awaiting_input'
  const statusIconClassName = cx(
    'workerThreadStatusIcon',
    isWorkerThreadActive(thread) && !isWaitingForUser && 'workerThreadStatusIconRunning',
    thread.status === 'completed' && 'workerThreadStatusIconCompleted',
    (thread.status === 'failed' || thread.status === 'aborted') && 'workerThreadStatusIconFailed',
    isWaitingForUser && 'workerThreadStatusIconWaiting'
  )
  const iconProps = {
    size: 14,
    weight: 'bold' as const,
    className: statusIconClassName,
    'aria-label': statusLabel,
  }

  switch (thread.status) {
    case 'completed':
      return <CheckCircleIcon {...iconProps} />
    case 'failed':
      return <XCircleIcon {...iconProps} />
    case 'aborted':
      return <StopCircleIcon {...iconProps} />
    case 'awaiting_confirmation':
    case 'awaiting_input':
      return <ClockIcon {...iconProps} />
    default:
      return <SpinnerGapIcon {...iconProps} />
  }
}

function WorkerThreadSummarySubtitle({ thread }: { thread: ChatWorkerThread }): ReactElement {
  const { t } = useI18n()
  const threadIsActive = isWorkerThreadActive(thread)
  const summaryText = getWorkerThreadSummaryText(thread, t)
  const resetKey = `${thread.threadId}:${thread.startedAt ?? ''}`
  const displayedSummaryText = useQueuedLiveStatusText(summaryText, threadIsActive, resetKey)

  return (
    <div className={styles.workerThreadSummaryText}>
      <span>{displayedSummaryText ?? summaryText}</span>
    </div>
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
  const [expandedCompletedThreadIds, setExpandedCompletedThreadIds] = useState<Set<string>>(
    () => new Set()
  )

  const handleWorkerThreadOpenChange = useCallback(
    (thread: ChatWorkerThread, displayThreadId: string, open: boolean): void => {
      if (isWorkerThreadActive(thread)) {
        if (open) onOpenThread?.(thread.threadId)
        return
      }

      setExpandedCompletedThreadIds((current) => {
        const next = new Set(current)

        if (open) {
          next.add(displayThreadId)
        } else {
          next.delete(displayThreadId)
        }

        return next
      })
    },
    [onOpenThread]
  )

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
            const displayThreadId = thread.activationId || thread.threadId
            const targetLabel = formatWorkerThreadTarget(thread)
            const targetText = thread.title?.trim() || targetLabel
            const displayName = formatWorkerThreadDisplayName(thread, index, t)
            const statusLabel = getWorkerThreadStatusLabel(thread, t)
            const threadIsActive = isWorkerThreadActive(thread)
            const threadIsOpen =
              !threadIsActive && expandedCompletedThreadIds.has(displayThreadId)
            const activityLabel = targetText
              ? t('chat.workerThreadActivityLabelWithMeta', {
                  name: displayName,
                  status: statusLabel,
                  meta: targetText,
                })
              : t('chat.workerThreadActivityLabel', {
                  name: displayName,
                  status: statusLabel,
                })
            const isSelected = selectedThreadId === thread.threadId

            return (
              <ToolDisclosureCard
                key={displayThreadId}
                className={cx(
                  'workerThreadSummaryCard',
                  isSelected && 'workerThreadSummaryCardSelected'
                )}
                statusTone="neutral"
                statusIcon={renderWorkerThreadStatusIcon(thread, statusLabel)}
                title={
                  <div className={styles.workerThreadTitleGroup} title={activityLabel}>
                    <div className={styles.workerThreadTitle}>{displayName}</div>
                    {targetText ? (
                      <span className={styles.workerThreadTarget}>{targetText}</span>
                    ) : null}
                  </div>
                }
                meta={
                  threadIsActive ? (
                    <WorkerThreadStopButton
                      sessionId={sessionId}
                      thread={thread}
                    />
                  ) : undefined
                }
                subtitle={<WorkerThreadSummarySubtitle thread={thread} />}
                open={InlineWorkerThreadDetailsEnabled && threadIsOpen}
                showCaret={InlineWorkerThreadDetailsEnabled && !threadIsActive}
                onOpenChange={
                  InlineWorkerThreadDetailsEnabled && !threadIsActive
                    ? (open) => handleWorkerThreadOpenChange(thread, displayThreadId, open)
                    : undefined
                }
                onClick={() => {
                  onOpenThread?.(thread.threadId)
                }}
                contentMaxHeight={variant === 'side' ? 360 : 420}
              >
                {InlineWorkerThreadDetailsEnabled && threadIsOpen ? (
                  <WorkerThreadThreadBody
                    sessionId={sessionId}
                    thread={thread}
                    shouldScrollThreadBody={false}
                    showGuidanceInput={false}
                    t={t}
                  />
                ) : null}
              </ToolDisclosureCard>
            )
          })}
        </div>
      </div>
    </section>
  )
}
