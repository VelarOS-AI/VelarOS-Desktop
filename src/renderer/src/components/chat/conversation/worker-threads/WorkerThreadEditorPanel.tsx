import { type ReactElement, useEffect, useState } from 'react'

import { Result } from '@velaros/core/result'
import type { WorkspaceRootEntry } from '@velaros/core/types'

import type { FileChangeSummaryListEntry } from '@components/chat/conversation/files/FileChangeSummaryList'
import type { ChatWorkerThread } from '@hooks/chat'
import { formatWorkerThreadDisplayName } from '@utils/chat/workerThreadDisplay.utils'
import { useI18n } from '@/i18n'
import { rendererIpc } from '@/ipc'

import { resolveWorkerThreadDetailThread } from './workerThreadDetail.pure'
import { getWorkerThreadStatusLabel } from './workerThreadPresentation.pure'
import { WorkerThreadThreadBody } from './WorkerThreadThreadBody'

import chatStyles from '@/styles/components/chat/ChatWindow.module.css'
import stageStyles from '@/styles/features/chat/ChatWorkspaceStageChrome.module.css'

const log = Log.tag('worker-thread-editor-panel')

type WorkerThreadDetailStatus = 'loading' | 'loaded' | 'failed'

export interface WorkerThreadEditorPanelProps {
  thread: ChatWorkerThread
  sessionId: string
  workspaceContextId?: LooseOptional<string>
  activeWorkspaceRoot?: LooseOptional<string>
  workspaceRoots?: WorkspaceRootEntry[]
  onOpenBrowserLink?: (url: string) => void | Promise<void>
  onOpenFileChange?: (entry: FileChangeSummaryListEntry) => void | Promise<void>
  onReviewFileChanges?: (entries: FileChangeSummaryListEntry[]) => void | Promise<void>
}

function normalizeLoadedWorkerThread(value: unknown): Nullable<ChatWorkerThread> {
  if (!isObject(value)) return null

  const candidate = value as Partial<ChatWorkerThread>
  if (!candidate.threadId || !candidate.title) return null

  return {
    ...candidate,
    threadId: candidate.threadId,
    title: candidate.title,
    taskId: toNullable(candidate.taskId),
    nodeId: toNullable(candidate.nodeId),
    agentName: toNullable(candidate.agentName),
    roleId: toNullable(candidate.roleId),
    phase: toNullable(candidate.phase),
    status: toNullable(candidate.status),
    workspaceTarget: toNullable(candidate.workspaceTarget),
    dag: toNullable(candidate.dag),
    subagentType: toNullable(candidate.subagentType),
    mode: toNullable(candidate.mode),
    model: toNullable(candidate.model),
    startedAt: isNumber(candidate.startedAt) ? candidate.startedAt : 0,
    updatedAt: isNumber(candidate.updatedAt) ? candidate.updatedAt : 0,
    input: toNullable(candidate.input),
    output: toNullable(candidate.output),
    summary: toNullable(candidate.summary),
    error: toNullable(candidate.error),
    messages: isArray(candidate.messages) ? candidate.messages : [],
  }
}

export function WorkerThreadEditorPanel({
  thread,
  sessionId,
  workspaceContextId,
  activeWorkspaceRoot,
  workspaceRoots,
  onOpenBrowserLink,
  onOpenFileChange,
  onReviewFileChanges,
}: WorkerThreadEditorPanelProps): ReactElement {
  const { t } = useI18n()
  const [threadDetailsById, setThreadDetailsById] = useState<Record<string, ChatWorkerThread>>({})
  const [threadDetailStatusById, setThreadDetailStatusById] = useState<
    Record<string, WorkerThreadDetailStatus>
  >({})
  const threadDetail = toNullable(threadDetailsById[thread.threadId])
  const threadForDetail = resolveWorkerThreadDetailThread(thread, threadDetail)
  const threadDetailStatus = toNullable(threadDetailStatusById[thread.threadId])
  const threadDisplayName = formatWorkerThreadDisplayName(threadForDetail, 0, t)
  const threadStatusLabel = getWorkerThreadStatusLabel(threadForDetail, t)
  const threadActivityLabel = t('chat.workerThreadActivityLabel', {
    name: threadDisplayName,
    status: threadStatusLabel,
  })

  useEffect(() => {
    if (!thread.messages.isEmpty || threadDetailStatus) return

    let cancelled = false
    const threadId = thread.threadId
    setThreadDetailStatusById((current) => ({
      ...current,
      [threadId]: 'loading',
    }))

    void (async (): Promise<void> => {
      try {
        const response = Result.unwrap(
          await rendererIpc.chat.loadWorkerThreadDetail({
            sessionId,
            workspaceContextId: toOptional(workspaceContextId?.trim()),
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
      } catch (error) {
        log.warn('load worker thread detail failed', { error, sessionId, threadId })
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
  }, [sessionId, thread, threadDetailStatus])

  return (
    <section
      className={`${stageStyles.workerThreadStageBody} ${chatStyles.workerThreadDetailBody}`}
      aria-label={threadActivityLabel}
    >
      <WorkerThreadThreadBody
        sessionId={sessionId}
        workspaceContextId={workspaceContextId}
        thread={threadForDetail}
        shouldScrollThreadBody
        activeWorkspaceRoot={activeWorkspaceRoot}
        workspaceRoots={workspaceRoots}
        onOpenBrowserLink={onOpenBrowserLink}
        onOpenFileChange={onOpenFileChange}
        onReviewFileChanges={onReviewFileChanges}
        t={t}
      />
    </section>
  )
}
