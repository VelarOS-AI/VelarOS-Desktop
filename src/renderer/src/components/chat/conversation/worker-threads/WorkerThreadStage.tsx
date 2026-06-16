import { type ReactElement, useEffect, useMemo, useState } from 'react'
import { XIcon } from '@phosphor-icons/react'

import { Result } from '@velaros/core/result'
import type { WorkspaceRootEntry } from '@velaros/core/types'
import { Button } from '@velaros/ui/primitives/buttons/Button'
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
  resolveWorkerThreadSummaryTone,
} from './workerThreadPresentation.pure'
import { WorkerThreadThreadBody } from './WorkerThreadThreadBody'

import chatStyles from '@/styles/components/chat/ChatWindow.module.css'
import stageStyles from '@/styles/features/chat/ChatWorkspaceStageChrome.module.css'
import workbenchStyles from '@/styles/features/workbench/WorkbenchPage.module.css'

const cx = StyleUtils.bindCx(chatStyles)

type WorkerThreadDetailStatus = 'loading' | 'loaded' | 'failed'

export interface WorkerThreadStageProps {
  threads: ChatWorkerThread[]
  selectedThreadId: string
  sessionId: string
  activeWorkspaceRoot?: LooseOptional<string>
  workspaceRoots?: WorkspaceRootEntry[]
  onClose: () => void
  onSelectThread: (threadId: string) => void
  onOpenBrowserLink?: (url: string) => void | Promise<void>
  onOpenFileChange?: (entry: FileChangeSummaryListEntry) => void | Promise<void>
  onReviewFileChanges?: (entries: FileChangeSummaryListEntry[]) => void | Promise<void>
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

export function WorkerThreadStage({
  threads,
  selectedThreadId,
  sessionId,
  activeWorkspaceRoot,
  workspaceRoots,
  onClose,
  onSelectThread,
  onOpenBrowserLink,
  onOpenFileChange,
  onReviewFileChanges,
}: WorkerThreadStageProps): ReactElement {
  const { t } = useI18n()
  const [threadDetailsById, setThreadDetailsById] = useState<Record<string, ChatWorkerThread>>({})
  const [threadDetailStatusById, setThreadDetailStatusById] = useState<
    Record<string, WorkerThreadDetailStatus>
  >({})

  const selectedThread = threads.find((thread) => thread.threadId === selectedThreadId) ?? null
  const fallbackThreadId = threads[0]?.threadId ?? null
  const selectedThreadDetail = selectedThread ? (threadDetailsById[selectedThread.threadId] ?? null) : null
  const selectedThreadForDetail = selectedThreadDetail ?? selectedThread
  const selectedThreadDetailStatus = selectedThread
    ? (threadDetailStatusById[selectedThread.threadId] ?? null)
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
  const selectedThreadActivityLabel = selectedThreadForDetail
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
    : t('chat.workerThreadsGroupTitle')

  const tabLabelsByThreadId = useMemo(() => {
    const labels = new Map<string, string>()

    threads.forEach((thread, index) => {
      labels.set(thread.threadId, formatWorkerThreadDisplayName(thread, index, t))
    })

    return labels
  }, [threads, t])

  useEffect(() => {
    if (selectedThread || !fallbackThreadId) return

    onSelectThread(fallbackThreadId)
  }, [fallbackThreadId, onSelectThread, selectedThread])

  useEffect(() => {
    if (!selectedThread || !selectedThread.messages.isEmpty || selectedThreadDetailStatus) return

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

  return (
    <section className={stageStyles.workerThreadStage} aria-label={selectedThreadActivityLabel}>
      <div className={workbenchStyles.editorTabBar} role="tablist" aria-label={t('chat.workerThreadsGroupTitle')}>
        <div className={workbenchStyles.editorTabScroller}>
          {threads.map((thread) => {
            const isActive = thread.threadId === selectedThreadId
            const tabLabel = tabLabelsByThreadId.get(thread.threadId) ?? thread.title
            const statusLabel = getWorkerThreadStatusLabel(thread, t)

            return (
              <div
                key={thread.threadId}
                className={workbenchStyles.editorTab}
                data-active={isActive ? 'true' : 'false'}
                data-status={resolveWorkerThreadSummaryTone(thread)}
              >
                <Button
                  variant="ghost"
                  size="block"
                  className={workbenchStyles.editorTabMain}
                  role="tab"
                  aria-selected={isActive}
                  title={t('chat.workerThreadActivityLabel', {
                    name: tabLabel,
                    status: statusLabel,
                  })}
                  onClick={() => onSelectThread(thread.threadId)}
                >
                  <span className={stageStyles.workerThreadStageTabDot} aria-hidden="true" />
                  <span className={workbenchStyles.editorTabName}>{tabLabel}</span>
                </Button>
              </div>
            )
          })}
        </div>
        <div className={workbenchStyles.editorTabActions}>
          <IconButton
            size="icon-sm"
            className={workbenchStyles.editorTabActionButton}
            title={t('common.close')}
            label={t('common.close')}
            onClick={onClose}
          >
            <XIcon size={13} />
          </IconButton>
        </div>
      </div>
      {selectedThreadForDetail ? (
        <header className={stageStyles.workerThreadStageHeader}>
          <div className={stageStyles.workerThreadStageTitleGroup}>
            <div className={stageStyles.workerThreadStageTitle}>{selectedThreadDisplayName}</div>
            {selectedThreadMetaLabel ? (
              <div className={stageStyles.workerThreadStageMeta}>{selectedThreadMetaLabel}</div>
            ) : null}
          </div>
          <span
            className={cx(
              'workerThreadStatus',
              selectedThreadForDetail.status === 'completed' && 'workerThreadStatusCompleted',
              (selectedThreadForDetail.status === 'failed' ||
                selectedThreadForDetail.status === 'aborted') &&
                'workerThreadStatusFailed'
            )}
          >
            {selectedThreadStatusLabel}
          </span>
        </header>
      ) : null}
      <div className={`${stageStyles.workerThreadStageBody} ${chatStyles.workerThreadDetailBody}`}>
        {selectedThreadDetailStatus === 'loading' ? (
          <div className={chatStyles.workerThreadDetailLoading}>
            {t('chat.workerThreadLoadingDetail')}
          </div>
        ) : null}
        {selectedThreadForDetail ? (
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
        ) : null}
      </div>
    </section>
  )
}
