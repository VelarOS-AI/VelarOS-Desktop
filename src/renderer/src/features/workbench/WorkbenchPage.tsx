import {
  useEffect,
  lazy,
  useMemo,
  useRef,
  useState,
  Suspense,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type ReactElement,
} from 'react'
import {
  FolderIcon,
  GitCommitIcon,
  MagnifyingGlassIcon,
  PlayIcon,
  SpinnerGapIcon,
  WarningCircleIcon,
} from '@phosphor-icons/react'
import { AppError } from '@shared/error'
import { Button, Select, type SelectOption } from '@/components/ui'
import { WorkspaceGitCommitControl } from '@/components/shell/WorkspaceGitCommitControl'
import { useGlobalMessage } from '@/contexts/GlobalMessageContext'
import { useWorkspaceGitSummary } from '@/hooks/workspace/useWorkspaceGitSummary'
import { useI18n } from '@/i18n'
import styles from '@/styles/WorkbenchPage.module.css'
import { WorkbenchActionPanel } from './WorkbenchActionPanel'
import {
  WorkbenchCodeInsightPanel,
  type WorkbenchEditorNavigationRequest,
} from './WorkbenchCodeInsightPanel'
import { WorkbenchChangesPanel } from './WorkbenchChangesPanel'
import { WorkbenchCommitPanel } from './WorkbenchCommitPanel'
import { WorkbenchCommandPanel, type WorkbenchBottomTool } from './WorkbenchCommandPanel'
import { WorkbenchFilePanel } from './WorkbenchFilePanel'
import { WorkbenchProjectManager } from './WorkbenchProjectManager'
import { WorkbenchQuickOpen } from './WorkbenchQuickOpen'
import { WorkbenchRightToolStrip, type WorkbenchRightToolWindow } from './WorkbenchRightToolStrip'
import { WorkbenchStatusBar } from './WorkbenchStatusBar'
import { useWorkbenchController } from './useWorkbenchController'
import { buildWorkbenchProblemLocations } from './workbenchCodeInsightModel'
import { buildWorkbenchContentSearchMatches } from './workbenchContentSearchModel'
import { buildWorkbenchGitChangeItems, buildWorkbenchGitDecorationMap } from './workbenchGitModel'
import type { WorkbenchGitChangeItem } from './workbenchGitModel'
import { getWorkbenchKeyboardShortcut } from './workbenchKeyboardShortcuts'
import {
  clampWorkbenchPaneSize,
  DEFAULT_WORKBENCH_LAYOUT_SIZES,
  readWorkbenchLayoutSizes,
  saveWorkbenchLayoutSizes,
  type WorkbenchResizablePane,
} from './workbenchLayoutModel'
import { getWorkbenchSessionId, type WorkbenchProject } from './workbenchProjects'

const LazyWorkbenchEditorPanel = lazy(async () => {
  const module = await import('./WorkbenchEditorPanel')

  return { default: module.WorkbenchEditorPanel }
})

interface WorkbenchPageProps {
  standalone?: boolean
  lockedProjectId?: string | null
}

type WorkbenchLeftTool = 'commit' | 'project'

export function WorkbenchPage({
  standalone = false,
  lockedProjectId = null,
}: WorkbenchPageProps): ReactElement {
  const { t } = useI18n()
  const message = useGlobalMessage()
  const workbench = useWorkbenchController()
  const lockedProjectOpenAttemptRef = useRef<string | null>(null)
  const [isQuickOpenOpen, setIsQuickOpenOpen] = useState(false)
  const [activeLeftTool, setActiveLeftTool] = useState<WorkbenchLeftTool>('project')
  const [activeRightTool, setActiveRightTool] = useState<WorkbenchRightToolWindow | null>(null)
  const [activeBottomTool, setActiveBottomTool] = useState<WorkbenchBottomTool>('run')
  const [isCommandPanelCollapsed, setIsCommandPanelCollapsed] = useState(false)
  const [selectedTopRunCommand, setSelectedTopRunCommand] = useState('')
  const [layoutSizes, setLayoutSizes] = useState(() => readWorkbenchLayoutSizes())
  const [editorCursorPosition, setEditorCursorPosition] = useState({ line: 1, column: 1 })
  const [editorDiffItem, setEditorDiffItem] = useState<WorkbenchGitChangeItem | null>(null)
  const [editorNavigationRequest, setEditorNavigationRequest] =
    useState<WorkbenchEditorNavigationRequest | null>(null)
  const refreshedSaveRevisionRef = useRef(0)
  const isRightToolOpen = activeRightTool !== null
  const workbenchSessionId = workbench.activeProject
    ? getWorkbenchSessionId(workbench.activeProject.id)
    : 'workbench:none'
  const {
    summary: gitSummary,
    isLoading: isLoadingGitSummary,
    error: gitSummaryError,
    refresh: refreshGitSummary,
  } = useWorkspaceGitSummary(workbenchSessionId, {
    enabled: !!workbench.activeProject,
  })
  const gitChangeItems = useMemo(
    () => buildWorkbenchGitChangeItems(gitSummary?.status?.entries ?? []),
    [gitSummary?.status?.entries]
  )
  const gitDecorations = useMemo(
    () => buildWorkbenchGitDecorationMap(gitChangeItems),
    [gitChangeItems]
  )
  const problemLocations = useMemo(
    () =>
      buildWorkbenchProblemLocations({
        commandResult: workbench.commandResult,
        openTabs: workbench.openTabs,
        selectedFilePath: workbench.selectedFilePath,
      }),
    [workbench.commandResult, workbench.openTabs, workbench.selectedFilePath]
  )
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
  const workbenchLayoutStyle = useMemo(
    () =>
      ({
        '--workbench-command-panel-height': `${layoutSizes.commandPanelHeight}px`,
        '--workbench-file-pane-width': `${layoutSizes.filePaneWidth}px`,
        '--workbench-right-pane-width': `${layoutSizes.rightPaneWidth}px`,
      }) as CSSProperties,
    [layoutSizes]
  )
  const topRunOptions = useMemo<SelectOption<string>[]>(() => {
    const options = new Map<string, SelectOption<string>>()
    workbench.runConfigurations.slice(0, 10).forEach((configuration) => {
      options.set(configuration.command, {
        value: configuration.command,
        label: configuration.label,
        description: configuration.command,
      })
    })
    workbench.commandHistory.slice(0, 4).forEach((item) => {
      if (!options.has(item.command)) {
        options.set(item.command, {
          value: item.command,
          label: item.command,
          description: t('workbench.recentCommands'),
        })
      }
    })
    return [...options.values()]
  }, [t, workbench.commandHistory, workbench.runConfigurations])
  const activeTopRunCommand =
    topRunOptions.find((option) => option.value === selectedTopRunCommand)?.value ??
    topRunOptions[0]?.value ??
    ''
  const topGitRefreshKey = `${workbench.saveRevision}:${gitSummary?.status?.branch ?? ''}:${gitSummary?.status?.changedFiles ?? 0}`

  function toggleRightTool(tool: WorkbenchRightToolWindow): void {
    setActiveRightTool((currentTool) => (currentTool === tool ? null : tool))
  }

  function openBottomTool(tool: WorkbenchBottomTool): void {
    setActiveBottomTool(tool)
    setIsCommandPanelCollapsed(false)
  }

  function beginResizePane(pane: WorkbenchResizablePane, event: ReactPointerEvent): void {
    event.preventDefault()

    const startX = event.clientX
    const startY = event.clientY
    const startSizes = layoutSizes
    const previousCursor = document.body.style.cursor
    const previousUserSelect = document.body.style.userSelect

    document.body.style.cursor = pane === 'command' ? 'row-resize' : 'col-resize'
    document.body.style.userSelect = 'none'

    const handlePointerMove = (pointerEvent: PointerEvent): void => {
      const deltaX = pointerEvent.clientX - startX
      const deltaY = pointerEvent.clientY - startY

      setLayoutSizes((currentSizes) => {
        if (pane === 'file') {
          return {
            ...currentSizes,
            filePaneWidth: clampWorkbenchPaneSize('file', startSizes.filePaneWidth + deltaX),
          }
        }

        if (pane === 'right') {
          return {
            ...currentSizes,
            rightPaneWidth: clampWorkbenchPaneSize('right', startSizes.rightPaneWidth - deltaX),
          }
        }

        return {
          ...currentSizes,
          commandPanelHeight: clampWorkbenchPaneSize(
            'command',
            startSizes.commandPanelHeight - deltaY
          ),
        }
      })
    }

    const stopResize = (): void => {
      window.removeEventListener('pointermove', handlePointerMove)
      window.removeEventListener('pointerup', stopResize)
      window.removeEventListener('pointercancel', stopResize)
      document.body.style.cursor = previousCursor
      document.body.style.userSelect = previousUserSelect
    }

    window.addEventListener('pointermove', handlePointerMove)
    window.addEventListener('pointerup', stopResize)
    window.addEventListener('pointercancel', stopResize)
  }

  function resetPaneSize(pane: WorkbenchResizablePane): void {
    setLayoutSizes((currentSizes) => {
      if (pane === 'file') {
        return {
          ...currentSizes,
          filePaneWidth: DEFAULT_WORKBENCH_LAYOUT_SIZES.filePaneWidth,
        }
      }

      if (pane === 'right') {
        return {
          ...currentSizes,
          rightPaneWidth: DEFAULT_WORKBENCH_LAYOUT_SIZES.rightPaneWidth,
        }
      }

      return {
        ...currentSizes,
        commandPanelHeight: DEFAULT_WORKBENCH_LAYOUT_SIZES.commandPanelHeight,
      }
    })
  }

  async function goToEditorLocation(path: string, line: number, column?: number): Promise<void> {
    setEditorDiffItem(null)
    if (path !== workbench.selectedFilePath) {
      await workbench.selectFile(path)
    }

    setEditorNavigationRequest((request) => ({
      id: (request?.id ?? 0) + 1,
      line,
      column,
    }))
  }

  useEffect(() => {
    if (!workbench.activeProject) {
      return
    }

    const handleKeyDown = (event: KeyboardEvent): void => {
      const action = getWorkbenchKeyboardShortcut(event)
      if (!action) {
        return
      }

      event.preventDefault()

      if (action === 'close-right-tool') {
        if (isQuickOpenOpen) {
          return
        }

        if (activeRightTool) {
          setActiveRightTool(null)
        }
        return
      }

      if (action === 'quick-open') {
        setIsQuickOpenOpen(true)
        return
      }

      if (action === 'save-current') {
        void runAndRefreshGit(workbench.saveSelectedFile)
        return
      }

      if (action === 'save-all') {
        void runAndRefreshGit(workbench.saveAllOpenFiles)
        return
      }

      if (action === 'toggle-outline') {
        toggleRightTool('outline')
        return
      }

      if (action === 'toggle-problems') {
        toggleRightTool('problems')
        return
      }

      if (action === 'toggle-changes') {
        setActiveBottomTool('git')
        setIsCommandPanelCollapsed(false)
        return
      }

      if (action === 'toggle-actions') {
        toggleRightTool('actions')
        return
      }

      if (action === 'run-last-command') {
        void workbench.rerunLastCommand()
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [activeRightTool, isQuickOpenOpen, workbench])

  useEffect(() => {
    if (!workbench.activeProject || !workbench.commandResult) {
      return
    }

    void refreshGitSummary()
  }, [refreshGitSummary, workbench.activeProject, workbench.commandResult])

  useEffect(() => {
    saveWorkbenchLayoutSizes(layoutSizes)
  }, [layoutSizes])

  useEffect(() => {
    if (!selectedTopRunCommand && topRunOptions[0]) {
      setSelectedTopRunCommand(topRunOptions[0].value)
      return
    }

    if (
      selectedTopRunCommand &&
      topRunOptions.length &&
      !topRunOptions.some((option) => option.value === selectedTopRunCommand)
    ) {
      setSelectedTopRunCommand(topRunOptions[0]?.value ?? '')
    }
  }, [selectedTopRunCommand, topRunOptions])

  async function runAndRefreshGit<T>(action: () => Promise<T>): Promise<T> {
    const result = await action()
    await refreshGitSummary()
    return result
  }

  async function selectEditorFile(path: string): Promise<void> {
    setEditorDiffItem(null)
    await workbench.selectFile(path)
  }

  function openEditorDiff(item: WorkbenchGitChangeItem): void {
    setEditorDiffItem(item)
  }

  async function refreshProjectAndGit(): Promise<void> {
    await workbench.refreshRootDirectory()
    await refreshGitSummary()
  }

  async function openProjectWindow(project: WorkbenchProject): Promise<void> {
    try {
      await window.api.openWorkbenchWindow({ projectId: project.id, projectName: project.name })
    } catch (error) {
      const appError = AppError.from(error)
      message.error({
        title: t('workbench.openProjectWindowFailed'),
        description: appError.message,
      })
    }
  }

  async function addProjectFromManager(): Promise<void> {
    if (standalone) {
      await workbench.addProject()
      return
    }

    await workbench.addProject(openProjectWindow)
  }

  async function handleRepositoryChanged(): Promise<void> {
    workbench.closeAllOpenFiles()
    workbench.selectEntryPath(null)
    await refreshProjectAndGit()
  }

  function runTopCommand(): void {
    if (!activeTopRunCommand || workbench.isRunningCommand) {
      return
    }

    openBottomTool('run')
    void workbench.runCommand(activeTopRunCommand)
  }

  useEffect(() => {
    if (!standalone || !lockedProjectId || workbench.activeProject?.id === lockedProjectId) {
      return
    }

    const lockedProject = workbench.sortedProjects.find((project) => project.id === lockedProjectId)
    if (!lockedProject || lockedProjectOpenAttemptRef.current === lockedProjectId) {
      return
    }

    lockedProjectOpenAttemptRef.current = lockedProjectId
    void workbench.openProject(lockedProject)
  }, [lockedProjectId, standalone, workbench])

  useEffect(() => {
    if (!standalone || !workbench.activeProject) {
      return
    }

    document.title = workbench.activeProject.name
  }, [standalone, workbench.activeProject])

  useEffect(() => {
    if (!workbench.saveRevision || refreshedSaveRevisionRef.current === workbench.saveRevision) {
      return
    }

    refreshedSaveRevisionRef.current = workbench.saveRevision
    void refreshGitSummary()
  }, [refreshGitSummary, workbench.saveRevision])

  useEffect(() => {
    if (
      editorDiffItem &&
      !gitChangeItems.some(
        (item) =>
          item.path === editorDiffItem.path &&
          item.group === editorDiffItem.group &&
          item.statusCode === editorDiffItem.statusCode
      )
    ) {
      setEditorDiffItem(null)
    }
  }, [editorDiffItem, gitChangeItems])

  if (!standalone) {
    return (
      <WorkbenchProjectManager
        projects={workbench.sortedProjects}
        isPicking={workbench.isPicking}
        onAddProject={() => void addProjectFromManager()}
        onOpenProject={(project) => void openProjectWindow(project)}
        onRemoveProject={workbench.removeProject}
      />
    )
  }

  if (!workbench.activeProject) {
    const lockedProjectExists =
      !!lockedProjectId &&
      workbench.sortedProjects.some((project) => project.id === lockedProjectId)

    return (
      <main className={styles.root}>
        <div className={styles.managerShell}>
          <section className={styles.emptyManager}>
            <p className={styles.emptyTitle}>
              {lockedProjectExists
                ? t('workbench.openingProject')
                : t('workbench.projectUnavailableTitle')}
            </p>
            <p className={styles.emptyDescription}>
              {lockedProjectExists
                ? t('workbench.openingProjectDescription')
                : t('workbench.projectUnavailableDescription')}
            </p>
          </section>
        </div>
      </main>
    )
  }

  const commandStatusLabel = workbench.isRunningCommand
    ? t('workbench.commandRunning')
    : workbench.isValidationStale
      ? t('workbench.commandStale')
      : workbench.commandResult
        ? workbench.commandResult.success
          ? t('workbench.commandSucceeded')
          : workbench.commandResult.timedOut
            ? t('workbench.commandTimedOut')
            : t('workbench.commandFailedStatus')
        : t('workbench.commandIdle')

  return (
    <main className={styles.root}>
      <div
        className={styles.workbenchShell}
        data-standalone={standalone ? 'true' : 'false'}
        style={workbenchLayoutStyle}
      >
        {standalone ? <div className={styles.workbenchDragRegion} /> : null}
        <header className={styles.workbenchTopToolbar}>
          <div className={styles.topToolbarLeft}>
            {gitSummary?.repository ? (
              <div className={styles.topGitControl}>
                <WorkspaceGitCommitControl
                  sessionId={workbenchSessionId}
                  refreshKey={topGitRefreshKey}
                  disabled={workbench.hasUnsavedOpenTabs}
                  onRepositoryChanged={handleRepositoryChanged}
                />
              </div>
            ) : (
              <button
                type="button"
                className={styles.topGitFallback}
                onClick={() => openBottomTool('git')}
              >
                <WarningCircleIcon size={15} />
                {t('workbench.gitChanges')}
              </button>
            )}
          </div>
          <div className={styles.topToolbarRight}>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className={styles.topToolbarIconButton}
              title={t('workbench.quickOpenTitle')}
              aria-label={t('workbench.quickOpenTitle')}
              onClick={() => setIsQuickOpenOpen(true)}
            >
              <MagnifyingGlassIcon size={17} />
            </Button>
            <Select
              value={activeTopRunCommand || undefined}
              options={topRunOptions}
              variant="bare"
              size="sm"
              disabled={!topRunOptions.length || workbench.isRunningCommand}
              placeholder={t('workbench.runConfigurationPlaceholder')}
              onChange={setSelectedTopRunCommand}
            />
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className={styles.topRunButton}
              title={t('workbench.runCommand')}
              aria-label={t('workbench.runCommand')}
              disabled={!activeTopRunCommand || workbench.isRunningCommand}
              onClick={runTopCommand}
            >
              {workbench.isRunningCommand ? (
                <SpinnerGapIcon size={17} className={styles.spinIcon} />
              ) : (
                <PlayIcon size={17} weight="fill" />
              )}
            </Button>
          </div>
        </header>
        <section
          className={styles.ideBody}
          data-right-tool-open={isRightToolOpen ? 'true' : 'false'}
        >
          <aside className={styles.leftToolPane}>
            <nav className={styles.leftToolRail} aria-label={t('workbench.leftToolWindows')}>
              <button
                type="button"
                className={styles.leftToolButton}
                data-active={activeLeftTool === 'project' ? 'true' : 'false'}
                title={t('workbench.projectView')}
                aria-label={t('workbench.projectView')}
                onClick={() => setActiveLeftTool('project')}
              >
                <FolderIcon size={18} weight="duotone" />
              </button>
              <button
                type="button"
                className={styles.leftToolButton}
                data-active={activeLeftTool === 'commit' ? 'true' : 'false'}
                title={t('workbench.commitToolWindow')}
                aria-label={t('workbench.commitToolWindow')}
                onClick={() => setActiveLeftTool('commit')}
              >
                <GitCommitIcon size={18} />
              </button>
            </nav>
            <div className={styles.leftToolContent}>
              {activeLeftTool === 'project' ? (
                <WorkbenchFilePanel
                  project={workbench.activeProject}
                  rootEntries={workbench.rootEntries}
                  selectedEntryPath={workbench.selectedEntryPath}
                  expandedPaths={workbench.expandedPaths}
                  childrenByPath={workbench.childrenByPath}
                  searchQuery={workbench.searchQuery}
                  normalizedSearchQuery={workbench.normalizedSearchQuery}
                  searchResult={workbench.searchResult}
                  contentSearchMatches={contentSearchMatches}
                  searchActive={workbench.searchActive}
                  isLoadingTree={workbench.isLoadingTree}
                  isMutatingTree={workbench.isMutatingTree}
                  isSearchingEntries={workbench.isSearchingEntries}
                  isIndexingProject={workbench.isIndexingProject}
                  gitDecorations={gitDecorations}
                  onSelectEntryPath={workbench.selectEntryPath}
                  onCreateEntry={(type, parentEntry, name) =>
                    runAndRefreshGit(() => workbench.createTreeEntry(type, parentEntry, name))
                  }
                  onRenameEntry={(entry, name) =>
                    runAndRefreshGit(() => workbench.renameTreeEntry(entry, name))
                  }
                  onDeleteEntries={(entries) =>
                    runAndRefreshGit(() => workbench.deleteTreeEntries(entries))
                  }
                  onMoveEntries={(entries, parentEntry, _index) =>
                    runAndRefreshGit(() => workbench.moveTreeEntries(entries, parentEntry))
                  }
                  onSearchQueryChange={workbench.setSearchQuery}
                  onResetSearch={workbench.resetSearch}
                  onRefreshProject={() => void refreshProjectAndGit()}
                  onCloseProject={standalone ? undefined : workbench.closeProject}
                  onOpenSearchEntry={(entry) => void workbench.openSearchEntry(entry)}
                  onOpenContentSearchMatch={(match) =>
                    void goToEditorLocation(match.path, match.line, match.column)
                  }
                  onSetDirectoryOpen={(path, open) => void workbench.setDirectoryOpen(path, open)}
                  onSelectFile={(path) => void selectEditorFile(path)}
                />
              ) : (
                <WorkbenchCommitPanel
                  sessionId={workbenchSessionId}
                  summary={gitSummary}
                  changeItems={gitChangeItems}
                  hasUnsavedOpenTabs={workbench.hasUnsavedOpenTabs}
                  isLoading={isLoadingGitSummary}
                  error={gitSummaryError}
                  selectedFilePath={workbench.selectedFilePath}
                  onRefresh={refreshGitSummary}
                  onOpenDiff={openEditorDiff}
                  onOpenFile={(path) => void selectEditorFile(path)}
                />
              )}
            </div>
          </aside>
          <div
            className={`${styles.verticalResizeHandle} ${styles.fileResizeHandle}`}
            role="separator"
            aria-orientation="vertical"
            aria-label={t('workbench.resizeFilePane')}
            onPointerDown={(event) => beginResizePane('file', event)}
            onDoubleClick={() => resetPaneSize('file')}
          />

          <section className={styles.ideMainPane}>
            <Suspense
              fallback={
                <div className={styles.editorEmpty}>
                  <p>{t('workbench.loadingFile')}</p>
                </div>
              }
            >
              <LazyWorkbenchEditorPanel
                projectName={workbench.activeProject.name}
                selectedFilePath={workbench.selectedFilePath}
                selectedFile={workbench.selectedFile}
                editorContent={workbench.editorContent}
                openTabs={workbench.openTabs}
                projectRoot={workbench.activeProject.rootPath}
                diffSessionId={workbenchSessionId}
                activeDiffItem={editorDiffItem}
                hasUnsavedChanges={workbench.hasUnsavedChanges}
                canEditSelectedFile={workbench.canEditSelectedFile}
                projectContextIndex={workbench.projectContextIndex}
                isLoadingFile={workbench.isLoadingFile}
                isSavingFile={workbench.isSavingFile}
                gitDecorations={gitDecorations}
                onSelectOpenFile={(path) => void selectEditorFile(path)}
                onCloseOpenFile={workbench.closeOpenFile}
                onCloseOtherOpenFiles={workbench.closeOtherOpenFiles}
                onCloseAllOpenFiles={workbench.closeAllOpenFiles}
                onCloseUnmodifiedOpenFiles={workbench.closeUnmodifiedOpenFiles}
                onCloseDiffTab={() => setEditorDiffItem(null)}
                onRevertSelectedFile={workbench.revertSelectedFile}
                onSaveSelectedFile={() => void runAndRefreshGit(workbench.saveSelectedFile)}
                onSaveAllOpenFiles={() => void runAndRefreshGit(workbench.saveAllOpenFiles)}
                onEditorContentChange={workbench.setEditorContent}
                onOpenDirectory={(path) => void workbench.openDirectory(path)}
                onRevealSelectedFile={() => {
                  if (workbench.selectedFilePath) {
                    void workbench.revealEntryPath(workbench.selectedFilePath)
                  }
                }}
                onOpenQuickOpen={() => setIsQuickOpenOpen(true)}
                onToggleGitTool={() => openBottomTool('git')}
                onToggleProblems={() => toggleRightTool('problems')}
                onCursorPositionChange={setEditorCursorPosition}
                navigationRequest={editorNavigationRequest}
              />
            </Suspense>
          </section>

          <div
            className={`${styles.verticalResizeHandle} ${styles.rightResizeHandle}`}
            role="separator"
            aria-orientation="vertical"
            aria-label={t('workbench.resizeRightPane')}
            onPointerDown={(event) => beginResizePane('right', event)}
            onDoubleClick={() => resetPaneSize('right')}
          />
          <aside className={styles.ideRightPane} data-open={isRightToolOpen ? 'true' : 'false'}>
            {isRightToolOpen ? (
              <div className={styles.rightToolContent}>
                {activeRightTool === 'actions' ? (
                  <WorkbenchActionPanel
                    project={workbench.activeProject}
                    selectedEntry={workbench.selectedEntry}
                    selectedFilePath={workbench.selectedFilePath}
                    selectedFile={workbench.selectedFile}
                    editorContent={workbench.editorContent}
                    openTabs={workbench.openTabs}
                    hasUnsavedChanges={workbench.hasUnsavedChanges}
                    projectContextIndex={workbench.projectContextIndex}
                    commandInput={workbench.commandInput}
                    commandResult={workbench.commandResult}
                    commandSuggestions={workbench.commandSuggestions}
                    runConfigurations={workbench.runConfigurations}
                    isValidationStale={workbench.isValidationStale}
                    isRunningCommand={workbench.isRunningCommand}
                    onRunCommand={(command) => void workbench.runCommand(command)}
                  />
                ) : activeRightTool === 'outline' || activeRightTool === 'problems' ? (
                  <WorkbenchCodeInsightPanel
                    mode={activeRightTool}
                    selectedFile={workbench.selectedFile}
                    editorContent={workbench.editorContent}
                    openTabs={workbench.openTabs}
                    selectedFilePath={workbench.selectedFilePath}
                    commandResult={workbench.commandResult}
                    onGoToLocation={(path, line, column) =>
                      void goToEditorLocation(path, line, column)
                    }
                  />
                ) : null}
              </div>
            ) : null}
            <WorkbenchRightToolStrip activeTool={activeRightTool} onToggleTool={toggleRightTool} />
          </aside>
        </section>
        <div
          className={styles.horizontalResizeHandle}
          role="separator"
          aria-orientation="horizontal"
          aria-label={t('workbench.resizeTerminalPane')}
          onPointerDown={(event) => beginResizePane('command', event)}
          onDoubleClick={() => resetPaneSize('command')}
        />
        <WorkbenchCommandPanel
          activeTool={activeBottomTool}
          runOutputLines={workbench.runOutputLines}
          commandHistory={workbench.commandHistory}
          runConfigurations={workbench.runConfigurations}
          projectFiles={workbench.projectContextIndex.files}
          terminalSessions={workbench.terminalSessions}
          activeTerminalSessionId={workbench.activeTerminalSessionId}
          isCollapsed={isCommandPanelCollapsed}
          gitPanel={
            <WorkbenchChangesPanel
              sessionId={workbenchSessionId}
              projectRoot={workbench.activeProject.rootPath}
              summary={gitSummary}
              changeItems={gitChangeItems}
              hasUnsavedOpenTabs={workbench.hasUnsavedOpenTabs}
              isLoading={isLoadingGitSummary}
              error={gitSummaryError}
              selectedFilePath={workbench.selectedFilePath}
              onRefresh={refreshGitSummary}
              onRepositoryChanged={handleRepositoryChanged}
              onOpenFile={(path) => void selectEditorFile(path)}
            />
          }
          onActiveToolChange={(tool) => {
            setActiveBottomTool(tool)
            setIsCommandPanelCollapsed(false)
          }}
          onToggleCollapsed={() => setIsCommandPanelCollapsed((collapsed) => !collapsed)}
          onCreateTerminalSession={() => void workbench.createTerminalSession()}
          onActiveTerminalSessionChange={workbench.setActiveTerminalSessionId}
          onTerminalInputChange={workbench.setTerminalInput}
          onRunTerminalInput={(sessionId) => void workbench.runTerminalInput(sessionId)}
          onStopTerminalSession={(sessionId) => void workbench.stopTerminalSession(sessionId)}
          onCloseTerminalSession={workbench.closeTerminalSession}
        />
        <WorkbenchStatusBar
          selectedFilePath={editorDiffItem?.path ?? workbench.selectedFilePath}
          cursorPosition={editorCursorPosition}
          hasUnsavedChanges={editorDiffItem ? false : workbench.hasUnsavedChanges}
          isSavingFile={workbench.isSavingFile}
          openFileCount={workbench.openTabs.length}
          commandStatusLabel={commandStatusLabel}
        />
      </div>
      <WorkbenchQuickOpen
        isOpen={isQuickOpenOpen}
        files={workbench.projectContextIndex.files}
        openTabs={workbench.openTabs}
        onClose={() => setIsQuickOpenOpen(false)}
        onOpenFile={(path) => void selectEditorFile(path)}
      />
    </main>
  )
}
