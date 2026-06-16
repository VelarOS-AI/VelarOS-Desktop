import { type PointerEvent as ReactPointerEvent, type ReactElement, useEffect, useRef, useState } from 'react'

import { platformCompatibility } from '@velaros/core/utils/PlatformCompatibilityHelper'

import type { FileChangeSummaryListEntry } from '@components/chat/conversation/files/FileChangeSummaryList'
import { useLatest, useMemoizedFn } from '@hooks/generic'
import {
  type ChatWorkspaceStageFileActions,
  EmptyChatWorkspaceStageFileActions,
} from '@/features/chat/surfaces/chatWorkspaceStageFileActions'
import { WorkbenchEmbeddedKernel } from '@/features/workbench/components/embedded/WorkbenchEmbeddedKernel'
import {
  buildStandaloneWorkbenchEditorChrome,
  buildStandaloneWorkbenchEmbeddedKernelModel,
} from '@/features/workbench/components/embedded/workbenchEmbeddedKernelAdapter'
import type { WorkbenchEmbeddedSessionChangeItem } from '@/features/workbench/components/embedded/workbenchEmbeddedKernelModel'
import { useStandaloneWorkbenchPageModel } from '@/features/workbench/hooks/useStandaloneWorkbenchPageModel'
import { resolveWorkbenchProjectForRootPath } from '@/features/workbench/models/project/workbenchProjectResolution'
import {
  readWorkbenchProjects,
  saveWorkbenchProjects,
  type WorkbenchProject,
} from '@/features/workbench/models/project/workbenchProjects'

import styles from '@/styles/features/chat/ChatWorkspaceStageChrome.module.css'

function resolveStageWorkbenchRelativePath(
  path: string,
  projectRoot: string
): Nullable<string> {
  const trimmedPath = path.trim()
  if (!trimmedPath) return null

  if (!platformCompatibility.isAbsolutePathText(trimmedPath)) return platformCompatibility.stripLeadingPathTextSeparators(trimmedPath.replace(/^\.\//, ''))

  const normalizedPath = platformCompatibility.normalizePathTextForComparison(trimmedPath)
  const normalizedRoot = platformCompatibility.normalizePathTextForComparison(projectRoot)

  if (normalizedPath === normalizedRoot) return '.'
  if (!normalizedPath.startsWith(`${normalizedRoot}/`)) return null

  return normalizedPath.slice(normalizedRoot.length).replace(/^\/+/, '')
}

interface ChatWorkspaceWorkbenchStageProps {
  activeWorkspacePath?: LooseOptional<string>
  embeddedChrome: {
    filePanelWidth: number
    isFilePanelInline: boolean
    isFilePanelOpen: boolean
    onFilePanelResizePointerDown: (event: ReactPointerEvent<HTMLDivElement>) => void
  }
  onFileActionsChange: (actions: ChatWorkspaceStageFileActions) => void
  onRequestedFileChangeConsumed?: () => void
  onRequestedReviewFileChangesConsumed?: () => void
  onRequestedWorkspacePathConsumed?: () => void
  requestedFileChangeEntry?: LooseOptional<FileChangeSummaryListEntry>
  requestedReviewFileChangeEntries?: LooseOptional<FileChangeSummaryListEntry[]>
  requestedWorkspacePath?: LooseOptional<string>
  sessionChangeEntries: WorkbenchEmbeddedSessionChangeItem[]
  workspaceRootPath: string
}

export function ChatWorkspaceWorkbenchStage({
  activeWorkspacePath = null,
  embeddedChrome,
  onFileActionsChange,
  onRequestedFileChangeConsumed,
  onRequestedReviewFileChangesConsumed,
  onRequestedWorkspacePathConsumed,
  requestedFileChangeEntry = null,
  requestedReviewFileChangeEntries = null,
  requestedWorkspacePath = null,
  sessionChangeEntries,
  workspaceRootPath,
}: ChatWorkspaceWorkbenchStageProps): ReactElement {
  const project = useWorkspaceWorkbenchProject(workspaceRootPath)

  if (!project) return <div className={styles.stageLoading} aria-busy="true" />

  return (
    <ChatWorkspaceWorkbenchStageContent
      key={project.id}
      activeWorkspacePath={activeWorkspacePath}
      embeddedChrome={embeddedChrome}
      project={project}
      requestedFileChangeEntry={requestedFileChangeEntry}
      requestedReviewFileChangeEntries={requestedReviewFileChangeEntries}
      requestedWorkspacePath={requestedWorkspacePath}
      sessionChangeEntries={sessionChangeEntries}
      onFileActionsChange={onFileActionsChange}
      onRequestedFileChangeConsumed={onRequestedFileChangeConsumed}
      onRequestedReviewFileChangesConsumed={onRequestedReviewFileChangesConsumed}
      onRequestedWorkspacePathConsumed={onRequestedWorkspacePathConsumed}
    />
  )
}

function useWorkspaceWorkbenchProject(rootPath: string): Nullable<WorkbenchProject> {
  const [project, setProject] = useState<Nullable<WorkbenchProject>>(null)

  useEffect(() => {
    if (!rootPath) {
      setProject(null)
      return
    }

    const resolution = resolveWorkbenchProjectForRootPath(rootPath, readWorkbenchProjects())
    saveWorkbenchProjects(resolution.projects)
    setProject(resolution.project)
  }, [rootPath])

  return project
}

function ChatWorkspaceWorkbenchStageContent({
  activeWorkspacePath,
  embeddedChrome,
  onFileActionsChange,
  onRequestedFileChangeConsumed,
  onRequestedReviewFileChangesConsumed,
  onRequestedWorkspacePathConsumed,
  project,
  requestedFileChangeEntry,
  requestedReviewFileChangeEntries,
  requestedWorkspacePath,
  sessionChangeEntries,
}: {
  activeWorkspacePath?: LooseOptional<string>
  embeddedChrome: ChatWorkspaceWorkbenchStageProps['embeddedChrome']
  onFileActionsChange: (actions: ChatWorkspaceStageFileActions) => void
  onRequestedFileChangeConsumed?: () => void
  onRequestedReviewFileChangesConsumed?: () => void
  onRequestedWorkspacePathConsumed?: () => void
  project: WorkbenchProject
  requestedFileChangeEntry?: LooseOptional<FileChangeSummaryListEntry>
  requestedReviewFileChangeEntries?: LooseOptional<FileChangeSummaryListEntry[]>
  requestedWorkspacePath?: LooseOptional<string>
  sessionChangeEntries: WorkbenchEmbeddedSessionChangeItem[]
}): ReactElement {
  const lastAutoOpenedPathRef = useRef<Nullable<string>>(null)
  const model = useStandaloneWorkbenchPageModel({
    lockedProjectId: project.id,
    surface: 'embedded',
  })
  const actionsLatest = useLatest(model.actions)
  const workbenchLatest = useLatest(model.workbench)

  const handleWorkbenchChatWorkspacePathOpen = useMemoizedFn(async (path: string): Promise<void> => {
    const workbench = workbenchLatest.current
    const activeProject = workbench.activeProject
    if (!activeProject) return

    const relativePath = resolveStageWorkbenchRelativePath(path, activeProject.rootPath)
    if (!relativePath || relativePath === '.') return

    await workbench.selectFile(relativePath)
  })
  const activeProjectRootPath = model.workbench.activeProject?.rootPath ?? ''

  useEffect(() => {
    onFileActionsChange({
      onOpenFileChange: (entry) =>
        actionsLatest.current.handleWorkbenchChatFileChangeOpen(entry),
      onOpenWorkspacePath: handleWorkbenchChatWorkspacePathOpen,
      onReviewFileChanges: (entries) =>
        actionsLatest.current.handleWorkbenchChatFileChangesReview(entries),
    })

    return () => {
      onFileActionsChange(EmptyChatWorkspaceStageFileActions)
    }
  }, [actionsLatest, handleWorkbenchChatWorkspacePathOpen, onFileActionsChange])

  useEffect(() => {
    if (!requestedFileChangeEntry) return

    void actionsLatest.current
      .handleWorkbenchChatFileChangeOpen(requestedFileChangeEntry)
      .finally(() => onRequestedFileChangeConsumed?.())
  }, [actionsLatest, onRequestedFileChangeConsumed, requestedFileChangeEntry])

  useEffect(() => {
    if (!requestedReviewFileChangeEntries?.length) return

    void actionsLatest.current
      .handleWorkbenchChatFileChangesReview(requestedReviewFileChangeEntries)
      .finally(() => onRequestedReviewFileChangesConsumed?.())
  }, [actionsLatest, onRequestedReviewFileChangesConsumed, requestedReviewFileChangeEntries])

  useEffect(() => {
    const path = activeWorkspacePath?.trim()
    if (!path || !activeProjectRootPath) return

    const autoOpenKey = `${activeProjectRootPath}:${path}`
    if (lastAutoOpenedPathRef.current === autoOpenKey) return
    lastAutoOpenedPathRef.current = autoOpenKey

    const requestedPath = requestedWorkspacePath?.trim()
    const consumeRequestedPath = requestedPath === path ? onRequestedWorkspacePathConsumed : null
    void handleWorkbenchChatWorkspacePathOpen(path).then(() => consumeRequestedPath?.())
  }, [
    activeProjectRootPath,
    activeWorkspacePath,
    handleWorkbenchChatWorkspacePathOpen,
    onRequestedWorkspacePathConsumed,
    requestedWorkspacePath,
  ])

  if (!model.workbench.activeProject) return <div className={styles.stageLoading} aria-busy="true" />

  const standaloneEmbeddedModel = buildStandaloneWorkbenchEmbeddedKernelModel(
    model,
    buildStandaloneWorkbenchEditorChrome(model),
    { showEditorTopBar: false }
  )
  const embeddedModel = {
    ...standaloneEmbeddedModel,
    changes: {
      kind: 'session' as const,
      entries: sessionChangeEntries,
      selectedFilePath: model.workbench.selectedFilePath,
      onOpenFile: handleWorkbenchChatWorkspacePathOpen,
    },
  }

  return (
    <div className={styles.embeddedWorkbench}>
      <WorkbenchEmbeddedKernel
        model={embeddedModel}
        leftMode="files"
        embeddedChrome={embeddedChrome}
      />
    </div>
  )
}
