import { type PointerEvent as ReactPointerEvent, type ReactElement, useEffect, useRef, useState } from 'react'

import { isEmpty } from '@velaros/core'
import { resolveWorkbenchChatWorkspacePath } from '@velaros/workbench/models/chat/workbenchChatWorkspacePath'
import { resolveWorkbenchProjectForRootPath } from '@velaros/workbench/models/project/workbenchProjectResolution'
import {
  readWorkbenchProjects,
  type WorkbenchProject,
} from '@velaros/workbench/models/project/workbenchProjects'

import type { FileChangeSummaryListEntry } from '@components/chat/conversation/files/FileChangeSummaryList'
import { useLatest, useMemoizedFn } from '@hooks/generic'
import {
  type ChatWorkspaceStageFileActions,
  EmptyChatWorkspaceStageFileActions,
} from '@/features/chat/surfaces/chatWorkspaceStageFileActions'
import type { WorkbenchEditorPanelAuxiliaryTab } from '@/features/workbench/components/editor/EditorPanel'
import { WorkbenchEmbeddedKernel } from '@/features/workbench/components/embedded/WorkbenchEmbeddedKernel'
import {
  buildStandaloneWorkbenchEditorChrome,
  buildStandaloneWorkbenchEmbeddedKernelModel,
} from '@/features/workbench/components/embedded/workbenchEmbeddedKernelAdapter'
import type { WorkbenchEmbeddedSessionChangeItem } from '@/features/workbench/components/embedded/workbenchEmbeddedKernelModel'
import { useStandaloneWorkbenchPageModel } from '@/features/workbench/hooks/useStandaloneWorkbenchPageModel'

import styles from '@/styles/features/chat/ChatWorkspaceStageChrome.module.css'

interface ChatWorkspaceWorkbenchStageProps {
  activeWorkspacePath?: LooseOptional<string>
  auxiliaryTabs?: WorkbenchEditorPanelAuxiliaryTab[]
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
  onStageHasEditorTabsChange?: (hasTabs: boolean) => void
  onStageAuxiliaryTabsInactive?: () => void
  requestedFileChangeEntry?: LooseOptional<FileChangeSummaryListEntry>
  requestedReviewFileChangeEntries?: LooseOptional<FileChangeSummaryListEntry[]>
  requestedWorkspacePath?: LooseOptional<string>
  sessionChangeEntries: WorkbenchEmbeddedSessionChangeItem[]
  workspaceRootPath: string
}

export function ChatWorkspaceWorkbenchStage({
  activeWorkspacePath = null,
  auxiliaryTabs = [],
  embeddedChrome,
  onFileActionsChange,
  onRequestedFileChangeConsumed,
  onRequestedReviewFileChangesConsumed,
  onRequestedWorkspacePathConsumed,
  onStageHasEditorTabsChange,
  onStageAuxiliaryTabsInactive,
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
      auxiliaryTabs={auxiliaryTabs}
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
      onStageHasEditorTabsChange={onStageHasEditorTabsChange}
      onStageAuxiliaryTabsInactive={onStageAuxiliaryTabsInactive}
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
    setProject(resolution.project)
  }, [rootPath])

  return project
}

function ChatWorkspaceWorkbenchStageContent({
  activeWorkspacePath,
  auxiliaryTabs,
  embeddedChrome,
  onFileActionsChange,
  onRequestedFileChangeConsumed,
  onRequestedReviewFileChangesConsumed,
  onRequestedWorkspacePathConsumed,
  onStageHasEditorTabsChange,
  onStageAuxiliaryTabsInactive,
  project,
  requestedFileChangeEntry,
  requestedReviewFileChangeEntries,
  requestedWorkspacePath,
  sessionChangeEntries,
}: {
  activeWorkspacePath?: LooseOptional<string>
  auxiliaryTabs: WorkbenchEditorPanelAuxiliaryTab[]
  embeddedChrome: ChatWorkspaceWorkbenchStageProps['embeddedChrome']
  onFileActionsChange: (actions: ChatWorkspaceStageFileActions) => void
  onRequestedFileChangeConsumed?: () => void
  onRequestedReviewFileChangesConsumed?: () => void
  onRequestedWorkspacePathConsumed?: () => void
  onStageHasEditorTabsChange?: (hasTabs: boolean) => void
  onStageAuxiliaryTabsInactive?: () => void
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
    bootstrapProjects: [project],
  })
  const actionsLatest = useLatest(model.actions)
  const workbenchLatest = useLatest(model.workbench)

  const handleWorkbenchChatWorkspacePathOpen = useMemoizedFn(async (
    path: string,
    options: { quiet?: boolean } = {}
  ): Promise<void> => {
    const workbench = workbenchLatest.current
    const activeProject = workbench.activeProject
    if (!activeProject) return

    const relativePath = resolveWorkbenchChatWorkspacePath(path, activeProject.rootPath)
    if (!relativePath || relativePath === '.') return

    await workbench.selectFile(relativePath, options)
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
    const requestedPath = requestedWorkspacePath?.trim()
    const consumeRequestedPath = requestedPath === path ? onRequestedWorkspacePathConsumed : null
    if (lastAutoOpenedPathRef.current === autoOpenKey) {
      consumeRequestedPath?.()
      return
    }
    lastAutoOpenedPathRef.current = autoOpenKey

    void handleWorkbenchChatWorkspacePathOpen(path, { quiet: requestedPath !== path }).then(() =>
      consumeRequestedPath?.()
    )
  }, [
    activeProjectRootPath,
    activeWorkspacePath,
    handleWorkbenchChatWorkspacePathOpen,
    onRequestedWorkspacePathConsumed,
    requestedWorkspacePath,
  ])

  const standaloneEmbeddedModel = model.workbench.activeProject
    ? buildStandaloneWorkbenchEmbeddedKernelModel(
        model,
        buildStandaloneWorkbenchEditorChrome(model),
        { showEditorTopBar: false }
      )
    : null
  const hasEditorTabs = standaloneEmbeddedModel
    ? !isEmpty(standaloneEmbeddedModel.editor.workbenchEditor.openTabs) ||
      !!standaloneEmbeddedModel.editor.diff.activeDiffItem ||
      !!standaloneEmbeddedModel.editor.diff.lightTab ||
      auxiliaryTabs.length > 0 ||
      !!activeWorkspacePath?.trim() ||
      !!requestedFileChangeEntry ||
      !!requestedReviewFileChangeEntries?.length
    : false

  useEffect(() => {
    onStageHasEditorTabsChange?.(hasEditorTabs)
  }, [hasEditorTabs, onStageHasEditorTabsChange])

  if (!standaloneEmbeddedModel) return <div className={styles.stageLoading} aria-busy="true" />

  const standaloneTabs = standaloneEmbeddedModel.editor.tabs
  const standaloneDiff = standaloneEmbeddedModel.editor.diff

  const embeddedModel = {
    ...standaloneEmbeddedModel,
    changes: {
      kind: 'session' as const,
      entries: sessionChangeEntries,
      selectedFilePath: model.workbench.selectedFilePath,
      onOpenFile: (path: string) => {
        onStageAuxiliaryTabsInactive?.()
        return handleWorkbenchChatWorkspacePathOpen(path)
      },
    },
    editor: {
      ...standaloneEmbeddedModel.editor,
      tabs: {
        ...standaloneTabs,
        onSelectOpenFile: (path: string) => {
          onStageAuxiliaryTabsInactive?.()
          standaloneTabs.onSelectOpenFile(path)
        },
      },
      diff: {
        ...standaloneDiff,
        auxiliaryTabs,
        lightTab: standaloneDiff.lightTab
          ? {
              ...standaloneDiff.lightTab,
              onSelect: () => {
                onStageAuxiliaryTabsInactive?.()
                standaloneDiff.lightTab?.onSelect()
              },
            }
          : null,
      },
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
