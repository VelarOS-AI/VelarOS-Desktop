/**
 * 独立工作台主界面拼装：左侧工具栏、文件/提交面板、编辑器、右侧工具、底部命令面板与各对话框。
 * 仅消费 `useWorkbenchPageContext` 的 model，DOM/CSS 与原 WorkbenchPage 逐字一致。
 */
import { Button } from '@velaros/ui/primitives/buttons/Button'
import { IconButton } from '@velaros/ui/primitives/buttons/IconButton'
import { Paragraph } from '@velaros/ui/primitives/display/Paragraph'
import { Title } from '@velaros/ui/primitives/display/Title'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@velaros/ui/primitives/overlays/Dialog'
import { type ReactElement } from 'react'
import {
  FolderIcon,
  GitBranchIcon,
  GitCommitIcon,
  PlayIcon,
  TerminalWindowIcon,
  WarningCircleIcon,
} from '@phosphor-icons/react'
import type { WorkbenchLanguageServiceDiagnostic } from '@velaros/core/types'
import { StyleUtils } from '@utils/style/style.utils'

import { WorkbenchChatPanel } from '@/features/workbench/components/chat/WorkbenchChatPanel'
import { RightToolStrip } from '@/features/workbench/components/chrome/RightToolStrip'
import { StatusBar } from '@/features/workbench/components/chrome/StatusBar'
import { CodeGraphDialog } from '@/features/workbench/components/codeGraph/CodeGraphDialog'
import { CodeInsightPanel } from '@/features/workbench/components/editor/CodeInsightPanel'
import { EditorPanel } from '@/features/workbench/components/editor/EditorPanel'
import { FilePanel } from '@/features/workbench/components/files/FilePanel'
import { ChangesPanel } from '@/features/workbench/components/git/ChangesPanel'
import { CommitPanel } from '@/features/workbench/components/git/CommitPanel'
import { ProjectAiIndexDetailsDialog } from '@/features/workbench/components/project/ProjectAiIndexDetailsDialog'
import { QuickOpen } from '@/features/workbench/components/project/QuickOpen'
import { WorkbenchSettingsDialog } from '@/features/workbench/components/settings/WorkbenchSettingsDialog'
import { type BottomTool,CommandPanel } from '@/features/workbench/components/terminal/CommandPanel'
import { useWorkbenchPageContext } from '@/features/workbench/WorkbenchPageModelContext'

import styles from '@/styles/features/workbench/WorkbenchPage.module.css'

const cx = StyleUtils.bindCx(styles)
const EMPTY_FILE_DIAGNOSTICS: readonly WorkbenchLanguageServiceDiagnostic[] = []

export function StandaloneWorkbenchPagePresentation(): ReactElement {
  const {
    workbench,
    surface,
    layout,
    projectGitSettings,
    workbenchPreferences,
    workbenchKeymap,
    gitState,
    topRunControl,
    editorNavigation,
    chatChangePreview,
    gitChangeActions,
    chrome,
    dialogs,
    actions,
  } = useWorkbenchPageContext()
  const {
    translate,
    locale,
    t,
    globalGitConfig,
    contentSearchMatches,
    effectiveGitSshKeyPath,
    shellStyle,
    projectAiIndexSkipped,
    canOpenCodeGraph,
    macTitleInset,
    commandStatusLabel,
  } = chrome
  const {
    settingsOpen,
    setSettingsOpen,
    aiIndexPromptOpen,
    setAiIndexPromptOpen,
    aiIndexDetailsOpen,
    setAiIndexDetailsOpen,
    codeGraphOpen,
    setCodeGraphOpen,
  } = dialogs
  const {
    runTreeMutation,
    refreshGitPanel,
    refreshGitSnapshot,
    refreshProjectAndGit,
    handleRepositoryChanged,
    handleWorkbenchChatFileChangeOpen,
    handleWorkbenchChatFileChangesReview,
    toggleBottomTool,
    skipProjectAiIndex,
    startProjectAiIndex,
    openProjectMemory,
    createProjectAiRulesFile,
  } = actions

  if (!workbench.activeProject) {
    return (
      <main className={styles.root}>
        <div className={styles.managerShell}>
          <section className={styles.emptyManager}>
            <Title level={4} className={styles.emptyTitle}>
              {t('workbench.projectUnavailableTitle')}
            </Title>
            <Paragraph tone="secondary" spacing="none" className={styles.emptyDescription}>
              {t('workbench.projectUnavailableDescription')}
            </Paragraph>
          </section>
        </div>
      </main>
    )
  }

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

  return (
    <main className={styles.root}>
      <div
        className={styles.workbenchShell}
        data-standalone="true"
        data-mac-title-inset={macTitleInset ? 'true' : 'false'}
        data-right-tool-open={surface.isRightToolOpen ? 'true' : 'false'}
        data-command-panel-open={surface.isCommandPanelCollapsed ? 'false' : 'true'}
        data-workbench-theme={workbenchPreferences.preferences.theme}
        data-workbench-density={workbenchPreferences.preferences.density}
        data-workbench-accent={workbenchPreferences.preferences.accent}
        data-workbench-viewport={layout.viewportProfile}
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
                    summary: gitState.topBarSummary,
                    onRefresh: refreshGitPanel,
                    gitSshKeyPath: effectiveGitSshKeyPath,
                    hasRepository: gitState.hasGitRepository,
                    hasUnsavedOpenTabs: workbench.hasUnsavedOpenTabs,
                    variant: 'branch-menu-actions',
                    layout: 'pill',
                    onRepositoryChanged: handleRepositoryChanged,
                  }}
                  handlers={{
                    onSelectEntryPath: workbench.selectEntryPath,
                    onCreateEntry: (type, parentEntry, name) =>
                      runTreeMutation(() => workbench.createTreeEntry(type, parentEntry, name)),
                    onRenameEntry: (entry, name) =>
                      runTreeMutation(() => workbench.renameTreeEntry(entry, name)),
                    onDeleteEntries: (entries) =>
                      runTreeMutation(() => workbench.deleteTreeEntries(entries)),
                    onMoveEntries: (entries, parentEntry, _index) =>
                      runTreeMutation(() => workbench.moveTreeEntries(entries, parentEntry)),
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
                    onRefresh: refreshGitPanel,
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
                gitSummary: gitState.topBarSummary,
                onGitRefresh: refreshGitPanel,
                gitSshKeyPath: effectiveGitSshKeyPath,
                hasGitRepository: gitState.hasGitRepository,
                hasUnsavedOpenTabs: workbench.hasUnsavedOpenTabs,
                onRepositoryChanged: handleRepositoryChanged,
                onOpenGitBottomTool: () => surface.openBottomTool('git'),
                onOpenQuickOpen: surface.openQuickOpen,
                onOpenSettings: () => setSettingsOpen(true),
                topRun: topRunControl,
                isRunningCommand: workbench.isRunningCommand,
                hasActiveRunCommand: workbench.hasActiveRunCommand,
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
              selectedFileDiagnostics={
                workbench.selectedFilePath
                  ? (workbench.languageServiceInsights.diagnosticsByPath.get(
                      workbench.selectedFilePath
                    ) ?? EMPTY_FILE_DIAGNOSTICS)
                  : EMPTY_FILE_DIAGNOSTICS
              }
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
                      onContentChange: editorNavigation.updateLightTabContent,
                      onSave: () => void actions.saveEmbeddedLightTab(),
                    }
                  : null,
                onCloseDiffTab: editorNavigation.closeDiff,
              }}
              workspace={{
                onRevertSelectedFile: workbench.revertSelectedFile,
                onSaveSelectedFile: () => void workbench.saveSelectedFile(),
                onSaveAllOpenFiles: () => void workbench.saveAllOpenFiles(),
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
                onApplyLanguageServiceFileChanges: workbench.applyLanguageServiceFileChanges,
                onOpenQuickOpen: surface.openQuickOpen,
                onToggleGitTool: () => surface.openBottomTool('git'),
                onToggleProblems: () => surface.openBottomTool('problems'),
                onCursorPositionChange: editorNavigation.setCursorPosition,
                onActiveProblemIdChange: editorNavigation.setActiveProblemId,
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
          <div
            className={styles.rightToolPanel}
            data-open={surface.isRightToolOpen ? 'true' : 'false'}
          >
            {surface.activeRightTool === 'chat' && surface.isRightToolOpen ? (
              <div className={styles.rightToolContent} data-tool-window="chat">
                <WorkbenchChatPanel
                  projectRoot={workbench.activeProject.rootPath}
                  onOpenFileChange={(entry) => void handleWorkbenchChatFileChangeOpen(entry)}
                  onReviewFileChanges={(entries) =>
                    void handleWorkbenchChatFileChangesReview(entries)
                  }
                />
              </div>
            ) : surface.activeRightTool === 'outline' && surface.isRightToolOpen ? (
              <div className={styles.rightToolContent} data-tool-window="outline">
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
                  languageServiceInsights={workbench.languageServiceInsights}
                  onGoToLocation={(path, line, column) =>
                    void editorNavigation.goToLocation(path, line, column)
                  }
                />
              </div>
            ) : null}
          </div>
          <aside className={styles.rightToolRail} aria-label={t('workbench.rightToolWindows')}>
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
                    onRefresh: refreshGitPanel,
                    onRepositoryChanged: handleRepositoryChanged,
                  }}
                  onOpenFile={(path) => void editorNavigation.selectFile(path)}
                />
              }
              problemsPanel={
                <CodeInsightPanel
                  mode="problems"
                  hideHeader
                  projectRoot={workbench.activeProject.rootPath}
                  activeProblemId={editorNavigation.activeProblemId}
                  onActiveProblemChange={(problem) =>
                    editorNavigation.setActiveProblemId(problem.id)
                  }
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
                  languageServiceInsights={workbench.languageServiceInsights}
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
        activeProject={workbench.activeProject}
        openTabs={workbench.openTabs}
        onClose={surface.closeQuickOpen}
        onOpenLocation={(path, line, column) =>
          void editorNavigation.goToLocation(path, line, column)
        }
      />
    </main>
  )
}
