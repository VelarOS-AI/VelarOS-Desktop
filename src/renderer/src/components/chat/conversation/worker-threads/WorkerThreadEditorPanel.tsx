import { type ReactElement } from 'react'
import type { ProjectRootEntry } from '@velaros/ipc'

import {
  type ConversationWorkerThread,
  type FileChangeSummaryListEntry,
} from '@velaros-ai/ui/conversation'

import { useI18n } from '@/i18n/core/I18nContext'
import { formatWorkerThreadDisplayName } from '@/utils/chat/workerThreadDisplay.utils'

import { getWorkerThreadStatusLabel } from './workerThreadPresentation.pure'
import { WorkerThreadThreadBody } from './WorkerThreadThreadBody'

import chatStyles from '@/styles/components/chat/ChatWindow.module.css'
import stageStyles from '@/styles/features/chat/ChatWorkspaceStageChrome.module.css'

interface WorkerThreadEditorPanelProps {
  thread: ConversationWorkerThread
  sessionId: string
  activeProjectRoot?: LooseOptional<string>
  projectRoots?: ProjectRootEntry[]
  onOpenBrowserLink?: (url: string) => void | Promise<void>
  onOpenFileChange?: (entry: FileChangeSummaryListEntry) => void | Promise<void>
  onOpenProjectPath?: (path: string, focusLine?: number) => void
  onReviewFileChanges?: (entries: FileChangeSummaryListEntry[]) => void | Promise<void>
}

export function WorkerThreadEditorPanel({
  thread,
  sessionId,
  activeProjectRoot,
  projectRoots,
  onOpenBrowserLink,
  onOpenFileChange,
  onOpenProjectPath,
  onReviewFileChanges,
}: WorkerThreadEditorPanelProps): ReactElement {
  const { t } = useI18n()
  const threadDisplayName = formatWorkerThreadDisplayName(thread, 0, t)
  const threadActivityLabel = t('chat.workerThreadActivityLabel', {
    name: threadDisplayName,
    status: getWorkerThreadStatusLabel(thread, t),
  })

  return (
    <section
      className={`${stageStyles.workerThreadStageBody} ${chatStyles.workerThreadDetailBody}`}
      aria-label={threadActivityLabel}
    >
      <WorkerThreadThreadBody
        sessionId={sessionId}
        thread={thread}
        shouldScrollThreadBody
        variant="default"
        activeProjectRoot={activeProjectRoot}
        projectRoots={projectRoots}
        onOpenBrowserLink={onOpenBrowserLink}
        onOpenFileChange={onOpenFileChange}
        onOpenProjectPath={onOpenProjectPath}
        onReviewFileChanges={onReviewFileChanges}
        t={t}
      />
    </section>
  )
}
