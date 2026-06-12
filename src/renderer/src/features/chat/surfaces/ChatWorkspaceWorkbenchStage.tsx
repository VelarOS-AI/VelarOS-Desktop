import { type ReactElement, useEffect, useRef, useState } from 'react'
import { FolderIcon, GitCommitIcon } from '@phosphor-icons/react'

import { platformCompatibility } from '@velaros/core/utils/PlatformCompatibilityHelper'
import { IconButton } from '@velaros/ui/primitives/buttons/IconButton'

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
import type {
  WorkbenchEmbeddedKernelLeftMode,
  WorkbenchEmbeddedSessionChangeItem,
} from '@/features/workbench/components/embedded/workbenchEmbeddedKernelModel'
import { useStandaloneWorkbenchPageModel } from '@/features/workbench/hooks/useStandaloneWorkbenchPageModel'
import { resolveWorkbenchProjectForRootPath } from '@/features/workbench/models/project/workbenchProjectResolution'
import {
  readWorkbenchProjects,
  saveWorkbenchProjects,
  type WorkbenchProject,
} from '@/features/workbench/models/project/workbenchProjects'
import { useI18n } from '@/i18n'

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
  onFileActionsChange: (actions: ChatWorkspaceStageFileActions) => void
  sessionChangeEntries: WorkbenchEmbeddedSessionChangeItem[]
  workspaceRootPath: string
}

export function ChatWorkspaceWorkbenchStage({
  activeWorkspacePath = null,
  onFileActionsChange,
  sessionChangeEntries,
  workspaceRootPath,
}: ChatWorkspaceWorkbenchStageProps): ReactElement {
  const project = useWorkspaceWorkbenchProject(workspaceRootPath)

  if (!project) return <div className={styles.stageLoading} aria-busy="true" />

  return (
    <ChatWorkspaceWorkbenchStageContent
      key={project.id}
      activeWorkspacePath={activeWorkspacePath}
      project={project}
      sessionChangeEntries={sessionChangeEntries}
      onFileActionsChange={onFileActionsChange}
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
  onFileActionsChange,
  project,
  sessionChangeEntries,
}: {
  activeWorkspacePath?: LooseOptional<string>
  onFileActionsChange: (actions: ChatWorkspaceStageFileActions) => void
  project: WorkbenchProject
  sessionChangeEntries: WorkbenchEmbeddedSessionChangeItem[]
}): ReactElement {
  const { t } = useI18n()
  const [leftMode, setLeftMode] = useState<WorkbenchEmbeddedKernelLeftMode>('files')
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
    const path = activeWorkspacePath?.trim()
    if (!path || !activeProjectRootPath) return

    const autoOpenKey = `${activeProjectRootPath}:${path}`
    if (lastAutoOpenedPathRef.current === autoOpenKey) return
    lastAutoOpenedPathRef.current = autoOpenKey

    void handleWorkbenchChatWorkspacePathOpen(path)
  }, [activeProjectRootPath, activeWorkspacePath, handleWorkbenchChatWorkspacePathOpen])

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
      <div className={styles.stageModeRail} role="toolbar" aria-label={t('workbench.leftToolWindows')}>
        <IconButton
          variant="ghost"
          size="icon-sm"
          className={styles.stageModeButton}
          title={t('workbench.projectView')}
          label={t('workbench.projectView')}
          data-active={leftMode === 'files' ? 'true' : 'false'}
          onClick={() => setLeftMode('files')}
        >
          <FolderIcon size={18} weight="duotone" />
        </IconButton>
        <IconButton
          variant="ghost"
          size="icon-sm"
          className={styles.stageModeButton}
          title={t('workbench.commitToolWindow')}
          label={t('workbench.commitToolWindow')}
          data-active={leftMode === 'changes' ? 'true' : 'false'}
          onClick={() => setLeftMode('changes')}
        >
          <GitCommitIcon size={18} />
        </IconButton>
      </div>
      <WorkbenchEmbeddedKernel model={embeddedModel} leftMode={leftMode} />
    </div>
  )
}
