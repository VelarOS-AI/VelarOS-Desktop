import type { ReactElement } from 'react'

import type { WorkspaceRootEntry } from '@velaros/core/types'
import type { ChatWorkerThread } from '@hooks/chat'
import { ChatTranscript } from '@components/chat/conversation/layout/ChatTranscript'
import type { FileChangeSummaryListEntry } from '@components/chat/conversation/files/FileChangeSummaryList'
import { ToolActivityDisclosure } from '@components/chat/conversation/tools/MessageToolActivity'
import { formatWorkerThreadDisplayName } from '@utils/chat/workerThreadDisplay.utils'
import { StyleUtils } from '@utils/style/style.utils'
import { useI18n } from '@/i18n'

import {
  createWorkerThreadMessages,
  formatWorkerThreadTarget,
  getEmptyRuntimeCostContexts,
  getWorkerThreadStatusLabel,
  isWorkerThreadActive,
  resolveWorkerThreadLayoutKind,
} from './workerThreadPresentation.pure'
import { WorkerThreadDagView } from './WorkerThreadDagView'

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
              const threadMessages = !thread.messages.isEmpty
                ? thread.messages
                : createWorkerThreadMessages(thread, t)
              const displayName = formatWorkerThreadDisplayName(thread, index, t)
              const statusLabel = getWorkerThreadStatusLabel(thread, t)
              const metaLabel = [thread.title, targetLabel]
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
                  <ToolActivityDisclosure
                    defaultExpanded
                    isRunning={isWorkerThreadActive(thread)}
                    label={activityLabel}
                  >
                    {metaLabel ? (
                      <div className={styles.workerThreadBodyMeta}>{metaLabel}</div>
                    ) : null}
                    <div
                      className={cx(
                        'workerThreadNestedChat',
                        shouldScrollThreadBody && 'workerThreadNestedChatScrollable'
                      )}
                    >
                      <ChatTranscript
                        messages={threadMessages}
                        sessionId={`${sessionId}:${thread.threadId}`}
                        showToolDetails
                        activeWorkspaceRoot={activeWorkspaceRoot}
                        workspaceRoots={workspaceRoots}
                        billingModel={null}
                        getRuntimeCostContexts={getEmptyRuntimeCostContexts}
                        onOpenBrowserLink={onOpenBrowserLink}
                        onOpenFileChange={onOpenFileChange}
                        onReviewFileChanges={onReviewFileChanges}
                        canRewindToMessage={false}
                      />
                    </div>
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
