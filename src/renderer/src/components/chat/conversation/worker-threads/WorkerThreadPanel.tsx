import { useCallback, useState, type ReactElement } from 'react'
import { StopIcon } from '@phosphor-icons/react'

import { AppError } from '@velaros/core/error'
import { Result } from '@velaros/core/result'
import type { WorkspaceRootEntry } from '@velaros/core/types'
import type { ChatWorkerThread } from '@hooks/chat'
import type { FileChangeSummaryListEntry } from '@components/chat/conversation/files/FileChangeSummaryList'
import { ToolActivityDisclosure } from '@components/chat/conversation/tools/MessageToolActivity'
import { formatWorkerThreadDisplayName } from '@utils/chat/workerThreadDisplay.utils'
import { StyleUtils } from '@utils/style/style.utils'
import { IconButton } from '@velaros/ui/primitives/buttons/IconButton'
import { useI18n } from '@/i18n'
import { rendererIpc } from '@/ipc'

import {
  formatWorkerThreadKindMeta,
  formatWorkerThreadTarget,
  getWorkerThreadStatusLabel,
  isWorkerThreadActive,
  resolveWorkerThreadLayoutKind,
} from './workerThreadPresentation.pure'
import { WorkerThreadDagView } from './WorkerThreadDagView'
import { WorkerThreadThreadBody } from './WorkerThreadThreadBody'

import styles from '@/styles/components/chat/ChatWindow.module.css'

const cx = StyleUtils.bindCx(styles)

export interface WorkerThreadPanelProps {
  threads: ChatWorkerThread[]
  sessionId: string
  variant?: 'default' | 'side'
  activeWorkspaceRoot?: LooseOptional<string>
  workspaceRoots?: WorkspaceRootEntry[]
  onOpenBrowserLink?: (url: string) => void | Promise<void>
  onOpenFileChange?: (entry: FileChangeSummaryListEntry) => void | Promise<void>
  onReviewFileChanges?: (entries: FileChangeSummaryListEntry[]) => void | Promise<void>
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
      aria-label={t('chat.workerThreadStop')}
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
  activeWorkspaceRoot,
  workspaceRoots,
  onOpenBrowserLink,
  onOpenFileChange,
  onReviewFileChanges,
}: WorkerThreadPanelProps): Nullable<ReactElement> {
  const { t } = useI18n()

  if (threads.length === 0) return null
  const layoutKind = resolveWorkerThreadLayoutKind(threads.length)
  const shouldScrollThreadBody = layoutKind === 'three' || layoutKind === 'grid'
  const activeThreadIndex = threads.findIndex(isWorkerThreadActive)
  const focusThreadIndex = activeThreadIndex >= 0 ? activeThreadIndex : threads.length - 1
  const focusThread = threads[focusThreadIndex]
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
      aria-label={t('chat.workerThreadsRegionAriaLabel')}
    >
      <ToolActivityDisclosure
        defaultExpanded
        isRunning={threads.some(isWorkerThreadActive)}
        label={groupLabel}
      >
        <div className={styles.workerThreadPanelViewport}>
          <WorkerThreadDagView threads={threads} />
          <div
            className={cx(
              'workerThreadList',
              layoutKind === 'single' && 'workerThreadListSingle',
              layoutKind === 'two' && 'workerThreadListTwo',
              layoutKind === 'three' && 'workerThreadListThree',
              layoutKind === 'grid' && 'workerThreadListGrid'
            )}
          >
            {threads.map((thread, index) => {
              const targetLabel = formatWorkerThreadTarget(thread)
              const kindMeta = formatWorkerThreadKindMeta(thread)
              const displayName = formatWorkerThreadDisplayName(thread, index, t)
              const statusLabel = getWorkerThreadStatusLabel(thread, t)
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

              return (
                <article
                  key={thread.threadId}
                  className={cx(
                    'workerThreadItem',
                    shouldScrollThreadBody && 'workerThreadItemScrollable'
                  )}
                >
                  <div className={styles.workerThreadItemHeader}>
                    <div className={styles.workerThreadTitleGroup}>
                      <div className={styles.workerThreadTitle}>{displayName}</div>
                      {metaLabel ? (
                        <div className={styles.workerThreadMeta}>{metaLabel}</div>
                      ) : null}
                      {thread.summary ? (
                        <div className={styles.workerThreadBodyMeta}>{thread.summary}</div>
                      ) : null}
                    </div>
                    <div className={styles.workerThreadHeaderActions}>
                      <WorkerThreadStopButton sessionId={sessionId} thread={thread} />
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
                  </div>
                  <ToolActivityDisclosure
                    defaultExpanded
                    isRunning={isWorkerThreadActive(thread)}
                    label={activityLabel}
                  >
                    <WorkerThreadThreadBody
                      sessionId={sessionId}
                      thread={thread}
                      shouldScrollThreadBody={shouldScrollThreadBody}
                      activeWorkspaceRoot={activeWorkspaceRoot}
                      workspaceRoots={workspaceRoots}
                      onOpenBrowserLink={onOpenBrowserLink}
                      onOpenFileChange={onOpenFileChange}
                      onReviewFileChanges={onReviewFileChanges}
                      t={t}
                    />
                  </ToolActivityDisclosure>
                </article>
              )
            })}
          </div>
        </div>
      </ToolActivityDisclosure>
    </section>
  )
}
