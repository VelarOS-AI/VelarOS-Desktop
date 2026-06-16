import { type ReactElement, useEffect, useMemo, useRef, useState } from 'react'
import { CaretDownIcon, XIcon } from '@phosphor-icons/react'

import { Result } from '@velaros/core/result'
import type { WorkspaceRootEntry } from '@velaros/core/types'
import { Button } from '@velaros/ui/primitives/buttons/Button'
import { IconButton } from '@velaros/ui/primitives/buttons/IconButton'

import type { FileChangeSummaryListEntry } from '@components/chat/conversation/files/FileChangeSummaryList'
import type { ChatWorkerThread } from '@hooks/chat'
import { useDismissOnWindowInteract } from '@hooks/ui/useDismissOnWindowInteract'
import { formatWorkerThreadDisplayName } from '@utils/chat/workerThreadDisplay.utils'
import { useWorkbenchEditorTabOverflow } from '@/features/workbench/hooks/useWorkbenchEditorTabOverflow'
import { useI18n } from '@/i18n'
import { rendererIpc } from '@/ipc'

import {
  getWorkerThreadStatusLabel,
  resolveWorkerThreadSummaryTone,
} from './workerThreadPresentation.pure'
import { WorkerThreadThreadBody } from './WorkerThreadThreadBody'

import stageStyles from '@/styles/features/chat/ChatWorkspaceStageChrome.module.css'
import workbenchStyles from '@/styles/features/workbench/WorkbenchPage.module.css'

type WorkerThreadDetailStatus = 'loading' | 'loaded' | 'failed'

export interface WorkerThreadStageProps {
  threads: ChatWorkerThread[]
  selectedThreadId: string
  sessionId: string
  activeWorkspaceRoot?: LooseOptional<string>
  workspaceRoots?: WorkspaceRootEntry[]
  onCloseThread: (threadId: string) => void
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
    input: candidate.input ?? null,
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
  onCloseThread,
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
  const [tabListMenuOpen, setTabListMenuOpen] = useState(false)
  const tabListButtonRef = useRef<HTMLButtonElement>(null)
  const tabListMenuRef = useRef<HTMLDivElement>(null)

  const selectedThread = threads.find((thread) => thread.threadId === selectedThreadId) ?? null
  const fallbackThreadId = threads[0]?.threadId ?? null
  const selectedThreadDetail = selectedThread
    ? (threadDetailsById[selectedThread.threadId] ?? null)
    : null
  const selectedThreadForDetail = selectedThreadDetail ?? selectedThread
  const selectedThreadDetailStatus = selectedThread
    ? (threadDetailStatusById[selectedThread.threadId] ?? null)
    : null
  const selectedThreadIndex = selectedThreadForDetail
    ? Math.max(
        threads.findIndex((thread) => thread.threadId === selectedThreadForDetail.threadId),
        0
      )
    : 0
  const selectedThreadDisplayName = selectedThreadForDetail
    ? formatWorkerThreadDisplayName(selectedThreadForDetail, selectedThreadIndex, t)
    : ''
  const selectedThreadStatusLabel = selectedThreadForDetail
    ? getWorkerThreadStatusLabel(selectedThreadForDetail, t)
    : ''
  const selectedThreadActivityLabel = selectedThreadForDetail
    ? t('chat.workerThreadActivityLabel', {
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
  const tabOverflowKey = useMemo(
    () =>
      threads
        .map(
          (thread) =>
            `${thread.threadId}:${tabLabelsByThreadId.get(thread.threadId) ?? thread.title}:${thread.status ?? ''}`
        )
        .join('\u001f'),
    [tabLabelsByThreadId, threads]
  )
  const { tabScrollerOverflow, tabScrollerRef } = useWorkbenchEditorTabOverflow(tabOverflowKey)

  function getTabListMenuStyle(): { right: number; top: number } {
    const rect = tabListButtonRef.current?.getBoundingClientRect()
    if (!rect) return { right: 8, top: 40 }

    return {
      right: Math.max(8, window.innerWidth - rect.right),
      top: rect.bottom + 6,
    }
  }

  function selectThreadTab(threadId: string): void {
    setTabListMenuOpen(false)
    onSelectThread(threadId)
  }

  function closeThreadTab(threadId: string): void {
    setTabListMenuOpen(false)
    onCloseThread(threadId)
  }

  useEffect(() => {
    if (selectedThread || !fallbackThreadId) return

    onSelectThread(fallbackThreadId)
  }, [fallbackThreadId, onSelectThread, selectedThread])

  useEffect(() => {
    if (!tabScrollerOverflow) setTabListMenuOpen(false)
  }, [tabScrollerOverflow])

  useDismissOnWindowInteract({
    enabled: tabListMenuOpen,
    onDismiss: () => setTabListMenuOpen(false),
    ignoreMouseDown: (event: globalThis.MouseEvent): boolean => {
      const target = event.target as Nullable<Node>
      return !!(
        target &&
        (tabListButtonRef.current?.contains(target) || tabListMenuRef.current?.contains(target))
      )
    },
  })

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
      <div
        className={workbenchStyles.editorTabBar}
        role="tablist"
        aria-label={t('chat.workerThreadsGroupTitle')}
      >
        <div ref={tabScrollerRef} className={workbenchStyles.editorTabScroller}>
          {threads.map((thread) => {
            const isActive = thread.threadId === selectedThreadId
            const isRunning = resolveWorkerThreadSummaryTone(thread) === 'running'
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
                  onClick={() => selectThreadTab(thread.threadId)}
                >
                  {isRunning ? (
                    <span className={stageStyles.workerThreadStageTabDot} aria-hidden="true" />
                  ) : null}
                  <span className={workbenchStyles.editorTabName}>{tabLabel}</span>
                </Button>
                <IconButton
                  size="icon-sm"
                  className={workbenchStyles.editorTabClose}
                  title={t('common.close')}
                  label={t('common.close')}
                  onClick={() => closeThreadTab(thread.threadId)}
                >
                  <XIcon size={12} />
                </IconButton>
              </div>
            )
          })}
        </div>
        <div className={workbenchStyles.editorTabActions}>
          {tabScrollerOverflow ? (
            <IconButton
              ref={tabListButtonRef}
              size="icon-sm"
              className={workbenchStyles.editorTabActionButton}
              title={t('workbench.showOpenEditorTabs')}
              label={t('workbench.showOpenEditorTabs')}
              aria-expanded={tabListMenuOpen}
              onClick={() => setTabListMenuOpen((open) => !open)}
            >
              <CaretDownIcon size={15} />
            </IconButton>
          ) : null}
        </div>
      </div>
      {tabListMenuOpen ? (
        <div
          ref={tabListMenuRef}
          className={workbenchStyles.editorTabListMenu}
          style={getTabListMenuStyle()}
          onMouseDown={(event) => event.stopPropagation()}
        >
          {threads.map((thread) => {
            const isActive = thread.threadId === selectedThreadId
            const isRunning = resolveWorkerThreadSummaryTone(thread) === 'running'
            const tabLabel = tabLabelsByThreadId.get(thread.threadId) ?? thread.title
            const statusLabel = getWorkerThreadStatusLabel(thread, t)

            return (
              <div
                key={thread.threadId}
                className={workbenchStyles.editorTabListItem}
                data-active={isActive ? 'true' : 'false'}
              >
                <Button
                  variant="ghost"
                  size="block"
                  className={workbenchStyles.editorTabListMain}
                  title={t('chat.workerThreadActivityLabel', {
                    name: tabLabel,
                    status: statusLabel,
                  })}
                  onClick={() => selectThreadTab(thread.threadId)}
                >
                  {isRunning ? (
                    <span className={stageStyles.workerThreadStageTabDot} aria-hidden="true" />
                  ) : null}
                  <span className={workbenchStyles.editorTabName}>{tabLabel}</span>
                  <small>{statusLabel}</small>
                </Button>
                <IconButton
                  size="icon-sm"
                  className={workbenchStyles.editorTabListClose}
                  title={t('common.close')}
                  label={t('common.close')}
                  onClick={() => closeThreadTab(thread.threadId)}
                >
                  <XIcon size={13} />
                </IconButton>
              </div>
            )
          })}
        </div>
      ) : null}
      <div className={stageStyles.workerThreadStageBody}>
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
