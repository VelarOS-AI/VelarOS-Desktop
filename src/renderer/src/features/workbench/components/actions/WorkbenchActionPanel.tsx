import { useEffect, useMemo, useState, type ReactElement } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  ArrowsClockwiseIcon,
  CheckCircleIcon,
  FileIcon,
  PlayIcon,
  SpinnerGapIcon,
  SparkleIcon,
  TerminalWindowIcon,
  WarningCircleIcon,
} from '@phosphor-icons/react'
import type {
  WorkbenchDirectoryEntry,
  WorkbenchReadFileResult,
  WorkbenchRunCommandResult,
} from '@shared/types'
import { Button, CopyButton } from '@/components/ui'
import { getPagePath } from '@/utils/app/layout.utils'
import { useI18n } from '@/i18n'
import styles from '@/styles/features/workbench/WorkbenchPage.module.css'
import type { WorkbenchCommandSuggestion } from '@/features/workbench/models/commands/workbenchCommandSuggestions'
import {
  buildWorkbenchActionPrompts,
  type WorkbenchActionPrompt,
  type WorkbenchActionPromptId,
} from '@/features/workbench/models/actions/workbenchActionPrompts'
import {
  createWorkbenchActionRun,
  readWorkbenchActionRuns,
  WORKBENCH_ACTION_RUNS_STORAGE_KEY,
  type WorkbenchActionRunRecord,
  type WorkbenchActionRunStatus,
} from '@/features/workbench/models/actions/workbenchActionRuns'
import { buildWorkbenchEditorOutline, buildWorkbenchEditorProblems } from '@/features/workbench/models/editor/workbenchEditorModel'
import { buildWorkbenchProblemLocations } from '@/features/workbench/models/editor/workbenchCodeInsightModel'
import {
  recommendWorkbenchLanguagePlugins,
  type WorkbenchLanguagePluginDescriptor,
} from '@/features/workbench/models/editor/workbenchLanguagePluginModel'
import { writeWorkbenchChatDraftHandoff } from '@/features/workbench/models/actions/workbenchChatDraftHandoff'
import { WorkbenchLanguagePluginRecommendations } from '@/features/workbench/components/actions/WorkbenchLanguagePluginRecommendations'
import {
  markWorkbenchLanguagePluginDownloaded,
  readDownloadedWorkbenchLanguagePluginIds,
} from '@/features/workbench/models/editor/workbenchLanguagePluginInstallState'
import type { WorkbenchProjectContextIndex } from '@/features/workbench/models/project/workbenchProjectContextIndex'
import type { WorkbenchProject } from '@/features/workbench/models/project/workbenchProjects'
import type { WorkbenchRunConfiguration } from '@/features/workbench/models/commands/workbenchRunConfigurations'
import type { WorkbenchOpenEditorTab } from '@/features/workbench/types/workbenchTypes'
import { fileLanguage } from '@/features/workbench/models/shared/workbenchUtils'

interface WorkbenchActionPanelProps {
  project: WorkbenchProject
  selectedEntry: WorkbenchDirectoryEntry | null
  selectedFilePath: string | null
  selectedFile: WorkbenchReadFileResult | null
  editorContent: string
  openTabs: WorkbenchOpenEditorTab[]
  hasUnsavedChanges: boolean
  projectContextIndex: WorkbenchProjectContextIndex
  commandInput: string
  commandResult: WorkbenchRunCommandResult | null
  commandSuggestions: WorkbenchCommandSuggestion[]
  runConfigurations: WorkbenchRunConfiguration[]
  isValidationStale: boolean
  isRunningCommand: boolean
  onRunCommand: (command: string) => void
}

function actionIcon(id: WorkbenchActionPromptId): ReactElement {
  if (id === 'fix-problems') {
    return <WarningCircleIcon size={13} />
  }

  if (id === 'selected-file') {
    return <FileIcon size={13} />
  }

  if (id === 'verification') {
    return <CheckCircleIcon size={13} />
  }

  if (id === 'project-review') {
    return <TerminalWindowIcon size={13} />
  }

  if (id === 'self-iteration-loop') {
    return <ArrowsClockwiseIcon size={13} />
  }

  return <SparkleIcon size={13} />
}

export function WorkbenchActionPanel({
  project,
  selectedEntry,
  selectedFilePath,
  selectedFile,
  editorContent,
  openTabs,
  hasUnsavedChanges,
  projectContextIndex,
  commandInput,
  commandResult,
  commandSuggestions,
  runConfigurations,
  isValidationStale,
  isRunningCommand,
  onRunCommand,
}: WorkbenchActionPanelProps): ReactElement {
  const { locale, t } = useI18n()
  const navigate = useNavigate()
  const [selectedActionId, setSelectedActionId] =
    useState<WorkbenchActionPromptId>('implementation-pass')
  const [isSendingAction, setIsSendingAction] = useState(false)
  const [downloadingLanguagePluginId, setDownloadingLanguagePluginId] = useState<string | null>(
    null
  )
  const [downloadedLanguagePluginIds, setDownloadedLanguagePluginIds] = useState<Set<string>>(() =>
    readDownloadedWorkbenchLanguagePluginIds()
  )
  const [actionRuns, setActionRuns] = useState<WorkbenchActionRunRecord[]>(() =>
    readWorkbenchActionRuns(project.id)
  )
  const selectedFileOutline = useMemo(
    () => (selectedFile ? buildWorkbenchEditorOutline(editorContent, selectedFile.path) : []),
    [editorContent, selectedFile]
  )
  const selectedFileProblems = useMemo(
    () => (selectedFile ? buildWorkbenchEditorProblems(editorContent) : []),
    [editorContent, selectedFile]
  )
  const problemLocations = useMemo(
    () =>
      buildWorkbenchProblemLocations({
        commandResult,
        openTabs,
        selectedFilePath,
      }),
    [commandResult, openTabs, selectedFilePath]
  )
  const openFileSummaries = useMemo(
    () =>
      openTabs.map((tab) => ({
        path: tab.path,
        language: fileLanguage(tab.path),
        isDirty: tab.content !== tab.file.content,
      })),
    [openTabs]
  )
  const suggestedCommand = runConfigurations[0]?.command ?? commandSuggestions[0]?.command ?? null
  const languagePluginRecommendations = useMemo(
    () =>
      recommendWorkbenchLanguagePlugins({
        files: projectContextIndex.files,
        selectedPath: selectedFilePath,
      }),
    [projectContextIndex.files, selectedFilePath]
  )
  const actions = useMemo(
    () =>
      buildWorkbenchActionPrompts({
        locale,
        projectName: project.name,
        projectRoot: project.rootPath,
        selectedEntry,
        selectedFilePath,
        selectedFileContent: editorContent,
        selectedFileLanguage: selectedFile ? fileLanguage(selectedFile.path) : '',
        openFiles: openFileSummaries,
        selectedFileOutline,
        selectedFileProblems,
        problemLocations,
        hasUnsavedChanges,
        projectContextIndex,
        commandInput,
        commandResult,
        suggestedCommand,
        runConfigurations,
        isValidationStale,
      }),
    [
      commandInput,
      commandResult,
      editorContent,
      hasUnsavedChanges,
      isValidationStale,
      locale,
      openFileSummaries,
      problemLocations,
      project.name,
      project.rootPath,
      projectContextIndex,
      runConfigurations,
      selectedEntry,
      selectedFile,
      selectedFilePath,
      selectedFileOutline,
      selectedFileProblems,
      suggestedCommand,
    ]
  )
  const selectedAction =
    actions.find((action) => action.id === selectedActionId && !action.disabled) ??
    actions.find((action) => !action.disabled) ??
    actions[0]
  const actionPrompt = selectedAction?.prompt ?? ''

  useEffect(() => {
    if (!selectedAction || selectedAction.disabled) {
      const nextAction = actions.find((action) => !action.disabled)
      if (nextAction) {
        setSelectedActionId(nextAction.id)
      }
    }
  }, [actions, selectedAction])

  useEffect(() => {
    setActionRuns(readWorkbenchActionRuns(project.id))
  }, [project.id])

  useEffect(() => {
    const refreshActionRuns = (): void => setActionRuns(readWorkbenchActionRuns(project.id))
    const handleStorage = (event: StorageEvent): void => {
      if (event.key === WORKBENCH_ACTION_RUNS_STORAGE_KEY) {
        refreshActionRuns()
      }
    }

    window.addEventListener('storage', handleStorage)
    return () => window.removeEventListener('storage', handleStorage)
  }, [project.id])

  function actionLabel(id: WorkbenchActionPromptId): string {
    if (id === 'fix-problems') {
      return t('workbench.actionFixProblems')
    }

    if (id === 'project-review') {
      return t('workbench.actionProjectReview')
    }

    if (id === 'selected-file') {
      return t('workbench.actionSelectedFile')
    }

    if (id === 'verification') {
      return t('workbench.actionVerification')
    }

    if (id === 'self-iteration-loop') {
      return t('workbench.actionSelfIteration')
    }

    return t('workbench.actionImplementationPass')
  }

  function actionTitle(action: WorkbenchActionPrompt): string {
    if (action.disabled && action.id === 'fix-problems') {
      return t('workbench.actionNeedsProblems')
    }

    if (action.disabled && action.id === 'selected-file') {
      return t('workbench.actionNeedsFile')
    }

    return actionLabel(action.id)
  }

  function actionStatusLabel(status: WorkbenchActionRunStatus): string {
    if (status === 'completed') {
      return t('workbench.actionStatusCompleted')
    }

    if (status === 'failed') {
      return t('workbench.actionStatusFailed')
    }

    if (status === 'dispatched') {
      return t('workbench.actionStatusDispatched')
    }

    return t('workbench.actionStatusDrafted')
  }

  function actionRunTitle(run: WorkbenchActionRunRecord): string {
    const lines = [
      run.resultDetails ?? run.resultSummary ?? run.promptPreview,
      run.changedFiles.length
        ? `${t('workbench.actionRunChangedFiles', { count: run.changedFiles.length })}: ${run.changedFiles.join(', ')}`
        : null,
      run.verificationEvidence?.command
        ? `${t('workbench.actionRunVerificationCommand')}: ${run.verificationEvidence.command}`
        : null,
      run.verificationEvidence?.summary ?? null,
    ].filter((line): line is string => !!line)

    return lines.join('\n')
  }

  function actionRunMeta(run: WorkbenchActionRunRecord): string {
    const parts: string[] = []

    if (run.changedFiles.length) {
      parts.push(t('workbench.actionRunChangedFiles', { count: run.changedFiles.length }))
    }

    if (run.verificationEvidence) {
      if (run.verificationEvidence.success === true) {
        parts.push(t('workbench.actionRunVerificationPassed'))
      } else if (run.verificationEvidence.success === false) {
        parts.push(t('workbench.actionRunVerificationFailed'))
      } else {
        parts.push(t('workbench.actionRunVerificationUnknown'))
      }
    }

    return parts.join(' · ')
  }

  async function sendActionPromptToChat(): Promise<void> {
    if (!selectedAction || !actionPrompt.trim() || isSendingAction) {
      return
    }

    setIsSendingAction(true)

    try {
      const run = createWorkbenchActionRun({
        projectId: project.id,
        actionId: selectedAction.id,
        targetPath: selectedFilePath ?? selectedEntry?.path ?? null,
        command: selectedAction.command ?? null,
        prompt: actionPrompt,
      })
      const handoff = writeWorkbenchChatDraftHandoff(
        actionPrompt,
        run.id,
        selectedAction.id === 'self-iteration-loop' ? 'self-iteration-workbench' : null
      )
      if (!handoff) {
        return
      }

      setActionRuns(readWorkbenchActionRuns(project.id))
      await window.api.openChatWindow()
    } catch {
      navigate(getPagePath('chat'))
    } finally {
      setIsSendingAction(false)
    }
  }

  async function downloadLanguagePlugin(plugin: WorkbenchLanguagePluginDescriptor): Promise<void> {
    if (downloadingLanguagePluginId || downloadedLanguagePluginIds.has(plugin.id)) {
      return
    }

    setDownloadingLanguagePluginId(plugin.id)
    try {
      await Promise.resolve()
      setDownloadedLanguagePluginIds(markWorkbenchLanguagePluginDownloaded(plugin.id))
    } finally {
      setDownloadingLanguagePluginId(null)
    }
  }

  return (
    <section className={`${styles.actionPanel} ${styles.toolWindowPanel}`}>
      <div className={styles.toolWindowHeader}>
        <div className={styles.toolWindowTitleGroup}>
          <SparkleIcon size={15} />
          <p className={styles.toolWindowTitle}>{t('workbench.actionPanelTitle')}</p>
        </div>
        <Button
          type="button"
          size="sm"
          disabled={!actionPrompt || isSendingAction}
          onClick={() => void sendActionPromptToChat()}
        >
          {isSendingAction ? (
            <SpinnerGapIcon size={14} className={styles.spinIcon} />
          ) : (
            <SparkleIcon size={14} />
          )}
          {isSendingAction
            ? t('workbench.sendActionToChatPending')
            : t('workbench.sendActionToChat')}
        </Button>
      </div>

      <div className={styles.actionBody}>
        <div
          className={styles.actionTabs}
          role="tablist"
          aria-label={t('workbench.actionPanelTitle')}
        >
          {actions.map((action) => (
            <button
              key={action.id}
              type="button"
              role="tab"
              aria-selected={selectedAction?.id === action.id}
              className={`${styles.actionTab} ${
                selectedAction?.id === action.id ? styles.actionTabActive : ''
              }`}
              disabled={action.disabled}
              title={actionTitle(action)}
              onClick={() => setSelectedActionId(action.id)}
            >
              {actionIcon(action.id)}
              <span>{actionLabel(action.id)}</span>
            </button>
          ))}
        </div>

        <div className={styles.actionSelectionSummary}>
          <span className={styles.actionSelectionTitle}>
            {selectedAction ? actionLabel(selectedAction.id) : t('workbench.noActionPrompt')}
          </span>
          <span className={styles.actionSelectionMeta}>
            {selectedAction?.command ?? selectedFilePath ?? selectedEntry?.path ?? project.name}
          </span>
          <div className={styles.actionSelectionActions}>
            {selectedAction?.command ? (
              <button
                type="button"
                className={styles.actionCommandButton}
                title={selectedAction.command}
                disabled={isRunningCommand}
                onClick={() => onRunCommand(selectedAction.command ?? '')}
              >
                <PlayIcon size={11} weight="fill" />
                <span>{t('workbench.runActionCommand')}</span>
              </button>
            ) : null}
            <CopyButton
              value={actionPrompt}
              label={t('workbench.copyActionPrompt')}
              copiedLabel={t('workbench.actionPromptCopied')}
              className={styles.actionCopyButton}
            />
          </div>
        </div>
        <WorkbenchLanguagePluginRecommendations
          recommendations={languagePluginRecommendations}
          downloadedPluginIds={downloadedLanguagePluginIds}
          downloadingPluginId={downloadingLanguagePluginId}
          onDownloadPlugin={(plugin) => void downloadLanguagePlugin(plugin)}
        />
        <div className={styles.actionRunList}>
          <span className={styles.actionRunLabel}>{t('workbench.recentActions')}</span>
          {actionRuns.length ? (
            actionRuns.slice(0, 3).map((run) => {
              const meta = actionRunMeta(run)

              return (
                <div
                  key={run.id}
                  className={styles.actionRunItem}
                  data-status={run.status}
                  title={actionRunTitle(run)}
                >
                  <span className={styles.actionRunMain}>
                    <span className={styles.actionRunStatus}>{actionStatusLabel(run.status)}</span>
                    <span className={styles.actionRunText}>
                      {run.resultSummary ?? run.targetPath ?? run.promptPreview}
                    </span>
                  </span>
                  {meta ? <span className={styles.actionRunMeta}>{meta}</span> : null}
                </div>
              )
            })
          ) : (
            <span className={styles.actionRunEmpty}>{t('workbench.noRecentActions')}</span>
          )}
        </div>
      </div>
    </section>
  )
}
