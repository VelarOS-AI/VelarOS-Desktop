/**
 * 工作台路由页面；IDE surface 装配层在此组合，子模块在 `@/features/workbench`。
 */
import { type ReactElement, useEffect, useMemo, useRef, useState } from 'react'
import {
  FolderIcon,
  GitBranchIcon,
  GitCommitIcon,
  PlayIcon,
  TerminalWindowIcon,
  WarningCircleIcon,
} from '@phosphor-icons/react'
import { StyleUtils } from '@utils'
import { useNavigate } from 'react-router-dom'

import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  IconButton,
  Paragraph,
  Title,
} from '@velaros/ui-foundation'

import { SystemDefaultEditorLightId } from '@shared/constants/defaultEditor'
import { AppError } from '@shared/error'
import { Result } from '@shared/result'
import type {
  SystemFileChangePreviewResult,
  WorkbenchProjectAiIndexStatus,
  WorkbenchReadFileResult,
} from '@shared/types'
import { platformCompatibility } from '@shared/utils/PlatformCompatibilityHelper'
import type { FileChangeSummaryListEntry } from '@components/chat/conversation/files/FileChangeSummaryList'
import { useSystemConfig } from '@hooks/app/provider/AppConfigProvider'
import { useChat } from '@hooks/chat'
import { useStableGlobalMessageTranslate } from '@hooks/useStableMessaging'
import { useWorkspaceFilesChangedRefresh } from '@hooks/workspace/useWorkspaceFilesChangedRefresh'
import { getPagePath } from '@utils/app/layout.utils'
import {
  buildWorkbenchContentSearchMatches,
  ChangesPanel,
  CodeInsightPanel,
  CommandPanel,
  CommitPanel,
  FilePanel,
  getWorkbenchCommandStatusLabel,
  ProjectManager,
  QuickOpen,
  RightToolStrip,
  StatusBar,
  useWorkbenchAgentWorkspaceSignalsReporting,
  useWorkbenchChatChangePreview,
  useWorkbenchController,
  useWorkbenchEditorNavigationState,
  useWorkbenchGitChangeActions,
  useWorkbenchGitState,
  useWorkbenchKeyboardShortcuts,
  useWorkbenchKeymapController,
  useWorkbenchLayoutController,
  useWorkbenchPreferences,
  useWorkbenchProjectController,
  useWorkbenchProjectGitSettings,
  useWorkbenchProjectWindowActions,
  useWorkbenchStandaloneProjectSync,
  useWorkbenchSurfaceState,
  useWorkbenchTopRunControl,
} from '@/features/workbench'
import { WorkbenchChatPanel } from '@/features/workbench/components/chat/WorkbenchChatPanel'
import { CodeGraphDialog } from '@/features/workbench/components/codeGraph/CodeGraphDialog'
import { EditorPanel } from '@/features/workbench/components/editor/EditorPanel'
import { WorkbenchSettingsDialog } from '@/features/workbench/components/settings/WorkbenchSettingsDialog'
import type { BottomTool } from '@/features/workbench/components/terminal/CommandPanel'
import {
  clearWorkbenchProjectAiIndexDecision,
  getWorkbenchProjectAiIndexDecision,
  setWorkbenchProjectAiIndexDecision,
} from '@/features/workbench/models/project/workbenchProjectAiIndexDecision'
import type { WorkbenchLightEditorTab } from '@/features/workbench/types/workbenchTypes'
import { useI18n } from '@/i18n'
import { rendererIpc } from '@/ipc'

import styles from '@/styles/features/workbench/WorkbenchPage.module.css'

const cx = StyleUtils.bindCx(styles)

const LIGHT_FILE_PREVIEW_MAX_CHARS = 300_000
const WORKBENCH_NATIVE_AI_RULES_PATH = '.velar/rules.md'
const log = Log.tag('workbench-page')

interface WorkbenchPageProps {
  standalone?: boolean
  lockedProjectId?: LooseOptional<string>
}

function WorkbenchPage({
  standalone = false,
  lockedProjectId = null,
}: WorkbenchPageProps): ReactElement {
  if (!standalone) {
    return <WorkbenchProjectManagerRoute />
  }

  return <StandaloneWorkbenchPage lockedProjectId={lockedProjectId} />
}

export default WorkbenchPage

function WorkbenchProjectManagerRoute(): ReactElement {
  const project = useWorkbenchProjectController()
  const { openProjectWindow } = useWorkbenchProjectWindowActions()

  async function addProjectFromManager(): Promise<void> {
    await project.addProject(openProjectWindow)
  }

  return (
    <ProjectManager
      projects={project.sortedProjects}
      isPicking={project.isPicking}
      onAddProject={() => void addProjectFromManager()}
      onOpenProject={(nextProject) => void openProjectWindow(nextProject)}
      onRemoveProject={project.removeProject}
    />
  )
}

function normalizeWorkspaceRoot(root: LooseOptional<string>): string {
  return (root ?? '').replace(/[\\/]+$/, '')
}

function countLines(content: string): number {
  return content ? content.split('\n').length : 1
}

function getTextSize(content: string): number {
  return new TextEncoder().encode(content).length
}

function getLatestFileChangePreview(
  entry: FileChangeSummaryListEntry
): Nullable<SystemFileChangePreviewResult> {
  return toNullable(entry.previews?.at(-1))
}

function buildLightTabFromChangePreview(
  entry: FileChangeSummaryListEntry,
  projectRoot: string
): Nullable<WorkbenchLightEditorTab> {
  const preview = getLatestFileChangePreview(entry)
  if (!preview) {
    return null
  }

  const content = preview.rolledBack ? preview.beforeContent : preview.afterContent
  return {
    id: `${projectRoot}\0${entry.path}`,
    projectRoot,
    path: entry.path,
    content,
    size: getTextSize(content),
    modifiedAt: null,
    totalLines: countLines(content),
    truncated: false,
  }
}

function buildLightTabFromReadFile(file: WorkbenchReadFileResult): WorkbenchLightEditorTab {
  return {
    id: `${file.projectRoot}\0${file.path}`,
    projectRoot: file.projectRoot,
    path: file.path,
    content: file.content,
    size: file.size,
    modifiedAt: file.modifiedAt,
    totalLines: file.totalLines,
    truncated: file.truncated,
  }
}

function findFileChangeReviewEntry({
  activeProjectRoot,
  entries,
}: {
  activeProjectRoot: string
  entries: FileChangeSummaryListEntry[]
}): Nullable<FileChangeSummaryListEntry> {
  const activeRoot = normalizeWorkspaceRoot(activeProjectRoot)

  for (const entry of [...entries].reverse()) {
    const entryRoot = normalizeWorkspaceRoot(entry.rootPath)
    if (entryRoot && entryRoot !== activeRoot) {
      continue
    }

    return entry
  }

  return toNullable(entries.at(-1))
}

function getFileChangeOpenPath(entry: FileChangeSummaryListEntry): string {
  if (!entry.rootPath || platformCompatibility.isAbsolutePathText(entry.path)) {
    return entry.path
  }

  return platformCompatibility.joinPathText(entry.rootPath, entry.path)
}

function ProjectAiIndexDetailsDialog({
  open,
  projectName,
  projectRoot,
  status,
  skipped,
  isStarting,
  onOpenChange,
  onOpenProjectMemory,
  onStartProjectAiIndex,
}: {
  open: boolean
  projectName: string
  projectRoot: string
  status: Nullable<WorkbenchProjectAiIndexStatus>
  skipped: boolean
  isStarting: boolean
  onOpenChange: (open: boolean) => void
  onOpenProjectMemory: () => void
  onStartProjectAiIndex: () => void
}): ReactElement {
  const { locale, t } = useI18n()
  const running = isStarting || status?.status === 'indexing'
  const actionDisabled = running || status?.status === 'disabled'
  const rows = [
    {
      label: t('workbench.aiIndexDetailsStatus'),
      value: getProjectAiIndexDetailsStatusLabel(status, skipped, t),
    },
    {
      label: t('workbench.aiIndexDetailsPhase'),
      value: status ? getProjectAiIndexDetailsPhaseLabel(status.phase, t) : null,
    },
    {
      label: t('workbench.aiIndexDetailsProgress'),
      value: status
        ? t('workbench.aiIndexDetailsProgressValue', {
            scanned: status.scannedFiles,
            indexed: status.indexedFiles,
            skipped: status.skippedFiles,
          })
        : null,
    },
    {
      label: t('workbench.aiIndexDetailsMemoryId'),
      value: status?.memoryId,
    },
    {
      label: t('workbench.aiIndexDetailsIndexedAt'),
      value: formatProjectAiIndexTimestamp(locale, status?.indexedAt),
    },
    {
      label: t('workbench.aiIndexDetailsStartedAt'),
      value: formatProjectAiIndexTimestamp(locale, status?.startedAt),
    },
    {
      label: t('workbench.aiIndexDetailsUpdatedAt'),
      value: formatProjectAiIndexTimestamp(locale, status?.updatedAt),
    },
    {
      label: t('workbench.aiIndexDetailsPackageName'),
      value: status?.packageName,
    },
    {
      label: t('workbench.aiIndexDetailsPackageManager'),
      value: status?.packageManager,
    },
    {
      label: t('workbench.aiIndexDetailsKeyFiles'),
      value: status ? String(status.keyFileCount) : null,
    },
    {
      label: t('workbench.aiIndexDetailsCommands'),
      value: status ? String(status.likelyCommandCount) : null,
    },
    {
      label: t('workbench.aiIndexDetailsSourceRoots'),
      value: status ? String(status.sourceRootCount) : null,
    },
    {
      label: t('workbench.aiIndexDetailsLanguages'),
      value: status && !status.languages.isEmpty ? status.languages.join(', ') : null,
    },
    ...(status?.codeIndex
      ? [
          {
            label: 'Code index provider',
            value: `${status.codeIndex.providerLabel} (${status.codeIndex.providerId})`,
          },
          {
            label: 'Code index version',
            value: status.codeIndex.version,
          },
          {
            label: 'Code index initialized',
            value: status.codeIndex.initialized ? 'yes' : 'no',
          },
          {
            label: 'Code index skipped (below line threshold)',
            value: status.codeIndex.skipped ? 'yes' : null,
          },
          {
            label: 'Code index watching',
            value: status.codeIndex.watching ? 'yes' : 'no',
          },
          {
            label: 'Code graph stats',
            value: `${status.codeIndex.fileCount} files / ${status.codeIndex.nodeCount} nodes / ${status.codeIndex.edgeCount} edges`,
          },
          {
            label: 'Code index frameworks',
            value:
              !status.codeIndex.frameworks.isEmpty
                ? status.codeIndex.frameworks.join(', ')
                : null,
          },
          {
            label: 'Code index backend',
            value: status.codeIndex.backend,
          },
          {
            label: 'Code index journal',
            value: status.codeIndex.journalMode,
          },
          {
            label: 'Code index pending files',
            value: String(status.codeIndex.pendingFileCount),
          },
          {
            label: 'Code index last error',
            value: status.codeIndex.lastError,
          },
        ]
      : []),
  ]

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={styles.aiIndexDetailsDialog}>
        <DialogHeader>
          <DialogTitle>{t('workbench.aiIndexDetailsTitle')}</DialogTitle>
          <DialogDescription>
            {t('workbench.aiIndexDetailsDescription', { project: projectName })}
          </DialogDescription>
        </DialogHeader>
        <div className={styles.aiIndexDetailsBody}>
          <div className={styles.aiIndexDetailsProject}>
            <span>{projectName}</span>
            <code>{projectRoot}</code>
          </div>
          <dl className={styles.aiIndexDetailsGrid}>
            {rows.map((row) => (
              <div key={row.label} className={styles.aiIndexDetailsRow}>
                <dt>{row.label}</dt>
                <dd>{row.value || t('workbench.aiIndexDetailsEmpty')}</dd>
              </div>
            ))}
          </dl>
          {status?.error ? (
            <div className={styles.aiIndexDetailsError}>
              <strong>{t('workbench.aiIndexDetailsError')}</strong>
              <span>{status.error}</span>
            </div>
          ) : null}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onOpenProjectMemory}>
            {t('workbench.openProjectMemory')}
          </Button>
          <Button disabled={actionDisabled} onClick={onStartProjectAiIndex}>
            {running
              ? t('workbench.aiIndexing')
              : getProjectAiIndexDetailsActionLabel(status, skipped, t)}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function formatProjectAiIndexTimestamp(
  locale: string,
  timestamp: LooseOptional<number>
): Nullable<string> {
  if (!timestamp) {
    return null
  }

  return new Intl.DateTimeFormat(locale, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(timestamp)
}

function getProjectAiIndexDetailsStatusLabel(
  status: Nullable<WorkbenchProjectAiIndexStatus>,
  skipped: boolean,
  t: ReturnType<typeof useI18n>['t']
): string {
  if (!status) {
    return t('workbench.aiIndexPending')
  }

  if (status.status === 'ready') {
    return status.autoMemoryEnabled
      ? t('workbench.aiIndexReady')
      : t('workbench.aiIndexReadyReadonly')
  }

  const statusLabelByStatus: Partial<Record<WorkbenchProjectAiIndexStatus['status'], string>> = {
    disabled: t('workbench.aiIndexOff'),
    failed: t('workbench.aiIndexFailed'),
    indexing: t('workbench.aiIndexing'),
  }

  return (
    statusLabelByStatus[status.status] ??
    (skipped ? t('workbench.aiIndexSkipped') : t('workbench.aiIndexPending'))
  )
}

function getProjectAiIndexDetailsPhaseLabel(
  phase: WorkbenchProjectAiIndexStatus['phase'],
  t: ReturnType<typeof useI18n>['t']
): string {
  switch (phase) {
    case 'scanning-project':
      return t('workbench.aiIndexPreparing')
    case 'syncing-knowledge':
      return t('workbench.aiIndexSyncingKnowledge')
    case 'writing-memory':
      return t('workbench.aiIndexWritingMemory')
    case 'ready':
      return t('workbench.aiIndexReady')
    case 'failed':
      return t('workbench.aiIndexFailed')
    case 'disabled':
      return t('workbench.aiIndexOff')
    default:
      return t('workbench.aiIndexPending')
  }
}

function getProjectAiIndexDetailsActionLabel(
  status: Nullable<WorkbenchProjectAiIndexStatus>,
  skipped: boolean,
  t: ReturnType<typeof useI18n>['t']
): string {
  switch (status?.status) {
    case 'ready':
      return t('workbench.aiIndexRewarm')
    case 'failed':
      return t('workbench.aiIndexRetry')
    case 'disabled':
      return t('workbench.aiIndexOff')
    default:
      return skipped ? t('workbench.aiIndexWarmSkipped') : t('workbench.aiIndexWarm')
  }
}

function StandaloneWorkbenchPage({
  lockedProjectId = null,
}: Pick<WorkbenchPageProps, 'lockedProjectId'>): ReactElement {
  const translate = useStableGlobalMessageTranslate()
  const { locale, t } = translate
  const {
    execution: { defaultEditor },
    git: { config: globalGitConfig },
  } = useSystemConfig()
  const navigate = useNavigate()
  const { currentSession } = useChat()
  const workbench = useWorkbenchController()
  const surface = useWorkbenchSurfaceState()
  const layout = useWorkbenchLayoutController()
  const projectGitSettings = useWorkbenchProjectGitSettings(workbench.activeProject?.rootPath)
  const workbenchPreferences = useWorkbenchPreferences()
  const workbenchKeymap = useWorkbenchKeymapController()
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [aiIndexPromptOpen, setAiIndexPromptOpen] = useState(false)
  const [aiIndexDetailsOpen, setAiIndexDetailsOpen] = useState(false)
  const [codeGraphOpen, setCodeGraphOpen] = useState(false)
  const [aiIndexDecisionVersion, setAiIndexDecisionVersion] = useState(0)
  const gitState = useWorkbenchGitState({
    activeProject: workbench.activeProject,
    commandResult: workbench.commandResult,
    saveRevision: workbench.saveRevision,
  })
  const topRunControl = useWorkbenchTopRunControl({
    commandHistory: workbench.commandHistory,
    isRunningCommand: workbench.isRunningCommand,
    runConfigurations: workbench.runConfigurations,
    onOpenRunTool: () => surface.openBottomTool('run'),
    onRunCommand: workbench.runCommand,
  })
  const editorNavigation = useWorkbenchEditorNavigationState({
    gitChangeItems: gitState.changeItems,
    selectedFilePath: workbench.selectedFilePath,
    onSelectFile: workbench.selectFile,
  })
  const contentSearchMatches = useMemo(
    () =>
      buildWorkbenchContentSearchMatches({
        indexedFiles: workbench.projectIndexResult?.files ?? [],
        openTabs: workbench.openTabs,
        query: workbench.normalizedSearchQuery,
        limit: 80,
      }),
    [workbench.normalizedSearchQuery, workbench.openTabs, workbench.projectIndexResult?.files]
  )
  const effectiveGitSshKeyPath =
    projectGitSettings.settings.gitSshKeyPath.trim() || globalGitConfig.sshKeyPath
  const shellStyle = {
    ...layout.style,
    ...workbenchPreferences.style,
  }
  const aiIndexDecision = useMemo(
    () =>
      workbench.activeProject
        ? getWorkbenchProjectAiIndexDecision(workbench.activeProject.id)
        : null,
    [aiIndexDecisionVersion, workbench.activeProject]
  )
  const projectAiIndexSkipped = aiIndexDecision === 'skipped'
  const canOpenCodeGraph =
    workbench.projectAiIndexStatus?.status === 'ready' &&
    !!workbench.projectAiIndexStatus?.codeIndex?.initialized

  /** `titleBarStyle: hiddenInset`: reserve horizontal inset for macOS traffic lights on the standalone window */
  const macTitleInset =
    /^Mac/i.test(navigator.platform) || /\bMac OS X\b/i.test(navigator.userAgent)

  useWorkbenchKeyboardShortcuts({
    activeRightTool: surface.activeRightTool,
    enabled: !!workbench.activeProject && !settingsOpen,
    isQuickOpenOpen: surface.isQuickOpenOpen,
    keymap: workbenchKeymap.keymap,
    onCloseRightTool: surface.closeRightTool,
    onOpenBottomTool: surface.openBottomTool,
    onOpenQuickOpen: surface.openQuickOpen,
    onRunLastCommand: workbench.rerunLastCommand,
    onSaveAll: () => runAndRefreshGit(workbench.saveAllOpenFiles),
    onSaveCurrent: () => runAndRefreshGit(workbench.saveSelectedFile),
    onToggleRightTool: surface.toggleRightTool,
  })
  useWorkbenchStandaloneProjectSync({
    activeProject: workbench.activeProject,
    lockedProjectId,
    projects: workbench.sortedProjects,
    standalone: true,
    onOpenProject: workbench.openProject,
  })
  const workspaceFileRefreshInFlightRef = useRef(false)

  useEffect(() => {
    if (
      !workbench.activeProject ||
      !workbench.projectAiIndexStatus ||
      workbench.projectAiIndexStatus.status !== 'not-indexed' ||
      projectAiIndexSkipped ||
      workbench.isStartingProjectAiIndex
    ) {
      return
    }

    setAiIndexPromptOpen(true)
  }, [
    projectAiIndexSkipped,
    workbench.activeProject,
    workbench.isStartingProjectAiIndex,
    workbench.projectAiIndexStatus,
  ])

  const activeWorkbenchChatSessionId =
    surface.activeRightTool === 'chat' && currentSession.kind === 'chat' ? currentSession.id : null
  const chatChangePreview = useWorkbenchChatChangePreview({
    activeDiffItem: editorNavigation.diffItem,
    changeItems: gitState.changeItems,
    enabled: !!workbench.activeProject && !!activeWorkbenchChatSessionId,
    onOpenDiff: editorNavigation.openDiff,
    onRefreshWorkspaceAndGit: refreshWorkspaceChangesAndGit,
    session: currentSession,
  })
  const gitChangeActions = useWorkbenchGitChangeActions({
    sessionId: gitState.sessionId,
    locale,
    hasUnsavedOpenTabs: workbench.hasUnsavedOpenTabs,
    status: toNullable(gitState.summary?.status),
    onRefresh: refreshWorkspaceChangesAndGit,
    onRepositoryChanged: handleRepositoryChanged,
    setSelectedChangePath: (path) => {
      if (!path) {
        editorNavigation.closeDiff()
      }
    },
    translate,
  })

  useWorkbenchAgentWorkspaceSignalsReporting({
    projectRoot: workbench.activeProject?.rootPath,
    chatSessionId: activeWorkbenchChatSessionId,
    focusedRelativePath: workbench.selectedFilePath,
    cursor: editorNavigation.cursorPosition,
  })

  useWorkspaceFilesChangedRefresh({
    sessionId: gitState.sessionId,
    rootPath: workbench.activeProject?.rootPath,
    enabled: !!workbench.activeProject,
    refreshInFlightRef: workspaceFileRefreshInFlightRef,
    onChanged: async () => {
      workspaceFileRefreshInFlightRef.current = true
      try {
        await workbench.refreshLoadedDirectories()
      } finally {
        workspaceFileRefreshInFlightRef.current = false
      }
    },
  })

  async function runAndRefreshGit<T>(action: () => Promise<T>): Promise<T> {
    const result = await action()
    await gitState.refresh()
    return result
  }

  async function refreshProjectAndGit(): Promise<void> {
    await workbench.refreshRootDirectory()
    await gitState.refresh()
  }

  async function refreshWorkspaceChangesAndGit(): Promise<void> {
    await workbench.refreshLoadedDirectories()
    await gitState.refresh()
  }

  async function handleRepositoryChanged(): Promise<void> {
    workbench.closeAllOpenFiles()
    workbench.selectEntryPath(null)
    await refreshProjectAndGit()
  }

  async function handleWorkbenchChatFileChangeOpen(
    entry: FileChangeSummaryListEntry
  ): Promise<void> {
    const activeProject = workbench.activeProject
    if (!activeProject) {
      return
    }

    const entryRoot = normalizeWorkspaceRoot(entry.rootPath)
    const activeRoot = normalizeWorkspaceRoot(activeProject.rootPath)

    if (!entryRoot || entryRoot === activeRoot) {
      await editorNavigation.selectFile(entry.path)
      return
    }

    if (!entry.rootPath) {
      return
    }

    const previewTab = buildLightTabFromChangePreview(entry, entry.rootPath)
    if (previewTab) {
      editorNavigation.openLightTab(previewTab)
      return
    }

    try {
      const file = Result.unwrap(
        await rendererIpc.workbench.readWorkbenchFile({
          projectRoot: entry.rootPath,
          path: entry.path,
          maxChars: LIGHT_FILE_PREVIEW_MAX_CHARS,
        })
      )
      editorNavigation.openLightTab(buildLightTabFromReadFile(file))
    } catch (error) {
      const appError = AppError.from(error)
      translate.messageLatest.current.error({
        title: translate.tLatest.current('workbench.readFileFailed'),
        description: appError.message,
      })
    }
  }

  async function handleWorkbenchChatFileChangesReview(
    entries: FileChangeSummaryListEntry[]
  ): Promise<void> {
    const activeProject = workbench.activeProject
    if (!activeProject || entries.isEmpty) {
      return
    }

    const entry = findFileChangeReviewEntry({
      activeProjectRoot: activeProject.rootPath,
      entries,
    })

    if (!entry) {
      return
    }

    if (defaultEditor !== SystemDefaultEditorLightId) {
      try {
        Result.unwrap(
          await rendererIpc.workspace.openPath(gitState.sessionId, getFileChangeOpenPath(entry))
        )
      } catch (error) {
        const appError = AppError.from(error)
        translate.messageLatest.current.error({
          title: translate.tLatest.current('chat.fileChangeOpenErrorTitle'),
          description: appError.message,
        })
      }
      return
    }

    const previewTab = buildLightTabFromChangePreview(
      entry,
      entry.rootPath ?? activeProject.rootPath
    )
    if (previewTab) {
      editorNavigation.openLightTab(previewTab)
      return
    }

    const projectRoot = entry.rootPath ?? activeProject.rootPath
    try {
      const file = Result.unwrap(
        await rendererIpc.workbench.readWorkbenchFile({
          projectRoot,
          path: entry.path,
          maxChars: LIGHT_FILE_PREVIEW_MAX_CHARS,
        })
      )
      editorNavigation.openLightTab(buildLightTabFromReadFile(file))
    } catch (error) {
      const appError = AppError.from(error)
      translate.messageLatest.current.error({
        title: translate.tLatest.current('workbench.readFileFailed'),
        description: appError.message,
      })
    }
  }

  if (!workbench.activeProject) {
    const lockedProjectExists =
      !!lockedProjectId &&
      workbench.sortedProjects.some((project) => project.id === lockedProjectId)

    return (
      <main className={styles.root}>
        <div className={styles.managerShell}>
          <section className={styles.emptyManager}>
            <Title level={4} className={styles.emptyTitle}>
              {lockedProjectExists
                ? t('workbench.openingProject')
                : t('workbench.projectUnavailableTitle')}
            </Title>
            <Paragraph tone="secondary" spacing="none" className={styles.emptyDescription}>
              {lockedProjectExists
                ? t('workbench.openingProjectDescription')
                : t('workbench.projectUnavailableDescription')}
            </Paragraph>
          </section>
        </div>
      </main>
    )
  }

  const commandStatusLabel = getWorkbenchCommandStatusLabel(
    {
      commandResult: workbench.commandResult,
      isRunningCommand: workbench.isRunningCommand,
      isValidationStale: workbench.isValidationStale,
    },
    t
  )
  const bottomToolItems: Array<{
    id: BottomTool
    label: string
    icon: ReactElement
  }> = [
    {
      id: 'run',
      label: t('workbench.commandTabRuns'),
      icon: <PlayIcon size={18} weight="regular" />,
    },
    {
      id: 'problems',
      label: t('workbench.editorProblems'),
      icon: <WarningCircleIcon size={18} />,
    },
    {
      id: 'terminal',
      label: t('workbench.commandTabTerminal'),
      icon: <TerminalWindowIcon size={18} />,
    },
    {
      id: 'git',
      label: t('workbench.gitToolWindow'),
      icon: <GitBranchIcon size={18} />,
    },
  ]

  function toggleBottomTool(tool: BottomTool): void {
    if (surface.activeBottomTool === tool && !surface.isCommandPanelCollapsed) {
      surface.toggleCommandPanelCollapsed()
      return
    }

    surface.openBottomTool(tool)
  }

  function skipProjectAiIndex(): void {
    if (workbench.activeProject) {
      setWorkbenchProjectAiIndexDecision(workbench.activeProject.id, 'skipped')
      setAiIndexDecisionVersion((version) => version + 1)
    }
    setAiIndexPromptOpen(false)
  }

  function startProjectAiIndex(): void {
    if (workbench.activeProject) {
      clearWorkbenchProjectAiIndexDecision(workbench.activeProject.id)
      setAiIndexDecisionVersion((version) => version + 1)
    }
    setAiIndexPromptOpen(false)
    void workbench.startProjectAiIndex(true)
  }

  function openProjectMemory(): void {
    const project = workbench.activeProject
    if (!project) {
      return
    }

    setAiIndexDetailsOpen(false)

    const searchParams = new URLSearchParams({
      workspaceRoot: project.rootPath,
      projectName: project.name,
    })

    void navigate({
      pathname: getPagePath('memory'),
      search: searchParams.toString(),
    })
  }

  async function createProjectAiRulesFile(): Promise<void> {
    const project = workbench.activeProject
    if (!project) {
      return
    }

    try {
      Result.unwrap(
        await rendererIpc.workbench.readWorkbenchFile({
          projectRoot: project.rootPath,
          path: WORKBENCH_NATIVE_AI_RULES_PATH,
          maxChars: 1,
        })
      )
    } catch (error) {
      log.debug('工作台原生 AI 规则文件缺失或不可读，创建默认文件', {
        projectRoot: project.rootPath,
        error,
      })
      try {
        Result.unwrap(
          await rendererIpc.workbench.createWorkbenchEntry({
            projectRoot: project.rootPath,
            parentPath: '.',
            name: '.velar',
            type: 'directory',
          })
        )
      } catch (createDirectoryError) {
        log.debug('保存前确保工作台原生 AI 规则目录存在失败', {
          projectRoot: project.rootPath,
          error: createDirectoryError,
        })
        // Existing directories are fine; save below will surface real write failures.
      }

      const content =
        locale === 'zh-CN'
          ? [
              '# Velar 项目规则',
              '',
              '- 使用项目已有的包管理器、脚本和架构约定。',
              '- 改动保持聚焦，不混入无关重构。',
              '- 除非用户明确要求，不修改生成文件、锁文件或构建产物。',
              '',
            ].join('\n')
          : [
              '# Velar Project Rules',
              '',
              '- Use the project package manager, scripts, and architecture conventions.',
              '- Keep changes focused on the current task.',
              '- Do not edit generated files, lockfiles, or build outputs unless explicitly asked.',
              '',
            ].join('\n')

      Result.unwrap(
        await rendererIpc.workbench.saveWorkbenchFile({
          projectRoot: project.rootPath,
          path: WORKBENCH_NATIVE_AI_RULES_PATH,
          content,
        })
      )
      await workbench.refreshLoadedDirectories()
    }

    await workbench.selectFile(WORKBENCH_NATIVE_AI_RULES_PATH)
  }

  return (
    <main className={styles.root}>
      <div
        className={styles.workbenchShell}
        data-standalone="true"
        data-mac-title-inset={macTitleInset ? 'true' : 'false'}
        data-command-panel-open={surface.isCommandPanelCollapsed ? 'false' : 'true'}
        data-workbench-theme={workbenchPreferences.preferences.theme}
        data-workbench-density={workbenchPreferences.preferences.density}
        data-workbench-accent={workbenchPreferences.preferences.accent}
        style={shellStyle}
      >
        <section
          className={styles.ideBody}
          data-right-tool-open={surface.isRightToolOpen ? 'true' : 'false'}
        >
          <aside className={styles.leftToolPane}>
            <div
              className={styles.leftToolRailColumn}
              role="navigation"
              aria-label={t('workbench.leftToolWindows')}
            >
              <div className={styles.leftToolRailTop}>
                <IconButton
                  variant="ghost"
                  size="icon-sm"
                  className={styles.leftToolButton}
                  title={t('workbench.projectView')}
                  label={t('workbench.projectView')}
                  data-active={surface.activeLeftTool === 'project' ? 'true' : 'false'}
                  onClick={() => surface.setActiveLeftTool('project')}
                >
                  <FolderIcon size={18} weight="duotone" />
                </IconButton>
                <IconButton
                  variant="ghost"
                  size="icon-sm"
                  className={styles.leftToolButton}
                  title={t('workbench.commitToolWindow')}
                  label={t('workbench.commitToolWindow')}
                  data-active={surface.activeLeftTool === 'commit' ? 'true' : 'false'}
                  onClick={() => surface.setActiveLeftTool('commit')}
                >
                  <GitCommitIcon size={18} />
                </IconButton>
              </div>
              <div className={styles.leftToolRailBottom}>
                {bottomToolItems.map((item) => (
                  <IconButton
                    key={item.id}
                    variant="ghost"
                    size="icon-sm"
                    className={styles.leftToolButton}
                    title={item.label}
                    label={item.label}
                    data-active={
                      !surface.isCommandPanelCollapsed && surface.activeBottomTool === item.id
                        ? 'true'
                        : 'false'
                    }
                    onClick={() => toggleBottomTool(item.id)}
                  >
                    {item.icon}
                  </IconButton>
                ))}
              </div>
            </div>
            <div className={styles.leftToolContent}>
              {surface.activeLeftTool === 'project' ? (
                <FilePanel
                  tree={{
                    project: workbench.activeProject,
                    rootEntries: workbench.rootEntries,
                    selectedEntryPath: workbench.selectedEntryPath,
                    expandedPaths: workbench.expandedPaths,
                    childrenByPath: workbench.childrenByPath,
                    isLoadingTree: workbench.isLoadingTree,
                    isMutatingTree: workbench.isMutatingTree,
                    gitDecorations: gitState.decorations,
                  }}
                  search={{
                    searchQuery: workbench.searchQuery,
                    normalizedSearchQuery: workbench.normalizedSearchQuery,
                    searchResult: workbench.searchResult,
                    contentSearchMatches,
                    searchActive: workbench.searchActive,
                    isSearchingEntries: workbench.isSearchingEntries,
                    isIndexingProject: workbench.isIndexingProject,
                  }}
                  git={{
                    sessionId: gitState.sessionId,
                    refreshKey: gitState.topRefreshKey,
                    gitSshKeyPath: effectiveGitSshKeyPath,
                    hasRepository: !!gitState.summary?.repository,
                    hasUnsavedOpenTabs: workbench.hasUnsavedOpenTabs,
                    variant: 'branch-menu-actions',
                    onRepositoryChanged: handleRepositoryChanged,
                  }}
                  handlers={{
                    onSelectEntryPath: workbench.selectEntryPath,
                    onCreateEntry: (type, parentEntry, name) =>
                      runAndRefreshGit(() => workbench.createTreeEntry(type, parentEntry, name)),
                    onRenameEntry: (entry, name) =>
                      runAndRefreshGit(() => workbench.renameTreeEntry(entry, name)),
                    onDeleteEntries: (entries) =>
                      runAndRefreshGit(() => workbench.deleteTreeEntries(entries)),
                    onMoveEntries: (entries, parentEntry, _index) =>
                      runAndRefreshGit(() => workbench.moveTreeEntries(entries, parentEntry)),
                    onSearchQueryChange: workbench.setSearchQuery,
                    onResetSearch: workbench.resetSearch,
                    onRefreshProject: () => void refreshProjectAndGit(),
                    onCloseProject: undefined,
                    onOpenSearchEntry: (entry) => void workbench.openSearchEntry(entry),
                    onOpenContentSearchMatch: (match) =>
                      void editorNavigation.goToLocation(match.path, match.line, match.column),
                    onSetDirectoryOpen: (path, open) => void workbench.setDirectoryOpen(path, open),
                    onSelectFile: (path) => void editorNavigation.selectFile(path),
                  }}
                />
              ) : (
                <CommitPanel
                  git={{
                    sessionId: gitState.sessionId,
                    gitSshKeyPath: effectiveGitSshKeyPath,
                    summary: gitState.summary,
                    changeItems: gitState.changeItems,
                    hasUnsavedOpenTabs: workbench.hasUnsavedOpenTabs,
                    isLoading: gitState.isLoading,
                    error: gitState.error,
                    selectedFilePath: workbench.selectedFilePath,
                    onRefresh: gitState.refresh,
                  }}
                  onOpenDiff={editorNavigation.openDiff}
                  onOpenFile={(path) => void editorNavigation.selectFile(path)}
                />
              )}
            </div>
          </aside>
          <div
            className={cx('verticalResizeHandle', 'fileResizeHandle')}
            role="separator"
            aria-orientation="vertical"
            aria-label={t('workbench.resizeFilePane')}
            onPointerDown={(event) => layout.beginResizePane('file', event)}
            onDoubleClick={() => layout.resetPaneSize('file')}
          />

          <section className={styles.ideMainPane}>
            <EditorPanel
              chrome={{
                gitSessionId: gitState.sessionId,
                gitRefreshKey: gitState.topRefreshKey,
                gitSshKeyPath: effectiveGitSshKeyPath,
                hasGitRepository: !!gitState.summary?.repository,
                hasUnsavedOpenTabs: workbench.hasUnsavedOpenTabs,
                onRepositoryChanged: handleRepositoryChanged,
                onOpenGitBottomTool: () => surface.openBottomTool('git'),
                onOpenQuickOpen: surface.openQuickOpen,
                onOpenSettings: () => setSettingsOpen(true),
                topRun: topRunControl,
                isRunningCommand: workbench.isRunningCommand,
                projectAiIndexStatus: workbench.projectAiIndexStatus,
                projectAiIndexSkipped,
                isStartingProjectAiIndex: workbench.isStartingProjectAiIndex,
                onStartProjectAiIndex: startProjectAiIndex,
                onOpenProjectMemory: openProjectMemory,
                canOpenCodeGraph,
                onOpenCodeGraph: () => setCodeGraphOpen(true),
              }}
              workbenchTheme={workbenchPreferences.preferences.theme}
              workbenchProject={{
                name: workbench.activeProject.name,
                rootPath: workbench.activeProject.rootPath,
              }}
              workbenchEditor={{
                editorContent: workbench.editorContent,
                openTabs: workbench.openTabs,
                hasUnsavedChanges: workbench.hasUnsavedChanges,
                selectedFilePath: workbench.selectedFilePath,
                selectedFile: workbench.selectedFile,
                canEditSelectedFile: workbench.canEditSelectedFile,
                projectContextIndex: workbench.projectContextIndex,
                isLoadingFile: workbench.isLoadingFile,
                isSavingFile: workbench.isSavingFile,
              }}
              gitDecorations={gitState.decorations}
              tabs={{
                onSelectOpenFile: (path) => void editorNavigation.selectFile(path),
                onCloseOpenFile: workbench.closeOpenFile,
                onCloseOtherOpenFiles: workbench.closeOtherOpenFiles,
                onCloseAllOpenFiles: workbench.closeAllOpenFiles,
                onCloseUnmodifiedOpenFiles: workbench.closeUnmodifiedOpenFiles,
              }}
              diff={{
                diffSessionId: gitState.sessionId,
                activeDiffItem: editorNavigation.diffItem,
                chatChangePreview: chatChangePreview.active
                  ? {
                      items: chatChangePreview.items,
                      pendingFileAction: gitChangeActions.pendingFileAction,
                      onClose: editorNavigation.closeDiff,
                      onDiscardItem: (item) => void gitChangeActions.runFileAction(item, 'discard'),
                      onOpenFile: (path) => void editorNavigation.selectFile(path),
                      onSelectItem: editorNavigation.openDiff,
                    }
                  : null,
                lightTab: editorNavigation.lightTab
                  ? {
                      item: editorNavigation.lightTab,
                      onClose: editorNavigation.closeLightTab,
                      onSelect: () => undefined,
                    }
                  : null,
                onCloseDiffTab: editorNavigation.closeDiff,
              }}
              workspace={{
                onRevertSelectedFile: workbench.revertSelectedFile,
                onSaveSelectedFile: () => void runAndRefreshGit(workbench.saveSelectedFile),
                onSaveAllOpenFiles: () => void runAndRefreshGit(workbench.saveAllOpenFiles),
                onResolveExternalFileConflict: (resolution) =>
                  void workbench.resolveSelectedExternalFileConflict(resolution),
                onEditorContentChange: workbench.setEditorContent,
                onOpenDirectory: (path) => void workbench.openDirectory(path),
                onRevealSelectedFile: () => {
                  if (workbench.selectedFilePath) {
                    void workbench.revealEntryPath(workbench.selectedFilePath)
                  }
                },
                onGoToDefinition: (path, line, column) =>
                  void editorNavigation.goToLocation(path, line, column),
                onOpenQuickOpen: surface.openQuickOpen,
                onToggleGitTool: () => surface.openBottomTool('git'),
                onToggleProblems: () => surface.openBottomTool('problems'),
                onCursorPositionChange: editorNavigation.setCursorPosition,
                navigationRequest: editorNavigation.navigationRequest,
              }}
            />
          </section>

          <div
            className={cx('verticalResizeHandle', 'rightResizeHandle')}
            role="separator"
            aria-orientation="vertical"
            aria-label={t('workbench.resizeRightPane')}
            onPointerDown={(event) => layout.beginResizePane('right', event)}
            onDoubleClick={() => layout.resetPaneSize('right')}
          />
          <aside
            className={styles.ideRightPane}
            data-open={surface.isRightToolOpen ? 'true' : 'false'}
          >
            {surface.isRightToolOpen ? (
              <div className={styles.rightToolContent}>
                {surface.activeRightTool === 'chat' ? (
                  <WorkbenchChatPanel
                    projectRoot={workbench.activeProject.rootPath}
                    onOpenFileChange={(entry) => void handleWorkbenchChatFileChangeOpen(entry)}
                    onReviewFileChanges={(entries) =>
                      void handleWorkbenchChatFileChangesReview(entries)
                    }
                  />
                ) : surface.activeRightTool === 'outline' ? (
                  <CodeInsightPanel
                    mode="outline"
                    workbenchSelection={{
                      selectedEntry: workbench.selectedEntry,
                      selectedFilePath: workbench.selectedFilePath,
                      selectedFile: workbench.selectedFile,
                    }}
                    workbenchEditor={{
                      editorContent: workbench.editorContent,
                      openTabs: workbench.openTabs,
                    }}
                    workbenchCommand={{ commandResult: workbench.commandResult }}
                    onGoToLocation={(path, line, column) =>
                      void editorNavigation.goToLocation(path, line, column)
                    }
                  />
                ) : null}
              </div>
            ) : null}
            <RightToolStrip
              activeTool={surface.activeRightTool}
              onToggleTool={surface.toggleRightTool}
            />
          </aside>
        </section>
        {surface.isCommandPanelCollapsed ? null : (
          <section className={styles.bottomToolWindowSlot}>
            <div
              className={styles.horizontalResizeHandle}
              role="separator"
              aria-orientation="horizontal"
              aria-label={t('workbench.resizeTerminalPane')}
              onPointerDown={(event) => layout.beginResizePane('command', event)}
              onDoubleClick={() => layout.resetPaneSize('command')}
            />
            <CommandPanel
              activeTool={surface.activeBottomTool}
              workbenchRun={{
                runOutputLines: workbench.runOutputLines,
                commandHistory: workbench.commandHistory,
                runConfigurations: workbench.runConfigurations,
                projectFiles: workbench.projectContextIndex.files,
              }}
              workbenchTerminal={{
                terminalSessions: workbench.terminalSessions,
                activeTerminalSessionId: workbench.activeTerminalSessionId,
              }}
              isCollapsed={false}
              gitPanel={
                <ChangesPanel
                  git={{
                    sessionId: gitState.sessionId,
                    projectRoot: workbench.activeProject.rootPath,
                    summary: gitState.summary,
                    changeItems: gitState.changeItems,
                    hasUnsavedOpenTabs: workbench.hasUnsavedOpenTabs,
                    isLoading: gitState.isLoading,
                    error: gitState.error,
                    selectedFilePath: workbench.selectedFilePath,
                    onRefresh: gitState.refresh,
                    onRepositoryChanged: handleRepositoryChanged,
                  }}
                  onOpenFile={(path) => void editorNavigation.selectFile(path)}
                />
              }
              problemsPanel={
                <CodeInsightPanel
                  mode="problems"
                  hideHeader
                  workbenchSelection={{
                    selectedEntry: workbench.selectedEntry,
                    selectedFilePath: workbench.selectedFilePath,
                    selectedFile: workbench.selectedFile,
                  }}
                  workbenchEditor={{
                    editorContent: workbench.editorContent,
                    openTabs: workbench.openTabs,
                  }}
                  workbenchCommand={{ commandResult: workbench.commandResult }}
                  onGoToLocation={(path, line, column) =>
                    void editorNavigation.goToLocation(path, line, column)
                  }
                />
              }
              onToggleCollapsed={surface.toggleCommandPanelCollapsed}
              onCreateTerminalSession={() => void workbench.createTerminalSession()}
              onActiveTerminalSessionChange={workbench.setActiveTerminalSessionId}
              onTerminalInputChange={workbench.setTerminalInput}
              onRunTerminalInput={(sessionId) => void workbench.runTerminalInput(sessionId)}
              onStopTerminalSession={(sessionId) => void workbench.stopTerminalSession(sessionId)}
              onCloseTerminalSession={workbench.closeTerminalSession}
            />
          </section>
        )}
        <StatusBar
          projectName={workbench.activeProject.name}
          selectedFilePath={
            editorNavigation.diffItem?.path ??
            editorNavigation.lightTab?.path ??
            workbench.selectedFilePath
          }
          cursorPosition={editorNavigation.cursorPosition}
          hasUnsavedChanges={
            editorNavigation.diffItem || editorNavigation.lightTab
              ? false
              : workbench.hasUnsavedChanges
          }
          isSavingFile={workbench.isSavingFile}
          openFileCount={workbench.openTabs.length}
          commandStatusLabel={commandStatusLabel}
          projectAiIndexStatus={workbench.projectAiIndexStatus}
          projectAiIndexSkipped={projectAiIndexSkipped}
          onOpenProjectAiIndexDetails={() => setAiIndexDetailsOpen(true)}
        />
        <ProjectAiIndexDetailsDialog
          open={aiIndexDetailsOpen}
          projectName={workbench.activeProject.name}
          projectRoot={workbench.activeProject.rootPath}
          status={workbench.projectAiIndexStatus}
          skipped={projectAiIndexSkipped}
          isStarting={workbench.isStartingProjectAiIndex}
          onOpenChange={setAiIndexDetailsOpen}
          onOpenProjectMemory={openProjectMemory}
          onStartProjectAiIndex={startProjectAiIndex}
        />
        <CodeGraphDialog
          open={codeGraphOpen}
          onOpenChange={setCodeGraphOpen}
          projectRoot={workbench.activeProject.rootPath}
          projectName={workbench.activeProject.name}
          currentFilePath={workbench.selectedFilePath}
          onOpenFile={(path) => void editorNavigation.selectFile(path)}
        />
        <Dialog
          open={aiIndexPromptOpen}
          onOpenChange={(open) => {
            if (!open) {
              skipProjectAiIndex()
              return
            }
            setAiIndexPromptOpen(open)
          }}
        >
          <DialogContent className={styles.aiIndexPromptDialog}>
            <DialogHeader>
              <DialogTitle>{t('workbench.aiIndexPromptTitle')}</DialogTitle>
              <DialogDescription>
                {t('workbench.aiIndexPromptDescription', {
                  project: workbench.activeProject.name,
                })}
              </DialogDescription>
            </DialogHeader>
            <div className={styles.aiIndexPromptBody}>
              <p>{t('workbench.aiIndexPromptKnowledge')}</p>
              <p>{t('workbench.aiIndexPromptMemory')}</p>
            </div>
            <DialogFooter>
              <Button variant="ghost" onClick={skipProjectAiIndex}>
                {t('workbench.aiIndexPromptSkip')}
              </Button>
              <Button onClick={startProjectAiIndex}>{t('workbench.aiIndexPromptStart')}</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
        <WorkbenchSettingsDialog
          open={settingsOpen}
          preferences={workbenchPreferences.preferences}
          globalGitSshKeyPath={globalGitConfig.sshKeyPath}
          projectGitSshKeyPath={projectGitSettings.settings.gitSshKeyPath}
          keymap={workbenchKeymap.keymap}
          conflicts={workbenchKeymap.conflicts}
          locale={locale}
          project={
            workbench.activeProject
              ? {
                  name: workbench.activeProject.name,
                  rootPath: workbench.activeProject.rootPath,
                }
              : null
          }
          codeIndex={workbench.projectAiIndexStatus?.codeIndex}
          isBuildingCodeGraph={workbench.isStartingProjectAiIndex}
          onForceBuildCodeGraph={() => void workbench.startProjectAiIndex(true, true)}
          onCreateProjectAiRulesFile={createProjectAiRulesFile}
          onOpenProjectFile={(path) => void workbench.selectFile(path)}
          onOpenChange={setSettingsOpen}
          onPreferencesChange={workbenchPreferences.updatePreferences}
          onProjectGitSshKeyPathChange={(gitSshKeyPath) =>
            projectGitSettings.updateSettings({ gitSshKeyPath })
          }
          onResetPreferences={workbenchPreferences.resetPreferences}
          onSetShortcut={workbenchKeymap.setShortcut}
          onResetShortcut={workbenchKeymap.resetShortcut}
          onResetAllShortcuts={workbenchKeymap.resetAllShortcuts}
          onLocaleChange={(nextLocale) => void translate.setLocale(nextLocale)}
        />
      </div>
      <QuickOpen
        isOpen={surface.isQuickOpenOpen}
        files={workbench.projectContextIndex.files}
        openTabs={workbench.openTabs}
        onClose={surface.closeQuickOpen}
        onOpenFile={(path) => void editorNavigation.selectFile(path)}
      />
    </main>
  )
}
