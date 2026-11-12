/** 按需文件舞台，聊天与编辑器实例在收起时保留。 */
import {
  type CSSProperties,
  lazy,
  type ReactElement,
  type ReactNode,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from 'react'
import { ArrowsInSimpleIcon } from '@phosphor-icons/react/dist/csr/ArrowsInSimple'
import { ArrowsOutSimpleIcon } from '@phosphor-icons/react/dist/csr/ArrowsOutSimple'
import { RobotIcon } from '@phosphor-icons/react/dist/csr/Robot'
import { SidebarSimpleIcon } from '@phosphor-icons/react/dist/csr/SidebarSimple'
import { XIcon } from '@phosphor-icons/react/dist/csr/X'
import type { ProjectRootEntry } from '@velaros/ipc'

import type { FileChangeSummaryListEntry } from '@velaros-ai/ui/conversation'
import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'

import type { CodeViewerAuxiliaryTab } from '@/features/codeViewer/codeViewerTypes'
import { useWorkbenchStageLayout } from '@/features/workbench/useWorkbenchStageLayout'
import type { ChatWorkerThread } from '@/hooks/chat/runtime/models/chatTypes'
import { useI18n } from '@/i18n/core/I18nContext'
import { projectConversationWorkerThreadForUi } from '@/runtime/conversation/projectProductConversationForUi'
import { formatWorkerThreadDisplayName } from '@/utils/chat/workerThreadDisplay.utils'

import type { ChatWorkspaceStageFileActions } from './chatWorkspaceStageFileActions'

import styles from '@/styles/features/chat/ChatWorkspaceStageChrome.module.css'

const ProjectFileStage = lazy(async () => ({
  default: (await import('@/features/workbench/ProjectFileStage')).ProjectFileStage,
}))
const LocalFileStage = lazy(async () => ({
  default: (await import('@/features/workbench/LocalFileStage')).LocalFileStage,
}))
const WorkerThreadPanel = lazy(async () => ({
  default: (await import('@/components/chat/conversation/worker-threads/WorkerThreadEditorPanel'))
    .WorkerThreadEditorPanel,
}))
interface Props {
  sessionId: string
  children(actions: ChatWorkspaceStageFileActions): ReactNode
  open: boolean
  onOpenChange(open: boolean): void
  debugOpen: boolean
  projectRoots: ProjectRootEntry[]
  projectRoot: Nullable<string>
  requestedPath: Nullable<string>
  onRequestedPathConsumed(): void
  workerThreads: ChatWorkerThread[]
  selectedWorkerThreadId: Nullable<string>
  workerThreadOpenRequestKey: number
  onSelectedWorkerThreadIdChange(id: Nullable<string>): void
  onOpenBrowserLink(url: string): Promise<void>
}
export function ChatWorkspaceStageChrome({
  sessionId,
  children,
  open,
  onOpenChange,
  debugOpen,
  projectRoots,
  projectRoot,
  requestedPath,
  onRequestedPathConsumed,
  workerThreads,
  selectedWorkerThreadId,
  workerThreadOpenRequestKey,
  onSelectedWorkerThreadIdChange,
  onOpenBrowserLink,
}: Props): ReactElement {
  const { t } = useI18n()
  const [expanded, setExpanded] = useState(false)
  const [filePanelOpen, setFilePanelOpen] = useState(true)
  const [mounted, setMounted] = useState(open)
  const [openedThreads, setOpenedThreads] = useState<ReadonlySet<string>>(() => new Set())
  const [activeThread, setActiveThread] = useState<Nullable<string>>(null)
  const [fileChange, setFileChange] = useState<Nullable<FileChangeSummaryListEntry>>(null)
  const [review, setReview] = useState<Nullable<FileChangeSummaryListEntry[]>>(null)
  const layout = useWorkbenchStageLayout({ hasStage: mounted || open, debugOpen, expanded, open })
  const reveal = useCallback((): void => {
    setMounted(true)
    onOpenChange(true)
  }, [onOpenChange])
  useEffect(() => {
    if (open) setMounted(true)
    else setExpanded(false)
  }, [open])
  useEffect(() => {
    if (projectRoot) setFilePanelOpen(true)
  }, [projectRoot])
  useEffect(() => {
    if (requestedPath) {
      setActiveThread(null)
      reveal()
    }
  }, [requestedPath, reveal])
  useEffect(() => {
    if (!selectedWorkerThreadId) return
    setOpenedThreads((current) => new Set([...current, selectedWorkerThreadId]))
    setActiveThread(selectedWorkerThreadId)
    reveal()
  }, [reveal, selectedWorkerThreadId, workerThreadOpenRequestKey])
  const openFileChange = useCallback(
    (entry: FileChangeSummaryListEntry): void => {
      setActiveThread(null)
      setReview(null)
      setFileChange(entry)
      reveal()
    },
    [reveal]
  )
  const reviewFiles = useCallback(
    (entries: FileChangeSummaryListEntry[]): void => {
      setActiveThread(null)
      setFileChange(null)
      setReview(entries)
      reveal()
    },
    [reveal]
  )
  const fileActions = { onOpenFileChange: openFileChange, onReviewFileChanges: reviewFiles }
  const threads = useMemo(
    () => workerThreads.map(projectConversationWorkerThreadForUi),
    [workerThreads]
  )
  const auxiliaryTabs: CodeViewerAuxiliaryTab[] = threads
    .filter((thread) => openedThreads.has(thread.threadId))
    .map((thread, index) => {
      const label = formatWorkerThreadDisplayName(thread, index, t)
      return {
        id: `worker:${thread.threadId}`,
        label,
        title: label,
        icon: <RobotIcon size={14} />,
        active: activeThread === thread.threadId,
        onSelect: () => {
          setActiveThread(thread.threadId)
          onSelectedWorkerThreadIdChange(thread.threadId)
        },
        onClose: () => {
          setOpenedThreads(
            (current) => new Set([...current].filter((id) => id !== thread.threadId))
          )
          if (activeThread === thread.threadId) setActiveThread(null)
          if (selectedWorkerThreadId === thread.threadId) onSelectedWorkerThreadIdChange(null)
        },
        content: (
          <Suspense fallback={null}>
            <WorkerThreadPanel
              thread={thread}
              sessionId={sessionId}
              activeProjectRoot={projectRoot}
              projectRoots={projectRoots}
              onOpenBrowserLink={onOpenBrowserLink}
              onOpenFileChange={openFileChange}
              onReviewFileChanges={reviewFiles}
            />
          </Suspense>
        ),
      }
    })
  const selectedRoot = projectRoot
  const rootLabel = selectedRoot?.split(/[\\/]/).filter(Boolean).at(-1)
  return (
    <section className={styles.root}>
      {!open && (
        <IconButton
          size="icon-sm"
          variant="ghost"
          className={styles.reopenFiles}
          label={t('workbench.showFiles')}
          title={t('workbench.showFiles')}
          onClick={reveal}
        >
          <SidebarSimpleIcon size={18} />
        </IconButton>
      )}
      <div
        ref={layout.contentRef}
        className={styles.content}
        data-has-stage={mounted || open}
        data-workspace-stage-expanded={expanded && open}
        data-workspace-stage-open={open}
        style={{ '--chat-workspace-rail-width': `${layout.chatRailWidth}px` } as CSSProperties}
      >
        <div className={styles.chatRail}>{children(fileActions)}</div>
        {(mounted || open) && (
          <>
            <div
              className={styles.workspaceStageResizeHandle}
              data-chat-workspace-stage-splitter="true"
              role="separator"
              aria-orientation="vertical"
              aria-label={t('codeViewer.resizeWorkspaceStagePanes')}
              onPointerDown={layout.onStageResizePointerDown}
            />
            <div ref={layout.stagePaneRef} className={styles.stagePane}>
              <header className={styles.fileStageHeader}>
                <span title={selectedRoot ?? t('workbench.files')}>
                  {rootLabel ?? t('workbench.files')}
                </span>
                <div>
                  {selectedRoot && (
                    <IconButton
                      size="icon-sm"
                      variant="ghost"
                      label={t('workbench.toggleFileTree')}
                      title={t('workbench.toggleFileTree')}
                      aria-pressed={filePanelOpen}
                      onClick={() => setFilePanelOpen(!filePanelOpen)}
                    >
                      <SidebarSimpleIcon size={16} />
                    </IconButton>
                  )}
                  <IconButton
                    size="icon-sm"
                    variant="ghost"
                    label={t(expanded ? 'workbench.restoreFiles' : 'workbench.expandFiles')}
                    title={t(expanded ? 'workbench.restoreFiles' : 'workbench.expandFiles')}
                    aria-pressed={expanded}
                    onClick={() => setExpanded(!expanded)}
                  >
                    {expanded ? (
                      <ArrowsInSimpleIcon size={16} />
                    ) : (
                      <ArrowsOutSimpleIcon size={16} />
                    )}
                  </IconButton>
                  <IconButton
                    size="icon-sm"
                    variant="ghost"
                    label={t('workbench.hideFiles')}
                    onClick={() => onOpenChange(false)}
                  >
                    <XIcon size={16} />
                  </IconButton>
                </div>
              </header>
              <Suspense fallback={<div className={styles.stageLoading} aria-busy="true" />}>
                {selectedRoot ? (
                  <ProjectFileStage
                    key={`${sessionId}:${selectedRoot}`}
                    sessionId={sessionId}
                    workspaceRootPath={selectedRoot}
                    requestedWorkspacePath={requestedPath}
                    activeWorkspacePath={requestedPath}
                    auxiliaryTabs={auxiliaryTabs}
                    requestedFileChangeEntry={fileChange}
                    requestedReviewFileChangeEntries={review}
                    embeddedChrome={{
                      filePanelWidth: layout.filePanelWidth,
                      isFilePanelInline: layout.isFilePanelInline,
                      isFilePanelOpen: filePanelOpen,
                      onFilePanelResizePointerDown: layout.onFilePanelResizePointerDown,
                    }}
                    onRequestedFileChangeConsumed={() => setFileChange(null)}
                    onRequestedReviewFileChangesConsumed={() => setReview(null)}
                    onRequestedWorkspacePathConsumed={onRequestedPathConsumed}
                    onStageAuxiliaryTabsInactive={() => setActiveThread(null)}
                  />
                ) : (
                  <LocalFileStage
                    sessionId={sessionId}
                    auxiliaryTabs={auxiliaryTabs}
                    requestedWorkspacePath={requestedPath}
                    onRequestedWorkspacePathConsumed={onRequestedPathConsumed}
                    onStageAuxiliaryTabsInactive={() => setActiveThread(null)}
                  />
                )}
              </Suspense>
            </div>
          </>
        )}
      </div>
    </section>
  )
}
