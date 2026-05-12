import { lazy, Suspense, useMemo, type ReactElement } from 'react'
import {
  FolderIcon,
  GitCommitIcon,
  MagnifyingGlassIcon,
  PlayIcon,
  SpinnerGapIcon,
  WarningCircleIcon,
} from '@phosphor-icons/react'
import { Button, Select } from '@/components/ui'
import { WorkspaceGitCommitControl } from '@/components/business'
import { useChat } from '@/hooks/chat'
import { useI18n } from '@/i18n'
import styles from '@/styles/features/workbench/WorkbenchPage.module.css'
import { WorkbenchActionPanel } from '@/features/workbench/components/actions/WorkbenchActionPanel'
import { WorkbenchCodeInsightPanel } from '@/features/workbench/components/editor/WorkbenchCodeInsightPanel'
import { WorkbenchChangesPanel } from '@/features/workbench/components/git/WorkbenchChangesPanel'
import { WorkbenchCommitPanel } from '@/features/workbench/components/git/WorkbenchCommitPanel'
import { WorkbenchCommandPanel } from '@/features/workbench/components/terminal/WorkbenchCommandPanel'
import { WorkbenchFilePanel } from '@/features/workbench/components/files/WorkbenchFilePanel'
import { WorkbenchProjectManager } from '@/features/workbench/components/project/WorkbenchProjectManager'
import { WorkbenchQuickOpen } from '@/features/workbench/components/project/WorkbenchQuickOpen'
import { WorkbenchRightToolStrip } from '@/features/workbench/components/chrome/WorkbenchRightToolStrip'
import { WorkbenchStatusBar } from '@/features/workbench/components/chrome/WorkbenchStatusBar'
import { useWorkbenchController } from '@/features/workbench/hooks/useWorkbenchController'
import { useWorkbenchEditorNavigationState } from '@/features/workbench/hooks/useWorkbenchEditorNavigationState'
import { useWorkbenchGitState } from '@/features/workbench/hooks/useWorkbenchGitState'
import { useWorkbenchKeyboardShortcuts } from '@/features/workbench/hooks/useWorkbenchKeyboardShortcuts'
import { useWorkbenchLayoutController } from '@/features/workbench/hooks/useWorkbenchLayoutController'
import { useWorkbenchProjectWindowActions } from '@/features/workbench/hooks/useWorkbenchProjectWindowActions'
import { useWorkbenchStandaloneProjectSync } from '@/features/workbench/hooks/useWorkbenchStandaloneProjectSync'
import { useWorkbenchSurfaceState } from '@/features/workbench/hooks/useWorkbenchSurfaceState'
import { useWorkbenchTopRunControl } from '@/features/workbench/hooks/useWorkbenchTopRunControl'
import { useWorkbenchAgentWorkspaceSignalsReporting } from '@/features/workbench/hooks/useWorkbenchAgentWorkspaceSignalsReporting'
import { getWorkbenchCommandStatusLabel } from '@/features/workbench/models/commands/workbenchCommandStatusModel'
import { buildWorkbenchContentSearchMatches } from '@/features/workbench/models/files/workbenchContentSearchModel'

const LazyWorkbenchEditorPanel = lazy(async () => {
  const module = await import('@/features/workbench/components/editor/WorkbenchEditorPanel')

  return { default: module.WorkbenchEditorPanel }
})

interface WorkbenchPageProps {
  standalone?: boolean
  lockedProjectId?: string | null
}

export function WorkbenchPage({
  standalone = false,
  lockedProjectId = null,
}: WorkbenchPageProps): ReactElement {
  const { t } = useI18n()
  const { currentSession } = useChat()
  const chatSessionIdForAgentSignals =
    currentSession.kind === 'chat' ? currentSession.id : null
  const workbench = useWorkbenchController()
  const { openProjectWindow } = useWorkbenchProjectWindowActions()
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
    standalone,
    onOpenProject: workbench.openProject,
  })

  useWorkbenchAgentWorkspaceSignalsReporting({
    projectRoot: workbench.activeProject?.rootPath,
    chatSessionId: chatSessionIdForAgentSignals,
    focusedRelativePath: workbench.selectedFilePath,
    cursor: editorNavigation.cursorPosition,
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

  const commandStatusLabel = getWorkbenchCommandStatusLabel(
    {
      commandResult: workbench.commandResult,
      isRunningCommand: workbench.isRunningCommand,
      isValidationStale: workbench.isValidationStale,
    },
    t
  )

  return (
    <main className={styles.root}>
      <div
        className={styles.workbenchShell}
        data-standalone={standalone ? 'true' : 'false'}
        style={layout.style}
      >
        {standalone ? <div className={styles.workbenchDragRegion} /> : null}
        <header className={styles.workbenchTopToolbar}>
          <div className={styles.topToolbarLeft}>
            {gitState.summary?.repository ? (
              <div className={styles.topGitControl}>
                <WorkspaceGitCommitControl
                  sessionId={gitState.sessionId}
                  refreshKey={gitState.topRefreshKey}
                  disabled={workbench.hasUnsavedOpenTabs}
                  onRepositoryChanged={handleRepositoryChanged}
                />
              </div>
            ) : (
              <button
                type="button"
                className={styles.topGitFallback}
                onClick={() => surface.openBottomTool('git')}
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
              onClick={surface.openQuickOpen}
            >
              <MagnifyingGlassIcon size={17} />
            </Button>
            <Select
              value={topRunControl.activeCommand || undefined}
              options={topRunControl.options}
              variant="bare"
              size="sm"
              disabled={!topRunControl.options.length || workbench.isRunningCommand}
              placeholder={t('workbench.runConfigurationPlaceholder')}
              onChange={topRunControl.setSelectedCommand}
            />
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className={styles.topRunButton}
              title={t('workbench.runCommand')}
              aria-label={t('workbench.runCommand')}
              disabled={!topRunControl.activeCommand || workbench.isRunningCommand}
              onClick={topRunControl.run}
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
          data-right-tool-open={surface.isRightToolOpen ? 'true' : 'false'}
        >
          <aside className={styles.leftToolPane}>
            <nav className={styles.leftToolRail} aria-label={t('workbench.leftToolWindows')}>
              <button
                type="button"
                className={styles.leftToolButton}
                data-active={surface.activeLeftTool === 'project' ? 'true' : 'false'}
                title={t('workbench.projectView')}
                aria-label={t('workbench.projectView')}
                onClick={() => surface.setActiveLeftTool('project')}
              >
                <FolderIcon size={18} weight="duotone" />
              </button>
              <button
                type="button"
                className={styles.leftToolButton}
                data-active={surface.activeLeftTool === 'commit' ? 'true' : 'false'}
                title={t('workbench.commitToolWindow')}
                aria-label={t('workbench.commitToolWindow')}
                onClick={() => surface.setActiveLeftTool('commit')}
              >
                <GitCommitIcon size={18} />
              </button>
            </nav>
            <div className={styles.leftToolContent}>
              {surface.activeLeftTool === 'project' ? (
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
                  gitDecorations={gitState.decorations}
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
                    void editorNavigation.goToLocation(match.path, match.line, match.column)
                  }
                  onSetDirectoryOpen={(path, open) => void workbench.setDirectoryOpen(path, open)}
                  onSelectFile={(path) => void editorNavigation.selectFile(path)}
                />
              ) : (
                <WorkbenchCommitPanel
                  sessionId={gitState.sessionId}
                  summary={gitState.summary}
                  changeItems={gitState.changeItems}
                  hasUnsavedOpenTabs={workbench.hasUnsavedOpenTabs}
                  isLoading={gitState.isLoading}
                  error={gitState.error}
                  selectedFilePath={workbench.selectedFilePath}
                  onRefresh={gitState.refresh}
                  onOpenDiff={editorNavigation.openDiff}
                  onOpenFile={(path) => void editorNavigation.selectFile(path)}
                />
              )}
            </div>
          </aside>
          <div
            className={`${styles.verticalResizeHandle} ${styles.fileResizeHandle}`}
            role="separator"
            aria-orientation="vertical"
            aria-label={t('workbench.resizeFilePane')}
            onPointerDown={(event) => layout.beginResizePane('file', event)}
            onDoubleClick={() => layout.resetPaneSize('file')}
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
                diffSessionId={gitState.sessionId}
                activeDiffItem={editorNavigation.diffItem}
                hasUnsavedChanges={workbench.hasUnsavedChanges}
                canEditSelectedFile={workbench.canEditSelectedFile}
                projectContextIndex={workbench.projectContextIndex}
                isLoadingFile={workbench.isLoadingFile}
                isSavingFile={workbench.isSavingFile}
                gitDecorations={gitState.decorations}
                onSelectOpenFile={(path) => void editorNavigation.selectFile(path)}
                onCloseOpenFile={workbench.closeOpenFile}
                onCloseOtherOpenFiles={workbench.closeOtherOpenFiles}
                onCloseAllOpenFiles={workbench.closeAllOpenFiles}
                onCloseUnmodifiedOpenFiles={workbench.closeUnmodifiedOpenFiles}
                onCloseDiffTab={editorNavigation.closeDiff}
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
                onOpenQuickOpen={surface.openQuickOpen}
                onToggleGitTool={() => surface.openBottomTool('git')}
                onToggleProblems={() => surface.toggleRightTool('problems')}
                onCursorPositionChange={editorNavigation.setCursorPosition}
                navigationRequest={editorNavigation.navigationRequest}
              />
            </Suspense>
          </section>

          <div
            className={`${styles.verticalResizeHandle} ${styles.rightResizeHandle}`}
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
                ) : surface.activeRightTool === 'outline' ||
                  surface.activeRightTool === 'problems' ? (
                  <WorkbenchCodeInsightPanel
                    mode={surface.activeRightTool}
                    selectedFile={workbench.selectedFile}
                    editorContent={workbench.editorContent}
                    openTabs={workbench.openTabs}
                    selectedFilePath={workbench.selectedFilePath}
                    commandResult={workbench.commandResult}
                    onGoToLocation={(path, line, column) =>
                      void editorNavigation.goToLocation(path, line, column)
                    }
                  />
                ) : null}
              </div>
            ) : null}
            <WorkbenchRightToolStrip
              activeTool={surface.activeRightTool}
              onToggleTool={surface.toggleRightTool}
            />
          </aside>
        </section>
        <div
          className={styles.horizontalResizeHandle}
          role="separator"
          aria-orientation="horizontal"
          aria-label={t('workbench.resizeTerminalPane')}
          onPointerDown={(event) => layout.beginResizePane('command', event)}
          onDoubleClick={() => layout.resetPaneSize('command')}
        />
        <WorkbenchCommandPanel
          activeTool={surface.activeBottomTool}
          runOutputLines={workbench.runOutputLines}
          commandHistory={workbench.commandHistory}
          runConfigurations={workbench.runConfigurations}
          projectFiles={workbench.projectContextIndex.files}
          terminalSessions={workbench.terminalSessions}
          activeTerminalSessionId={workbench.activeTerminalSessionId}
          isCollapsed={surface.isCommandPanelCollapsed}
          gitPanel={
            <WorkbenchChangesPanel
              sessionId={gitState.sessionId}
              projectRoot={workbench.activeProject.rootPath}
              summary={gitState.summary}
              changeItems={gitState.changeItems}
              hasUnsavedOpenTabs={workbench.hasUnsavedOpenTabs}
              isLoading={gitState.isLoading}
              error={gitState.error}
              selectedFilePath={workbench.selectedFilePath}
              onRefresh={gitState.refresh}
              onRepositoryChanged={handleRepositoryChanged}
              onOpenFile={(path) => void editorNavigation.selectFile(path)}
            />
          }
          onActiveToolChange={(tool) => {
            surface.setActiveBottomTool(tool)
          }}
          onToggleCollapsed={surface.toggleCommandPanelCollapsed}
          onCreateTerminalSession={() => void workbench.createTerminalSession()}
          onActiveTerminalSessionChange={workbench.setActiveTerminalSessionId}
          onTerminalInputChange={workbench.setTerminalInput}
          onRunTerminalInput={(sessionId) => void workbench.runTerminalInput(sessionId)}
          onStopTerminalSession={(sessionId) => void workbench.stopTerminalSession(sessionId)}
          onCloseTerminalSession={workbench.closeTerminalSession}
        />
        <WorkbenchStatusBar
          selectedFilePath={editorNavigation.diffItem?.path ?? workbench.selectedFilePath}
          cursorPosition={editorNavigation.cursorPosition}
          hasUnsavedChanges={editorNavigation.diffItem ? false : workbench.hasUnsavedChanges}
          isSavingFile={workbench.isSavingFile}
          openFileCount={workbench.openTabs.length}
          commandStatusLabel={commandStatusLabel}
        />
      </div>
      <WorkbenchQuickOpen
        isOpen={surface.isQuickOpenOpen}
        files={workbench.projectContextIndex.files}
        openTabs={workbench.openTabs}
        onClose={surface.closeQuickOpen}
        onOpenFile={(path) => void editorNavigation.selectFile(path)}
      />
    </main>
  )
}
