/** 文件与子任务共用右侧布局，编辑器实例在收起时保留。 */
import {
  type CSSProperties,
  lazy,
  type ReactElement,
  type ReactNode,
  Suspense,
  useCallback,
  useEffect,
  useState,
} from 'react'
import { ArrowsInSimpleIcon } from '@phosphor-icons/react/dist/csr/ArrowsInSimple'
import { ArrowsOutSimpleIcon } from '@phosphor-icons/react/dist/csr/ArrowsOutSimple'
import { FolderOpenIcon } from '@phosphor-icons/react/dist/csr/FolderOpen'
import { FolderSimpleIcon } from '@phosphor-icons/react/dist/csr/FolderSimple'
import { XIcon } from '@phosphor-icons/react/dist/csr/X'
import type { ProjectRootEntry } from '@velaros/ipc'

import type { FileChangeSummaryListEntry } from '@velaros-ai/ui/conversation'
import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'

import {
  RenderErrorBoundary,
  renderErrorSelfHealPort,
} from '@/components/shell/RenderErrorBoundary'
import { useWorkbenchStageLayout } from '@/features/workbench/useWorkbenchStageLayout'
import type { WorkbenchSidePanelControl } from '@/features/workbench/workbenchSidePanel'
import type { ChatWorkerThread } from '@/hooks/chat/runtime/models/chatTypes'
import { useI18n } from '@/i18n/core/I18nContext'

import type { ChatWorkspaceStageActions } from './chatWorkspaceStageFileActions'

import styles from '@/styles/features/chat/ChatWorkspaceStageChrome.module.css'

const ProjectFileStage = lazy(async () => ({
  default: (await import('@/features/workbench/ProjectFileStage')).ProjectFileStage,
}))
const LocalFileStage = lazy(async () => ({
  default: (await import('@/features/workbench/LocalFileStage')).LocalFileStage,
}))
const WorkerAgentSidebar = lazy(async () => ({
  default: (await import('@/components/chat/conversation/worker-threads/WorkerAgentSidebar'))
    .WorkerAgentSidebar,
}))
interface Props {
  sessionId: string
  children(actions: ChatWorkspaceStageActions): ReactNode
  sidePanel: WorkbenchSidePanelControl
  debugOpen: boolean
  projectRoots: ProjectRootEntry[]
  projectRoot: Nullable<string>
  requestedPath: Nullable<string>
  onRequestedPathConsumed(): void
  onOpenProjectPath?(path: string): unknown
  workerThreads: ChatWorkerThread[]
  onOpenBrowserLink(url: string): Promise<void>
}
export function ChatWorkspaceStageChrome({
  sessionId,
  children,
  sidePanel,
  debugOpen,
  projectRoots,
  projectRoot,
  requestedPath,
  onRequestedPathConsumed,
  onOpenProjectPath,
  workerThreads,
  onOpenBrowserLink,
}: Props): ReactElement {
  const { t } = useI18n()
  const { active, onChange: onPanelChange } = sidePanel
  const filesOpen = active === 'files'
  const workersOpen = active === 'workers' && workerThreads.length > 0
  const open = filesOpen || workersOpen
  const [expanded, setExpanded] = useState(false)
  const [filePanelOpen, setFilePanelOpen] = useState(true)
  const [filesMounted, setFilesMounted] = useState(filesOpen)
  const [worker, setWorker] = useState<{ id: Nullable<string>; scrollRequest: number }>({
    id: null,
    scrollRequest: 0,
  })
  const [fileChange, setFileChange] = useState<Nullable<FileChangeSummaryListEntry>>(null)
  const [review, setReview] = useState<Nullable<FileChangeSummaryListEntry[]>>(null)
  const hasStage = filesMounted || open
  const layout = useWorkbenchStageLayout({ hasStage, debugOpen, expanded, open })
  const revealFiles = useCallback((): void => onPanelChange('files'), [onPanelChange])
  const openWorker = useCallback(
    (id: string): void => {
      setWorker((current) => ({ id, scrollRequest: current.scrollRequest + 1 }))
      onPanelChange('workers')
    },
    [onPanelChange]
  )
  useEffect(() => {
    if (filesOpen) setFilesMounted(true)
  }, [filesOpen])
  useEffect(() => setExpanded(false), [active])
  useEffect(() => {
    if (projectRoot) setFilePanelOpen(true)
  }, [projectRoot])
  const openFileChange = useCallback(
    (entry: FileChangeSummaryListEntry): void => {
      setReview(null)
      setFileChange(entry)
      revealFiles()
    },
    [revealFiles]
  )
  const reviewFiles = useCallback(
    (entries: FileChangeSummaryListEntry[]): void => {
      setFileChange(null)
      setReview(entries)
      revealFiles()
    },
    [revealFiles]
  )
  const fileActions = {
    onOpenFileChange: openFileChange,
    onOpenProjectPath,
    onReviewFileChanges: reviewFiles,
  }
  const selectedRoot = projectRoot
  const rootLabel = selectedRoot?.split(/[\\/]/).filter(Boolean).at(-1)
  const panelLabel = workersOpen
    ? t('chat.workerThreadsGroupTitle')
    : (rootLabel ?? t('workbench.files'))
  const expandLabel = t(
    workersOpen
      ? expanded
        ? 'workbench.restoreWorkers'
        : 'workbench.expandWorkers'
      : expanded
        ? 'workbench.restoreFiles'
        : 'workbench.expandFiles'
  )
  const closeLabel = t(workersOpen ? 'workbench.hideWorkers' : 'workbench.hideFiles')
  return (
    <section className={styles.root}>
      <div
        ref={layout.contentRef}
        className={styles.content}
        data-has-stage={hasStage}
        data-workspace-stage-expanded={expanded && open}
        data-workspace-stage-open={open}
        style={{ '--chat-workspace-rail-width': `${layout.chatRailWidth}px` } as CSSProperties}
      >
        <div className={styles.chatRail}>
          {children({
            ...fileActions,
            selectedWorkerThreadId: workersOpen ? worker.id : null,
            onOpenWorkerThread: openWorker,
          })}
        </div>
        {hasStage && (
          <>
            <div
              className={styles.workspaceStageResizeHandle}
              data-chat-workspace-stage-splitter="true"
              role="separator"
              aria-orientation="vertical"
              aria-label={t(
                workersOpen ? 'workbench.resizeWorkers' : 'codeViewer.resizeWorkspaceStagePanes'
              )}
              onPointerDown={layout.onStageResizePointerDown}
            />
            <div
              ref={layout.stagePaneRef}
              className={styles.stagePane}
              role="region"
              aria-label={panelLabel}
            >
              <header className={styles.fileStageHeader}>
                <span title={workersOpen ? panelLabel : (selectedRoot ?? panelLabel)}>
                  {panelLabel}
                </span>
                <div>
                  {filesOpen && selectedRoot && (
                    <IconButton
                      size="icon-sm"
                      variant="ghost"
                      label={t('workbench.toggleFileTree')}
                      title={t('workbench.toggleFileTree')}
                      aria-pressed={filePanelOpen}
                      onClick={() => setFilePanelOpen(!filePanelOpen)}
                    >
                      {filePanelOpen ? (
                        <FolderOpenIcon size={16} />
                      ) : (
                        <FolderSimpleIcon size={16} />
                      )}
                    </IconButton>
                  )}
                  <IconButton
                    size="icon-sm"
                    variant="ghost"
                    label={expandLabel}
                    title={expandLabel}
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
                    label={closeLabel}
                    onClick={() => onPanelChange(null)}
                  >
                    <XIcon size={16} />
                  </IconButton>
                </div>
              </header>
              {(filesMounted || filesOpen) && (
                <div className={styles.fileStageBody} hidden={!filesOpen}>
                  <Suspense fallback={<div className={styles.stageLoading} aria-busy="true" />}>
                    {selectedRoot ? (
                      <ProjectFileStage
                        key={`${sessionId}:${selectedRoot}`}
                        sessionId={sessionId}
                        workspaceRootPath={selectedRoot}
                        requestedWorkspacePath={requestedPath}
                        activeWorkspacePath={requestedPath}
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
                      />
                    ) : (
                      <LocalFileStage
                        sessionId={sessionId}
                        requestedWorkspacePath={requestedPath}
                        onRequestedWorkspacePathConsumed={onRequestedPathConsumed}
                      />
                    )}
                  </Suspense>
                </div>
              )}
              {workersOpen && (
                <div className={styles.workerSidebar}>
                  <RenderErrorBoundary
                    scope="worker-sidebar"
                    selfHeal={renderErrorSelfHealPort}
                    fallback={() => <p role="alert">{t('chat.workerThreadDetailLoadFailed')}</p>}
                  >
                    <Suspense fallback={<div className={styles.stageLoading} aria-busy="true" />}>
                      <WorkerAgentSidebar
                        sessionId={sessionId}
                        threads={workerThreads}
                        selectedThreadId={worker.id}
                        onSelectThread={(id) => setWorker((current) => ({ ...current, id }))}
                        scrollRequest={worker.scrollRequest}
                        projectRoot={projectRoot}
                        projectRoots={projectRoots}
                        fileActions={fileActions}
                        onOpenBrowserLink={onOpenBrowserLink}
                      />
                    </Suspense>
                  </RenderErrorBoundary>
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </section>
  )
}
