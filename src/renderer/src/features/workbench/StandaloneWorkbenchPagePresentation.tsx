/**
 * 独立工作台主界面拼装：左侧工具栏、文件/提交面板、编辑器、右侧工具、底部命令面板与各对话框。
 * 仅消费 `useWorkbenchPageContext` 的 model，DOM/CSS 与原 WorkbenchPage 逐字一致。
 */
import { type ReactElement } from 'react'
import {
  FlagPennantIcon,
  FolderIcon,
  GitBranchIcon,
  GitCommitIcon,
  GitDiffIcon,
  PlayIcon,
  TerminalWindowIcon,
  WarningCircleIcon,
} from '@phosphor-icons/react'

import { Button } from '@velaros/ui/primitives/buttons/Button'
import { IconButton } from '@velaros/ui/primitives/buttons/IconButton'
import { Paragraph } from '@velaros/ui/primitives/display/Paragraph'
import { Title } from '@velaros/ui/primitives/display/Title'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@velaros/ui/primitives/overlays/Dialog'

import { StyleUtils } from '@utils/style/style.utils'
import { WorkbenchChatPanel } from '@/features/workbench/components/chat/WorkbenchChatPanel'
import { RightToolStrip } from '@/features/workbench/components/chrome/RightToolStrip'
import { StatusBar } from '@/features/workbench/components/chrome/StatusBar'
import { CodeGraphDialog } from '@/features/workbench/components/codeGraph/CodeGraphDialog'
import { CodeInsightPanel } from '@/features/workbench/components/editor/CodeInsightPanel'
import { WorkbenchAutomationShield } from '@/features/workbench/components/editor/WorkbenchAutomationShield'
import { WorkbenchEmbeddedKernel } from '@/features/workbench/components/embedded/WorkbenchEmbeddedKernel'
import {
  buildStandaloneWorkbenchEditorChrome,
  buildStandaloneWorkbenchEmbeddedKernelModel,
} from '@/features/workbench/components/embedded/workbenchEmbeddedKernelAdapter'
import { ChangesPanel } from '@/features/workbench/components/git/ChangesPanel'
import { ProjectAiIndexDetailsDialog } from '@/features/workbench/components/project/ProjectAiIndexDetailsDialog'
import { QuickOpen } from '@/features/workbench/components/project/QuickOpen'
import { WorkbenchSettingsDialog } from '@/features/workbench/components/settings/WorkbenchSettingsDialog'
import {
  type BottomTool,
  CommandPanel,
} from '@/features/workbench/components/terminal/CommandPanel'
import { useWorkbenchPageContext } from '@/features/workbench/WorkbenchPageModelContext'

import styles from '@/styles/features/workbench/WorkbenchPage.module.css'

const cx = StyleUtils.bindCx(styles)

export function StandaloneWorkbenchPagePresentation(): ReactElement {
  const model = useWorkbenchPageContext()
  const {
    workbench,
    surface,
    layout,
    projectGitSettings,
    workbenchPreferences,
    workbenchKeymap,
    gitState,
    editorNavigation,
    pendingBrowserElementSelections,
    automation,
    chrome,
    dialogs,
    actions,
  } = model
  const {
    translate,
    locale,
    t,
    globalGitConfig,
    shellStyle,
    projectAiIndexSkipped,
    codeGraphAvailable,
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
    refreshGitPanel,
    handleRepositoryChanged,
    handleWorkbenchChatFileChangeArchiveOpen,
    handleWorkbenchChatFileChangesReview,
    handleWorkbenchChatWorkspacePathOpen,
    toggleBottomTool,
    skipProjectAiIndex,
    startProjectAiIndex,
    createProjectAiRulesFile,
  } = actions

  if (!workbench.activeProject)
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
  const editorChrome = buildStandaloneWorkbenchEditorChrome(model)
  const embeddedKernelModel = buildStandaloneWorkbenchEmbeddedKernelModel(model, editorChrome)

  return (
    <main className={styles.root}>
      <div
        className={styles.workbenchShell}
        data-standalone="true"
        data-mac-title-inset={macTitleInset}
        data-right-tool-open={surface.isRightToolOpen}
        data-command-panel-open={!surface.isCommandPanelCollapsed}
        data-workbench-theme={workbenchPreferences.preferences.theme}
        data-velar-theme-scope={workbenchPreferences.preferences.theme}
        data-workbench-density={workbenchPreferences.preferences.density}
        data-workbench-accent={workbenchPreferences.preferences.accent}
        data-workbench-viewport={layout.viewportProfile}
        data-ai-automation-active={!!automation.state}
        style={shellStyle}
      >
        <section className={styles.ideBody} data-right-tool-open={surface.isRightToolOpen}>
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
                  data-active={surface.activeLeftTool === 'project'}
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
                  data-active={surface.activeLeftTool === 'commit'}
                  onClick={() => surface.setActiveLeftTool('commit')}
                >
                  <GitCommitIcon size={18} />
                </IconButton>
                <IconButton
                  variant="ghost"
                  size="icon-sm"
                  className={styles.leftToolButton}
                  title={t('workbench.aiChangesToolWindow')}
                  label={t('workbench.aiChangesToolWindow')}
                  data-active={surface.activeLeftTool === 'ai-changes'}
                  onClick={() => surface.setActiveLeftTool('ai-changes')}
                >
                  <GitDiffIcon size={18} weight="duotone" />
                </IconButton>
                <IconButton
                  variant="ghost"
                  size="icon-sm"
                  className={styles.leftToolButton}
                  title={t('workbench.issuesToolWindow')}
                  label={t('workbench.issuesToolWindow')}
                  data-active={surface.activeLeftTool === 'issues'}
                  onClick={() => surface.setActiveLeftTool('issues')}
                >
                  <FlagPennantIcon size={18} weight="duotone" />
                </IconButton>
              </div>
              <div className={styles.leftToolRailBottom} data-tour-id="workbench-bottom-tools">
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
                    }
                    onClick={() => toggleBottomTool(item.id)}
                  >
                    {item.icon}
                  </IconButton>
                ))}
              </div>
            </div>
          </aside>
          <WorkbenchEmbeddedKernel
            model={embeddedKernelModel}
            leftMode={
              surface.activeLeftTool === 'project'
                ? 'files'
                : surface.activeLeftTool === 'commit'
                  ? 'changes'
                  : surface.activeLeftTool === 'issues'
                    ? 'issues'
                    : 'ai-changes'
            }
            embeddedChrome={{
              filePanelWidth: layout.filePaneWidth,
              isFilePanelOpen: true,
              isFilePanelInline: true,
              onFilePanelResizePointerDown: (event) => layout.beginResizePane('file', event),
            }}
          />

          <div
            className={cx('verticalResizeHandle', 'rightResizeHandle')}
            role="separator"
            aria-orientation="vertical"
            aria-label={t('workbench.resizeRightPane')}
            onPointerDown={(event) => layout.beginResizePane('right', event)}
            onDoubleClick={() => layout.resetPaneSize('right')}
          />
          <div className={styles.rightToolPanel} data-open={surface.isRightToolOpen}>
            {surface.activeRightTool === 'chat' && surface.isRightToolOpen && (
              <div className={styles.rightToolContent} data-tool-window="chat">
                <WorkbenchChatPanel
                  projectRoot={workbench.activeProject.rootPath}
                  currentFilePath={
                    editorNavigation.diffItem?.path ??
                    editorNavigation.lightTab?.path ??
                    workbench.selectedFilePath
                  }
                  pendingBrowserElementSelections={pendingBrowserElementSelections}
                  onBrowserElementSelectionsConsumed={
                    actions.consumeWorkbenchBrowserElementSelections
                  }
                  onOpenFileChange={(entry) => handleWorkbenchChatFileChangeArchiveOpen(entry)}
                  onReviewFileChanges={(entries) =>
                    void handleWorkbenchChatFileChangesReview(entries)
                  }
                  onOpenWorkspacePath={(path) => void handleWorkbenchChatWorkspacePathOpen(path)}
                />
              </div>
            )}
          </div>
          <aside
            className={styles.rightToolRail}
            data-tour-id="workbench-ai-controls"
            aria-label={t('workbench.rightToolWindows')}
          >
            <RightToolStrip
              activeTool={surface.activeRightTool}
              topActions={editorChrome}
              onToggleTool={surface.toggleRightTool}
            />
          </aside>
        </section>
        {!surface.isCommandPanelCollapsed && (
          <section className={styles.bottomToolWindowSlot} data-tour-id="workbench-command-panel">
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
                runSessions: workbench.runSessions,
                activeRunSessionId: workbench.activeRunSessionId,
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
                  workbenchTheme={workbenchPreferences.preferences.theme}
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
              onCloseTerminalSession={workbench.closeTerminalSession}
              onActiveRunSessionChange={workbench.setActiveRunSessionId}
              onCloseRunSession={workbench.closeRunSession}
              onRestartRunSession={(sessionId) => void workbench.restartRunSession(sessionId)}
              onStopRunSession={(sessionId) => void workbench.stopRunSession(sessionId)}
              onRunInputChange={workbench.setRunSessionInput}
              onSubmitRunInput={(sessionId) => void workbench.writeRunSessionInput(sessionId)}
              onInterruptRunSession={(sessionId) =>
                void workbench.sendRunSessionInterrupt(sessionId)
              }
              onOpenConsoleLink={editorNavigation.debug.openTab}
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
          isIndexingProject={workbench.isIndexingProject}
          projectAiIndexStatus={workbench.projectAiIndexStatus}
          projectAiIndexSkipped={projectAiIndexSkipped}
          codeGraphAvailable={codeGraphAvailable}
          onOpenProjectAiIndexDetails={() => setAiIndexDetailsOpen(true)}
        />
        {!!automation.state && (
          <WorkbenchAutomationShield state={automation.state} onExit={automation.exit} />
        )}
        {codeGraphAvailable && (
          <>
            <ProjectAiIndexDetailsDialog
              open={aiIndexDetailsOpen}
              projectName={workbench.activeProject.name}
              projectRoot={workbench.activeProject.rootPath}
              status={workbench.projectAiIndexStatus}
              skipped={projectAiIndexSkipped}
              isStarting={workbench.isStartingProjectAiIndex}
              onOpenChange={setAiIndexDetailsOpen}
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
              <DialogContent
                className={styles.aiIndexPromptDialog}
                data-tour-id="workbench-codegraph-choice"
              >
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
                </div>
                <DialogFooter>
                  <Button variant="ghost" onClick={skipProjectAiIndex}>
                    {t('workbench.aiIndexPromptSkip')}
                  </Button>
                  <Button onClick={startProjectAiIndex}>{t('workbench.aiIndexPromptStart')}</Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
          </>
        )}
        <WorkbenchSettingsDialog
          open={settingsOpen}
          preferences={workbenchPreferences.preferences}
          globalGitSshKeyPath={globalGitConfig.privateKeyPath || globalGitConfig.sshKeyPath}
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
