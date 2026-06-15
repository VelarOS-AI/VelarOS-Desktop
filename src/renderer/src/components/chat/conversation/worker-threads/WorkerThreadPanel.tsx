import { type ReactElement, useCallback, useEffect, useState } from 'react'
import { CaretRightIcon, StopIcon, XIcon } from '@phosphor-icons/react'

import { AppError } from '@velaros/core/error'
import { Result } from '@velaros/core/result'
import type { WorkspaceRootEntry } from '@velaros/core/types'
import { IconButton } from '@velaros/ui/primitives/buttons/IconButton'

import type { FileChangeSummaryListEntry } from '@components/chat/conversation/files/FileChangeSummaryList'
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
import { WorkerThreadThreadBody } from './WorkerThreadThreadBody'

import styles from '@/styles/components/chat/ChatWindow.module.css'

const cx = StyleUtils.bindCx(styles)

type WorkerThreadDetailStatus = 'loading' | 'loaded' | 'failed'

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

function normalizeLoadedWorkerThread(value: unknown): Nullable<ChatWorkerThread> {
  if (!value || typeof value !== 'object') return null

  const candidate = value as Partial<ChatWorkerThread>
  if (!candidate.threadId || !candidate.title) return null

  return {
    ...candidate,
    threadId: candidate.threadId,
    title: candidate.title,
    taskId: candidate.taskId ?? null,
    nodeId: candidate.nodeId ?? null,
    agentName: candidate.agentName ?? null,
    roleId: candidate.roleId ?? null,
    phase: candidate.phase ?? null,
    status: candidate.status ?? null,
    workspaceTarget: candidate.workspaceTarget ?? null,
    dag: candidate.dag ?? null,
    subagentType: candidate.subagentType ?? null,
    mode: candidate.mode ?? null,
    model: candidate.model ?? null,
    startedAt: typeof candidate.startedAt === 'number' ? candidate.startedAt : 0,
    updatedAt: typeof candidate.updatedAt === 'number' ? candidate.updatedAt : 0,
    output: candidate.output ?? null,
    summary: candidate.summary ?? null,
    error: candidate.error ?? null,
    messages: Array.isArray(candidate.messages) ? candidate.messages : [],
  }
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
  const [selectedThreadId, setSelectedThreadId] = useState<Nullable<string>>(null)
  const [threadDetailsById, setThreadDetailsById] = useState<Record<string, ChatWorkerThread>>({})
  const [threadDetailStatusById, setThreadDetailStatusById] = useState<
    Record<string, WorkerThreadDetailStatus>
  >({})

  const selectedThread = selectedThreadId
    ? (threads.find((thread) => thread.threadId === selectedThreadId) ?? null)
    : null
  const selectedThreadDetail = selectedThreadId ? (threadDetailsById[selectedThreadId] ?? null) : null
  const selectedThreadForDetail = selectedThreadDetail ?? selectedThread
  const selectedThreadDetailStatus = selectedThreadId
    ? (threadDetailStatusById[selectedThreadId] ?? null)
    : null
  const selectedThreadIndex = selectedThreadForDetail
    ? Math.max(threads.findIndex((thread) => thread.threadId === selectedThreadForDetail.threadId), 0)
    : 0
  const selectedThreadDisplayName = selectedThreadForDetail
    ? formatWorkerThreadDisplayName(selectedThreadForDetail, selectedThreadIndex, t)
    : ''
  const selectedThreadStatusLabel = selectedThreadForDetail
    ? getWorkerThreadStatusLabel(selectedThreadForDetail, t)
    : ''
  const selectedThreadMetaLabel = selectedThreadForDetail
    ? [
        selectedThreadForDetail.title,
        formatWorkerThreadKindMeta(selectedThreadForDetail),
        formatWorkerThreadTarget(selectedThreadForDetail),
      ]
        .filter((value): value is string => !!value)
        .join(' · ')
    : ''
  const selectedThreadActivityLabel = selectedThread
    ? selectedThreadMetaLabel
      ? t('chat.workerThreadActivityLabelWithMeta', {
          name: selectedThreadDisplayName,
          status: selectedThreadStatusLabel,
          meta: selectedThreadMetaLabel,
        })
      : t('chat.workerThreadActivityLabel', {
          name: selectedThreadDisplayName,
          status: selectedThreadStatusLabel,
        })
    : ''

  useEffect(() => {
    if (
      !selectedThread ||
      !selectedThread.messages.isEmpty ||
      selectedThreadDetailStatus
    ) return

    let cancelled = false
    const threadId = selectedThread.threadId
    setThreadDetailStatusById((current) => ({
      ...current,
      [threadId]: 'loading',
    }))

    void (async (): Promise<void> => {
      try {
        const response = Result.unwrap(
          await rendererIpc.chat.loadWorkerThreadDetail({
            sessionId,
            threadId,
          })
        )
        const loadedThread = normalizeLoadedWorkerThread(response.workerThread)
        if (!cancelled && loadedThread) {
          setThreadDetailsById((current) => ({
            ...current,
            [threadId]: loadedThread,
          }))
        }
        if (!cancelled) {
          setThreadDetailStatusById((current) => ({
            ...current,
            [threadId]: 'loaded',
          }))
        }
      } catch {
        if (!cancelled) {
          setThreadDetailStatusById((current) => ({
            ...current,
            [threadId]: 'failed',
          }))
        }
      }
    })()

    return () => {
      cancelled = true
    }
  }, [selectedThread, selectedThreadDetailStatus, sessionId])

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
                  onClick={() => setSelectedThreadId(thread.threadId)}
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
      {selectedThreadForDetail ? (
        <div className={styles.workerThreadDetailOverlay}>
          <button
            type="button"
            className={styles.workerThreadDetailBackdrop}
            aria-label={t('common.close')}
            onClick={() => setSelectedThreadId(null)}
          />
          <aside
            className={styles.workerThreadDetailPanel}
            aria-label={selectedThreadActivityLabel}
          >
            <header className={styles.workerThreadDetailHeader}>
              <div className={styles.workerThreadDetailTitleGroup}>
                <div className={styles.workerThreadDetailTitle}>{selectedThreadDisplayName}</div>
                {selectedThreadMetaLabel ? (
                  <div className={styles.workerThreadDetailMeta}>{selectedThreadMetaLabel}</div>
                ) : null}
              </div>
              <div className={styles.workerThreadDetailActions}>
                <span
                  className={cx(
                    'workerThreadStatus',
                    selectedThreadForDetail.status === 'completed' && 'workerThreadStatusCompleted',
                    (selectedThreadForDetail.status === 'failed' || selectedThreadForDetail.status === 'aborted') &&
                      'workerThreadStatusFailed'
                  )}
                >
                  {selectedThreadStatusLabel}
                </span>
                <IconButton
                  className={styles.workerThreadDetailCloseButton}
                  size="icon-sm"
                  label={t('common.close')}
                  title={t('common.close')}
                  onClick={() => setSelectedThreadId(null)}
                >
                  <XIcon size={14} />
                </IconButton>
              </div>
            </header>
            <div className={styles.workerThreadDetailBody}>
              {selectedThreadDetailStatus === 'loading' ? (
                <div className={styles.workerThreadDetailLoading}>
                  {t('chat.workerThreadLoadingDetail')}
                </div>
              ) : null}
              <WorkerThreadThreadBody
                sessionId={sessionId}
                thread={selectedThreadForDetail}
                shouldScrollThreadBody
                activeWorkspaceRoot={activeWorkspaceRoot}
                workspaceRoots={workspaceRoots}
                onOpenBrowserLink={onOpenBrowserLink}
                onOpenFileChange={onOpenFileChange}
                onReviewFileChanges={onReviewFileChanges}
                t={t}
              />
            </div>
          </aside>
        </div>
      ) : null}
    </section>
  )
}
