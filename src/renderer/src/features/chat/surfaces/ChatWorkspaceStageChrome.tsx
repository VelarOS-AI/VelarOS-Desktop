/** 文件与子任务共用右侧页签栏，收起时保留编辑器实例。 */
import {
  lazy,
  type ReactElement,
  type ReactNode,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react'
import { FolderOpenIcon } from '@phosphor-icons/react/dist/csr/FolderOpen'
import { FolderSimpleIcon } from '@phosphor-icons/react/dist/csr/FolderSimple'
import { RobotIcon } from '@phosphor-icons/react/dist/csr/Robot'
import type { ProjectRootEntry } from '@velaros/ipc'

import type { FileChangeSummaryListEntry } from '@velaros-ai/ui/conversation'
import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'

import {
  RenderErrorBoundary,
  renderErrorSelfHealPort,
} from '@/components/shell/RenderErrorBoundary'
import { DesktopFeatureIds } from '@/features/features/featureAvailability'
import { useFeatureEnabled } from '@/features/features/useFeatureCatalog'
import type {
  CodeViewerAuxiliaryTab,
  CodeViewerFileRequest,
} from '@/features/codeViewer/codeViewerTypes'
import { getSavedFilePanelOpen } from '@/features/codeViewer/useCodeViewerTabs'
import { useWorkbenchStageLayout } from '@/features/workbench/useWorkbenchStageLayout'
import { WorkbenchStage } from '@/features/workbench/WorkbenchStage'
import type { WorkbenchSidePanelControl } from '@/features/workbench/workbenchSidePanel'
import type { ChatWorkerThread } from '@/hooks/chat/runtime/models/chatTypes'
import { useI18n } from '@/i18n/core/I18nContext'
import { projectConversationWorkerThreadForUi } from '@/runtime/conversation/projectProductConversationForUi'
import { formatWorkerThreadDisplayName } from '@/utils/chat/workerThreadDisplay.utils'

import type { ChatWorkspaceStageActions } from './chatWorkspaceStageFileActions'

import styles from '@/styles/features/chat/ChatWorkspaceStageChrome.module.css'

const ProjectFileStage = lazy(async () => ({
  default: (await import('@/features/workbench/ProjectFileStage')).ProjectFileStage,
}))
const WorkerThreadEditorPanel = lazy(async () => ({
  default: (await import('@/components/chat/conversation/worker-threads/WorkerThreadEditorPanel'))
    .WorkerThreadEditorPanel,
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
  const projectsEnabled = useFeatureEnabled(DesktopFeatureIds.project)
  const { onChange: onPanelChange } = sidePanel
  const [expanded, setExpanded] = useState(false)
  const [filePanelOpen, setFilePanelOpen] = useState(() => getSavedFilePanelOpen(sessionId) ?? true)
  const previousProject = useRef(projectRoot)
  const [tabHost, setTabHost] = useState<Nullable<HTMLDivElement>>(null)
  const [mounted, setMounted] = useState(sidePanel.open)
  const [openedThreads, setOpenedThreads] = useState<string[]>([])
  const [activeThreadId, setActiveThreadId] = useState<Nullable<string>>(null)
  const [requestedFiles, setRequestedFiles] = useState<Array<CodeViewerFileRequest>>([])
  const [fileChange, setFileChange] = useState<Nullable<FileChangeSummaryListEntry>>(null)
  const open = sidePanel.open && (projectsEnabled || !!activeThreadId)
  const hasStage = (projectsEnabled && mounted) || open
  const layout = useWorkbenchStageLayout({ hasStage, debugOpen, expanded, open })
  const revealFiles = useCallback((): void => {
    setActiveThreadId(null)
    onPanelChange(true)
  }, [onPanelChange])
  const openWorker = useCallback(
    (id: string): void => {
      setOpenedThreads((current) => (current.includes(id) ? current : [...current, id]))
      setActiveThreadId(id)
      if (!layout.isFilePanelInline) setFilePanelOpen(false)
      onPanelChange(true)
    },
    [layout.isFilePanelInline, onPanelChange]
  )
  useEffect(() => {
    if (open) setMounted(true)
    else setExpanded(false)
  }, [open])
  useEffect(() => {
    if (!projectRoot) return
    // 会话资源异步抵达时，保留之前的文件树开合，避免浮层遮住恢复的文件。
    if (previousProject.current && previousProject.current !== projectRoot) setFilePanelOpen(true)
    previousProject.current = projectRoot
  }, [projectRoot])
  const openProjectPath = useCallback(
    (path: string, focusLine?: number, mediaType?: string): void => {
      setRequestedFiles((current) => [...current, { path, focusLine, mediaType }])
      if (!layout.isFilePanelInline) setFilePanelOpen(false)
      revealFiles()
    },
    [layout.isFilePanelInline, revealFiles]
  )
  const consumeRequestedFiles = useCallback(
    (dispatched: ReadonlyArray<CodeViewerFileRequest>): void => {
      const consumed = new Set(dispatched)
      setRequestedFiles((current) => current.filter((request) => !consumed.has(request)))
    },
    []
  )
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
  const fileActions = projectsEnabled
    ? {
        onOpenFileChange: openFileChange,
        onOpenProjectPath: openProjectPath,
        onReviewFileChanges: reviewFiles,
      }
    : {}
  const auxiliaryTabs: CodeViewerAuxiliaryTab[] = openedThreads.flatMap((id, index) => {
    const source = workerThreads.find((thread) => thread.threadId === id)
    if (!source) return []
    const thread = projectConversationWorkerThreadForUi(source)
    return [
      {
        kind: 'auxiliary',
        id: `worker:${id}`,
        label: formatWorkerThreadDisplayName(thread, index, t),
        icon: <RobotIcon size={14} />,
        active: activeThreadId === id,
        onSelect: () => openWorker(id),
        onClose: () => {
          const remaining = openedThreads.filter((item) => item !== id)
          setOpenedThreads(remaining)
          if (activeThreadId === id) setActiveThreadId(remaining[index] ?? remaining.at(-1) ?? null)
        },
        content: (
          <RenderErrorBoundary
            key={id}
            scope="worker-tab"
            selfHeal={renderErrorSelfHealPort}
            fallback={() => <p role="alert">{t('chat.workerThreadDetailLoadFailed')}</p>}
          >
            <Suspense fallback={<div className={styles.stageLoading} aria-busy="true" />}>
              <WorkerThreadEditorPanel
                sessionId={sessionId}
                thread={thread}
                activeProjectRoot={projectRoot}
                projectRoots={projectRoots}
                onOpenBrowserLink={onOpenBrowserLink}
                {...fileActions}
              />
            </Suspense>
          </RenderErrorBoundary>
        ),
      },
    ]
  })
  const selectedRoot = projectRoot
  const rootLabel = selectedRoot?.split(/[\\/]/).filter(Boolean).at(-1)
  const panelLabel = rootLabel ?? t('workbench.files')
  return (
    <WorkbenchStage
      layout={layout}
      railRef={sidePanel.onChatRailChange}
      tabHostRef={setTabHost}
      hasStage={hasStage}
      open={open}
      expanded={expanded}
      onExpand={setExpanded}
      onClose={() => onPanelChange(false)}
      panelLabel={panelLabel}
      panelTitle={selectedRoot ?? panelLabel}
      expandLabel={t(expanded ? 'workbench.restoreFiles' : 'workbench.expandFiles')}
      closeLabel={t('workbench.hideFiles')}
      resizeLabel={t('codeViewer.resizeWorkspaceStagePanes')}
      rail={children({
        ...fileActions,
        selectedWorkerThreadId: open ? activeThreadId : null,
        onOpenWorkerThread: openWorker,
      })}
      toolbar={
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
      {projectsEnabled ? (
        <Suspense fallback={<div className={styles.stageLoading} aria-busy="true" />}>
          <ProjectFileStage
            sessionId={sessionId}
            tabHost={tabHost}
            auxiliaryTabs={auxiliaryTabs}
            onActivateFile={() => setActiveThreadId(null)}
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
      ) : (
        auxiliaryTabs.find((tab) => tab.active)?.content
      )}
    </WorkbenchStage>
  )
}
