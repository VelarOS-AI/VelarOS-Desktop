/**
 * 工作台路由页面；IDE surface 装配层在此组合，子模块在 `@/features/workbench`。
 */
import { useEffect, useMemo, type ReactElement } from 'react'
import {
  FolderIcon,
  GitBranchIcon,
  GitCommitIcon,
  PlayIcon,
  TerminalWindowIcon,
  WarningCircleIcon,
} from '@phosphor-icons/react'
import { IconButton, Paragraph, Title } from '@velaros/ui-foundation'
import { useI18n } from '@/i18n'
import styles from '@/styles/features/workbench/WorkbenchPage.module.css'
import {
  ActionPanel,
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
  useWorkbenchController,
  useWorkbenchEditorNavigationState,
  useWorkbenchGitState,
  useWorkbenchKeyboardShortcuts,
  useWorkbenchLayoutController,
  useWorkbenchProjectController,
  useWorkbenchProjectWindowActions,
  useWorkbenchStandaloneProjectSync,
  useWorkbenchSurfaceState,
  useWorkbenchTopRunControl,
} from '@/features/workbench'
import type { BottomTool } from '@/features/workbench/components/terminal/CommandPanel'
import { EditorPanel } from '@/features/workbench/components/editor/EditorPanel'

const EXTERNAL_WORKSPACE_REFRESH_INTERVAL_MS = 5000

interface WorkbenchPageProps {
  standalone?: boolean
  lockedProjectId?: string | null
}

export function WorkbenchPage({
  standalone = false,
  lockedProjectId = null,
}: WorkbenchPageProps): ReactElement {
  if (!standalone) {
    return <WorkbenchProjectManagerRoute />
  }

  return <StandaloneWorkbenchPage lockedProjectId={lockedProjectId} />
}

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

function StandaloneWorkbenchPage({
  lockedProjectId = null,
}: Pick<WorkbenchPageProps, 'lockedProjectId'>): ReactElement {
  const { t } = useI18n()
  const workbench = useWorkbenchController()
  const surface = useWorkbenchSurfaceState()
  const layout = useWorkbenchLayoutController()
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

  /** `titleBarStyle: hiddenInset`: reserve horizontal inset for macOS traffic lights on the standalone window */
  const macTitleInset =
    typeof navigator !== 'undefined' &&
    (/^Mac/i.test(navigator.platform) || /\bMac OS X\b/i.test(navigator.userAgent))

  useWorkbenchKeyboardShortcuts({
    activeRightTool: surface.activeRightTool,
    enabled: !!workbench.activeProject,
    isQuickOpenOpen: surface.isQuickOpenOpen,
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

  useWorkbenchAgentWorkspaceSignalsReporting({
    projectRoot: workbench.activeProject?.rootPath,
    chatSessionId: null,
    focusedRelativePath: workbench.selectedFilePath,
    cursor: editorNavigation.cursorPosition,
  })

  useEffect(() => {
    if (!workbench.activeProject) {
      return undefined
    }

    let isRefreshing = false
    const refreshIfVisible = async (): Promise<void> => {
      if (document.visibilityState === 'hidden' || isRefreshing) {
        return
      }

      isRefreshing = true
      try {
        await workbench.refreshLoadedDirectories()
        await gitState.refresh()
      } finally {
        isRefreshing = false
      }
    }
    const scheduleRefresh = (): void => {
      void refreshIfVisible()
    }
    const handleVisibilityChange = (): void => {
      if (document.visibilityState === 'visible') {
        scheduleRefresh()
      }
    }

    const intervalId = window.setInterval(scheduleRefresh, EXTERNAL_WORKSPACE_REFRESH_INTERVAL_MS)
    window.addEventListener('focus', scheduleRefresh)
    document.addEventListener('visibilitychange', handleVisibilityChange)

    return (): void => {
      window.clearInterval(intervalId)
      window.removeEventListener('focus', scheduleRefresh)
      document.removeEventListener('visibilitychange', handleVisibilityChange)
    }
  }, [gitState.refresh, workbench.activeProject?.id, workbench.refreshLoadedDirectories])

  async function runAndRefreshGit<T>(action: () => Promise<T>): Promise<T> {
    const result = await action()
    await gitState.refresh()
    return result
  }

  async function refreshProjectAndGit(): Promise<void> {
    await workbench.refreshRootDirectory()
    await gitState.refresh()
  }

  async function handleRepositoryChanged(): Promise<void> {
    workbench.closeAllOpenFiles()
    workbench.selectEntryPath(null)
    await refreshProjectAndGit()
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

  return (
    <main className={styles.root}>
      <div
        className={styles.workbenchShell}
        data-standalone="true"
        data-mac-title-inset={macTitleInset ? 'true' : 'false'}
        data-command-panel-open={surface.isCommandPanelCollapsed ? 'false' : 'true'}
        style={layout.style}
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
            className={[styles.verticalResizeHandle, styles.fileResizeHandle]
              .filter(Boolean)
              .join(' ')}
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
                hasGitRepository: !!gitState.summary?.repository,
                hasUnsavedOpenTabs: workbench.hasUnsavedOpenTabs,
                onRepositoryChanged: handleRepositoryChanged,
                onOpenGitBottomTool: () => surface.openBottomTool('git'),
                onOpenQuickOpen: surface.openQuickOpen,
                topRun: topRunControl,
                isRunningCommand: workbench.isRunningCommand,
              }}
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
                onOpenQuickOpen: surface.openQuickOpen,
                onToggleGitTool: () => surface.openBottomTool('git'),
                onToggleProblems: () => surface.openBottomTool('problems'),
                onCursorPositionChange: editorNavigation.setCursorPosition,
                navigationRequest: editorNavigation.navigationRequest,
              }}
            />
          </section>

          <div
            className={[styles.verticalResizeHandle, styles.rightResizeHandle]
              .filter(Boolean)
              .join(' ')}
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
                {surface.activeRightTool === 'actions' ? (
                  <ActionPanel
                    workbenchProject={{
                      project: workbench.activeProject,
                      projectContextIndex: workbench.projectContextIndex,
                    }}
                    workbenchSelection={{
                      selectedEntry: workbench.selectedEntry,
                      selectedFilePath: workbench.selectedFilePath,
                      selectedFile: workbench.selectedFile,
                    }}
                    workbenchEditor={{
                      editorContent: workbench.editorContent,
                      openTabs: workbench.openTabs,
                      hasUnsavedChanges: workbench.hasUnsavedChanges,
                    }}
                    workbenchCommand={{
                      commandInput: workbench.commandInput,
                      commandResult: workbench.commandResult,
                      commandSuggestions: workbench.commandSuggestions,
                      runConfigurations: workbench.runConfigurations,
                      isValidationStale: workbench.isValidationStale,
                      isRunningCommand: workbench.isRunningCommand,
                    }}
                    onRunCommand={(command: string) => void workbench.runCommand(command)}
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
          selectedFilePath={editorNavigation.diffItem?.path ?? workbench.selectedFilePath}
          cursorPosition={editorNavigation.cursorPosition}
          hasUnsavedChanges={editorNavigation.diffItem ? false : workbench.hasUnsavedChanges}
          isSavingFile={workbench.isSavingFile}
          openFileCount={workbench.openTabs.length}
          commandStatusLabel={commandStatusLabel}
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
