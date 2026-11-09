import { type ReactElement, useCallback, useState } from 'react'
import { CaretRightIcon } from '@phosphor-icons/react/dist/csr/CaretRight'
import { CheckCircleIcon } from '@phosphor-icons/react/dist/csr/CheckCircle'
import { ClockIcon } from '@phosphor-icons/react/dist/csr/Clock'
import { SpinnerGapIcon } from '@phosphor-icons/react/dist/csr/SpinnerGap'
import { StopCircleIcon } from '@phosphor-icons/react/dist/csr/StopCircle'
import { XCircleIcon } from '@phosphor-icons/react/dist/csr/XCircle'

import { StyleUtils } from '@velaros-ai/ui'
import { type ConversationWorkerThread, useQueuedLiveStatusText } from '@velaros-ai/ui/conversation'
import { ToolDisclosureCard } from '@velaros-ai/ui/product/layout/ToolDisclosureCard'

import { useI18n } from '@/i18n/core/I18nContext'
import {
  formatWorkerThreadAgentLabel,
  formatWorkerThreadDisplayName,
} from '@/utils/chat/workerThreadDisplay.utils'

import {
  getWorkerThreadStatusLabel,
  getWorkerThreadSummaryText,
  isWorkerThreadActive,
  resolveWorkerThreadLayoutKind,
  shouldExpandWorkerThreadInline,
  type WorkerThreadPanelVariant,
} from './workerThreadPresentation.pure'
import { WorkerThreadThreadBody } from './WorkerThreadThreadBody'

import styles from '@/styles/components/chat/ChatWindow.module.css'

const cx = StyleUtils.bindCx(styles)

interface WorkerThreadPanelProps {
  threads: ConversationWorkerThread[]
  sessionId: string
  variant?: WorkerThreadPanelVariant
  selectedThreadId?: LooseOptional<string>
  onOpenThread?: (threadId: string) => void
}

function renderWorkerThreadStatusIcon(
  thread: ConversationWorkerThread,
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

function WorkerThreadSummarySubtitle({
  thread,
}: {
  thread: ConversationWorkerThread
}): ReactElement {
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
  const [expandedThreadIds, setExpandedThreadIds] = useState<Set<string>>(() => new Set())
  const showInlineDetails = shouldExpandWorkerThreadInline(variant)

  const handleWorkerThreadOpenChange = useCallback(
    (threadId: string, open: boolean): void => {
      if (!showInlineDetails) return

      setExpandedThreadIds((current) => {
        const next = new Set(current)

        if (open) {
          next.add(threadId)
        } else {
          next.delete(threadId)
        }

        return next
      })
    },
    [showInlineDetails]
  )

  if (threads.length === 0) return null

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
  const layoutKind = resolveWorkerThreadLayoutKind(threads.length)

  const renderSummaryGrid = (displayThreads: ConversationWorkerThread[]): ReactElement => {
    const displayLayoutKind = resolveWorkerThreadLayoutKind(displayThreads.length)

    return (
      <div
        className={cx(
          'workerThreadSummaryGrid',
          displayLayoutKind === 'single' && 'workerThreadSummaryGridSingle',
          displayLayoutKind === 'two' && 'workerThreadSummaryGridTwo',
          displayLayoutKind === 'three' && 'workerThreadSummaryGridThree',
          displayLayoutKind === 'grid' && 'workerThreadSummaryGridGrid'
        )}
      >
        {displayThreads.map((thread) => {
          const index = Math.max(threads.indexOf(thread), 0)
          const displayName = formatWorkerThreadDisplayName(thread, index, t)
          const agentLabel = formatWorkerThreadAgentLabel(thread, index, t)
          const statusLabel = getWorkerThreadStatusLabel(thread, t)
          const threadIsOpen = showInlineDetails && expandedThreadIds.has(thread.threadId)
          const activityLabel = t('chat.workerThreadActivityLabel', {
            name: displayName,
            status: statusLabel,
          })
          const isSelected = selectedThreadId === thread.threadId

          return (
            <ToolDisclosureCard
              key={thread.threadId}
              className={cx(
                'workerThreadSummaryCard',
                isSelected && 'workerThreadSummaryCardSelected'
              )}
              statusTone="neutral"
              statusIcon={renderWorkerThreadStatusIcon(thread, statusLabel)}
              title={
                <div className={styles.workerThreadTitleGroup} title={activityLabel}>
                  {agentLabel !== displayName && (
                    <span className={styles.workerThreadIdentity} title={agentLabel}>
                      {agentLabel}
                    </span>
                  )}
                  <div className={styles.workerThreadTitle}>{displayName}</div>
                </div>
              }
              subtitle={<WorkerThreadSummarySubtitle thread={thread} />}
              meta={
                (showInlineDetails || !!onOpenThread) && (
                  <span
                    className={cx(
                      'workerThreadOpenArrow',
                      threadIsOpen && 'workerThreadOpenArrowExpanded'
                    )}
                    aria-hidden
                  >
                    <CaretRightIcon size={12} weight="bold" />
                  </span>
                )
              }
              open={threadIsOpen}
              showCaret={false}
              onOpenChange={
                showInlineDetails
                  ? (open) => handleWorkerThreadOpenChange(thread.threadId, open)
                  : undefined
              }
              onClick={
                showInlineDetails
                  ? undefined
                  : () => {
                      onOpenThread?.(thread.threadId)
                    }
              }
              contentMaxHeight={variant === 'side' ? 360 : 420}
            >
              {threadIsOpen && (
                <WorkerThreadThreadBody
                  sessionId={sessionId}
                  thread={thread}
                  shouldScrollThreadBody={false}
                  variant="side"
                  t={t}
                />
              )}
            </ToolDisclosureCard>
          )
        })}
      </div>
    )
  }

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
      <div className={styles.workerThreadPanelViewport}>{renderSummaryGrid(threads)}</div>
    </section>
  )
}
