import { type ReactElement, useEffect, useMemo, useState } from 'react'
import {
  ArrowsClockwiseIcon,
  CheckCircleIcon,
  FileIcon,
  PlayIcon,
  SparkleIcon,
  SpinnerGapIcon,
  TerminalWindowIcon,
  WarningCircleIcon,
} from '@phosphor-icons/react'
import { useNavigate } from 'react-router-dom'

import { Button, Text, Title } from '@velaros/ui-foundation'
import { CopyButton } from '@velaros/ui-velar'

import { useEventListener, useLatest, useMemoizedFn } from '@hooks/generic'
import { getPagePath } from '@utils/app/layout.utils'
import { LanguagePluginRecommendations } from '@/features/workbench/components/actions/LanguagePluginRecommendations'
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
import { writeWorkbenchChatDraftHandoff } from '@/features/workbench/models/actions/workbenchChatDraftHandoff'
import { buildWorkbenchProblemLocations } from '@/features/workbench/models/editor/workbenchCodeInsightModel'
import {
  buildWorkbenchEditorOutline,
  buildWorkbenchEditorProblems,
} from '@/features/workbench/models/editor/workbenchEditorModel'
import {
  markWorkbenchLanguagePluginDownloaded,
  readDownloadedWorkbenchLanguagePluginIds,
} from '@/features/workbench/models/editor/workbenchLanguagePluginInstallState'
import {
  recommendWorkbenchLanguagePlugins,
  type WorkbenchLanguagePluginDescriptor,
} from '@/features/workbench/models/editor/workbenchLanguagePluginModel'
import { fileLanguage } from '@/features/workbench/models/shared/workbenchUtils'
import type {
  WorkbenchCommandBundle,
  WorkbenchEditorDocumentBundle,
  WorkbenchProjectBundle,
  WorkbenchSelectionBundle,
} from '@/features/workbench/types/workbenchSurfaceBundles'
import { useI18n } from '@/i18n'
import { rendererIpc } from '@/ipc'

import styles from '@/styles/features/workbench/WorkbenchPage.module.css'

const log = Log.tag('workbench-action-panel')

interface ActionPanelProps {
  workbenchProject: WorkbenchProjectBundle
  workbenchSelection: WorkbenchSelectionBundle
  workbenchEditor: WorkbenchEditorDocumentBundle
  workbenchCommand: WorkbenchCommandBundle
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

export function ActionPanel({
  workbenchProject,
  workbenchSelection,
  workbenchEditor,
  workbenchCommand,
  onRunCommand,
}: ActionPanelProps): ReactElement {
  const { project, projectContextIndex } = workbenchProject
  const { selectedEntry, selectedFilePath, selectedFile } = workbenchSelection
  const { editorContent, openTabs, hasUnsavedChanges } = workbenchEditor
  const {
    commandInput,
    commandResult,
    commandSuggestions,
    runConfigurations,
    isValidationStale,
    isRunningCommand,
  } = workbenchCommand
  const { locale, t } = useI18n()
  const navigate = useNavigate()
  const [selectedActionId, setSelectedActionId] =
    useState<WorkbenchActionPromptId>('implementation-pass')
  const [isSendingAction, setIsSendingAction] = useState(false)
  const [downloadingLanguagePluginId, setDownloadingLanguagePluginId] = useState<Nullable<string>>(
    null
  )
  const [downloadedLanguagePluginIds, setDownloadedLanguagePluginIds] = useState<Set<string>>(() =>
    readDownloadedWorkbenchLanguagePluginIds()
  )
  const activeWorkbenchProjectRef = useLatest(project.id)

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
  const suggestedCommand = (<T,>(value: T) => (isPresent(value) ? value : null))(runConfigurations[0]?.command ?? commandSuggestions[0]?.command)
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

  const handleWorkbenchActionRunsStorage = useMemoizedFn((event: StorageEvent): void => {
    if (event.key === WORKBENCH_ACTION_RUNS_STORAGE_KEY) {
      setActionRuns(readWorkbenchActionRuns(activeWorkbenchProjectRef.current))
    }
  })

  useEventListener('storage', handleWorkbenchActionRunsStorage)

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
      !run.changedFiles.isEmpty
        ? `${t('workbench.actionRunChangedFiles', { count: run.changedFiles.length })}: ${run.changedFiles.join(', ')}`
        : null,
      run.verificationEvidence?.command
        ? `${t('workbench.actionRunVerificationCommand')}: ${run.verificationEvidence.command}`
        : null,
      (isPresent(run.verificationEvidence?.summary) ? run.verificationEvidence?.summary : null),
    ].filter((line): line is string => !!line)

    return lines.join('\n')
  }

  function actionRunMeta(run: WorkbenchActionRunRecord): string {
    const parts: string[] = []

    if (!run.changedFiles.isEmpty) {
      parts.push(t('workbench.actionRunChangedFiles', { count: run.changedFiles.length }))
    }

    if (run.verificationEvidence) {
      if (Object.is(run.verificationEvidence.success, true)) {
        parts.push(t('workbench.actionRunVerificationPassed'))
      } else if (Object.is(run.verificationEvidence.success, false)) {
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

    const owningProjectId = project.id

    setIsSendingAction(true)

    try {
      const run = createWorkbenchActionRun({
        projectId: owningProjectId,
        actionId: selectedAction.id,
        targetPath: (<T,>(value: T) => (isPresent(value) ? value : null))(selectedFilePath ?? selectedEntry?.path),
        command: (isPresent(selectedAction.command) ? selectedAction.command : null),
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

      setActionRuns(readWorkbenchActionRuns(owningProjectId))
      await rendererIpc.app.openChatWindow()
    } catch (error) {
      log.debug('打开聊天窗口承接 workbench action 失败，退回页面导航', {
        projectId: owningProjectId,
        actionId: selectedAction.id,
        error: String(error),
      })
      if (activeWorkbenchProjectRef.current !== owningProjectId) {
        return
      }

      void navigate(getPagePath('chat'))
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
          <Title level={5} className={styles.toolWindowTitle}>
            {t('workbench.actionPanelTitle')}
          </Title>
        </div>
        <Button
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
            <Button
              key={action.id}
              variant="ghost"
              size="sm"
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
              <Text truncate>{actionLabel(action.id)}</Text>
            </Button>
          ))}
        </div>

        <div className={styles.actionSelectionSummary}>
          <Text truncate className={styles.actionSelectionTitle}>
            {selectedAction ? actionLabel(selectedAction.id) : t('workbench.noActionPrompt')}
          </Text>
          <Text truncate tone="caption" className={styles.actionSelectionMeta}>
            {selectedAction?.command ?? selectedFilePath ?? selectedEntry?.path ?? project.name}
          </Text>
          <div className={styles.actionSelectionActions}>
            {selectedAction?.command ? (
              <Button
                variant="outline"
                size="sm"
                className={styles.actionCommandButton}
                title={selectedAction.command}
                disabled={isRunningCommand}
                onClick={() => onRunCommand(selectedAction.command ?? '')}
              >
                <PlayIcon size={11} weight="regular" />
                <Text truncate>{t('workbench.runActionCommand')}</Text>
              </Button>
            ) : null}
            <CopyButton
              value={actionPrompt}
              label={t('workbench.copyActionPrompt')}
              copiedLabel={t('workbench.actionPromptCopied')}
              className={styles.actionCopyButton}
            />
          </div>
        </div>
        <LanguagePluginRecommendations
          recommendations={languagePluginRecommendations}
          downloadedPluginIds={downloadedLanguagePluginIds}
          downloadingPluginId={downloadingLanguagePluginId}
          onDownloadPlugin={(plugin) => void downloadLanguagePlugin(plugin)}
        />
        <div className={styles.actionRunList}>
          <Text tone="caption" className={styles.actionRunLabel}>
            {t('workbench.recentActions')}
          </Text>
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
                    <Text className={styles.actionRunStatus}>{actionStatusLabel(run.status)}</Text>
                    <Text truncate tone="caption" className={styles.actionRunText}>
                      {run.resultSummary ?? run.targetPath ?? run.promptPreview}
                    </Text>
                  </span>
                  {meta ? (
                    <Text truncate tone="caption" className={styles.actionRunMeta}>
                      {meta}
                    </Text>
                  ) : null}
                </div>
              )
            })
          ) : (
            <Text tone="caption" className={styles.actionRunEmpty}>
              {t('workbench.noRecentActions')}
            </Text>
          )}
        </div>
      </div>
    </section>
  )
}
