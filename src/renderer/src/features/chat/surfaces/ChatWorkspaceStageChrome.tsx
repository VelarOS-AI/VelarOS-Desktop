/** 文件与子任务共用右侧布局，编辑器实例在收起时保留。 */
import {
  lazy,
  type ReactElement,
  type ReactNode,
  Suspense,
  useCallback,
  useEffect,
  useState,
} from 'react'
import { FolderOpenIcon } from '@phosphor-icons/react/dist/csr/FolderOpen'
import { FolderSimpleIcon } from '@phosphor-icons/react/dist/csr/FolderSimple'
import type { ProjectRootEntry } from '@velaros/ipc'

import type { FileChangeSummaryListEntry } from '@velaros-ai/ui/conversation'
import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'

import {
  RenderErrorBoundary,
  renderErrorSelfHealPort,
} from '@/components/shell/RenderErrorBoundary'
import { useWorkbenchStageLayout } from '@/features/workbench/useWorkbenchStageLayout'
import { WorkbenchStage } from '@/features/workbench/WorkbenchStage'
import type { WorkbenchSidePanelControl } from '@/features/workbench/workbenchSidePanel'
import type { ChatWorkerThread } from '@/hooks/chat/runtime/models/chatTypes'
import { useI18n } from '@/i18n/core/I18nContext'

import type { ChatWorkspaceStageActions } from './chatWorkspaceStageFileActions'

import styles from '@/styles/features/chat/ChatWorkspaceStageChrome.module.css'

const ProjectFileStage = lazy(async () => ({
  default: (await import('@/features/workbench/ProjectFileStage')).ProjectFileStage,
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
  workerThreads: ChatWorkerThread[]
  onOpenBrowserLink(url: string): Promise<void>
  onSelectFileProject(root: string): Promise<boolean>
}
export function ChatWorkspaceStageChrome({
  sessionId,
  children,
  sidePanel,
  debugOpen,
  projectRoots,
  projectRoot,
  workerThreads,
  onOpenBrowserLink,
  onSelectFileProject,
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
  const [requestedFiles, setRequestedFiles] = useState<Array<{ path: string }>>([])
  const [fileChange, setFileChange] = useState<Nullable<FileChangeSummaryListEntry>>(null)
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
  const openProjectPath = useCallback(
    (path: string): void => {
      setRequestedFiles((current) => [...current, { path }])
      if (!layout.isFilePanelInline) setFilePanelOpen(false)
      revealFiles()
    },
    [layout.isFilePanelInline, revealFiles]
  )
  const consumeRequestedFiles = useCallback((dispatched: ReadonlyArray<{ path: string }>): void => {
    const consumed = new Set(dispatched)
    setRequestedFiles((current) => current.filter((request) => !consumed.has(request)))
  }, [])
  const openFileChange = useCallback(
    (entry: FileChangeSummaryListEntry): void => {
      setFileChange(entry)
      revealFiles()
    },
    [revealFiles]
  )
  const reviewFiles = useCallback(
    async (entries: FileChangeSummaryListEntry[]): Promise<void> => {
      const root = entries[0]?.rootPath
      if (!root || !(await onSelectFileProject(root))) return

      setFilePanelOpen(true)
      revealFiles()
    },
    [onSelectFileProject, revealFiles]
  )
  const fileActions = {
    onOpenFileChange: openFileChange,
    onOpenProjectPath: openProjectPath,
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
    <WorkbenchStage
      layout={layout}
      hasStage={hasStage}
      open={open}
      expanded={expanded}
      onExpand={setExpanded}
      onClose={() => onPanelChange(null)}
      panelLabel={panelLabel}
      panelTitle={workersOpen ? panelLabel : (selectedRoot ?? panelLabel)}
      expandLabel={expandLabel}
      closeLabel={closeLabel}
      resizeLabel={t(
        workersOpen ? 'workbench.resizeWorkers' : 'codeViewer.resizeWorkspaceStagePanes'
      )}
      rail={children({
        ...fileActions,
        selectedWorkerThreadId: workersOpen ? worker.id : null,
        onOpenWorkerThread: openWorker,
      })}
      toolbar={
        filesOpen &&
        selectedRoot && (
          <IconButton
            size="icon-sm"
            variant="ghost"
            label={t('workbench.toggleFileTree')}
            title={t('workbench.toggleFileTree')}
            aria-pressed={filePanelOpen}
            onClick={() => setFilePanelOpen(!filePanelOpen)}
          >
            {filePanelOpen ? <FolderOpenIcon size={16} /> : <FolderSimpleIcon size={16} />}
          </IconButton>
        )
      }
    >
      {(filesMounted || filesOpen) && (
        <div className={styles.fileStageBody} hidden={!filesOpen}>
          <Suspense fallback={<div className={styles.stageLoading} aria-busy="true" />}>
            <ProjectFileStage
              sessionId={sessionId}
              workspaceRootPath={selectedRoot}
              projectRoots={projectRoots}
              requestedFiles={requestedFiles}
              requestedFileChangeEntry={fileChange}
              embeddedChrome={{
                filePanelWidth: layout.filePanelWidth,
                isFilePanelInline: layout.isFilePanelInline,
                isFilePanelOpen: filePanelOpen,
                onFilePanelResizePointerDown: layout.onFilePanelResizePointerDown,
              }}
              onRequestedFileChangeConsumed={() => setFileChange(null)}
              onRequestedFilesConsumed={consumeRequestedFiles}
            />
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
    </WorkbenchStage>
  )
}
