import { type ReactElement, useEffect, useMemo, useState } from 'react'
import {
  CheckCircleIcon,
  FileIcon,
  PlayIcon,
  SparkleIcon,
  SpinnerGapIcon,
  TerminalWindowIcon,
  WarningCircleIcon,
} from '@phosphor-icons/react'
import { useNavigate } from 'react-router-dom'

import { isEmpty, isFalse,isPresent, isTrue, Log, toNullable } from '@velaros/core'
import { Button } from '@velaros/ui/primitives/buttons/Button'
import { Text } from '@velaros/ui/primitives/display/Text'
import { Title } from '@velaros/ui/primitives/display/Title'
import { CopyButton } from '@velaros/ui/product/buttons/CopyButton'
import { workbenchHost } from '@velaros/workbench/host'
import { useWorkbenchI18n } from '@velaros/workbench/i18n'
import {
  buildWorkbenchActionPrompts,
  type WorkbenchActionPrompt,
  type WorkbenchActionPromptId,
} from '@velaros/workbench/models/actions/workbenchActionPrompts'
import {
  createWorkbenchActionRun,
  readWorkbenchActionRuns,
  WORKBENCH_ACTION_RUNS_STORAGE_KEY,
  type WorkbenchActionRunRecord,
  type WorkbenchActionRunStatus,
} from '@velaros/workbench/models/actions/workbenchActionRuns'
import { writeWorkbenchChatDraftHandoff } from '@velaros/workbench/models/actions/workbenchChatDraftHandoff'
import { buildWorkbenchProblemLocations } from '@velaros/workbench/models/editor/workbenchCodeInsightModel'
import {
  buildWorkbenchEditorOutline,
  buildWorkbenchEditorProblems,
} from '@velaros/workbench/models/editor/workbenchEditorModel'
import {
  getWorkbenchLanguagePluginInstallState,
  markWorkbenchLanguagePluginDownloaded,
  readDownloadedWorkbenchLanguagePluginIds,
  WORKBENCH_LANGUAGE_PLUGIN_INSTALL_STATE_CHANGED_EVENT,
} from '@velaros/workbench/models/editor/workbenchLanguagePluginInstallState'
import {
  recommendWorkbenchLanguagePlugins,
  type WorkbenchLanguagePluginDescriptor,
} from '@velaros/workbench/models/editor/workbenchLanguagePluginModel'
import { fileLanguage } from '@velaros/workbench/models/shared/workbenchUtils'

import { useEventListener, useLatest, useMemoizedFn } from '@hooks/generic'
import { getPagePath } from '@utils/app/layout.utils'
import { LanguagePluginRecommendations } from '@/features/workbench/components/actions/LanguagePluginRecommendations'
import type {
  WorkbenchCommandBundle,
  WorkbenchEditorDocumentBundle,
  WorkbenchProjectBundle,
  WorkbenchSelectionBundle,
} from '@/features/workbench/types/workbenchSurfaceBundles'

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
  switch (id) {
    case 'fix-problems': {
      return <WarningCircleIcon size={13} />
    }
    case 'selected-file': {
      return <FileIcon size={13} />
    }
    case 'verification': {
      return <CheckCircleIcon size={13} />
    }
    case 'project-review': {
      return <TerminalWindowIcon size={13} />
    }
    default: {
      return <SparkleIcon size={13} />
    }
  }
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
  const { locale, t } = useWorkbenchI18n()
  const navigate = useNavigate()
  const [selectedActionId, setSelectedActionId] =
    useState<WorkbenchActionPromptId>('implementation-pass')
  const [isSendingAction, setIsSendingAction] = useState(false)
  const [downloadingLanguagePluginId, setDownloadingLanguagePluginId] =
    useState<Nullable<string>>(null)
  const [downloadedLanguagePluginIds, setDownloadedLanguagePluginIds] = useState<Set<string>>(() =>
    readDownloadedWorkbenchLanguagePluginIds()
  )
  const activeWorkbenchProjectRef = useLatest(project.id)

  useEffect(() => {
    const refresh = (): void => {
      const installed = readDownloadedWorkbenchLanguagePluginIds()
      setDownloadedLanguagePluginIds(installed)
      // 下载走异步 IPC：装好或失败后复位 spinner；仍在下载/校验中则保持。
      setDownloadingLanguagePluginId((current) => {
        if (!current || installed.has(current)) return null
        const state = getWorkbenchLanguagePluginInstallState(current)
        return isPresent(state) && state.phase !== 'failed' ? current : null
      })
    }
    window.addEventListener(WORKBENCH_LANGUAGE_PLUGIN_INSTALL_STATE_CHANGED_EVENT, refresh)
    return () => {
      window.removeEventListener(WORKBENCH_LANGUAGE_PLUGIN_INSTALL_STATE_CHANGED_EVENT, refresh)
    }
  }, [])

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
  const suggestedCommand = toNullable(
    runConfigurations[0]?.command ?? commandSuggestions[0]?.command
  )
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
    switch (id) {
      case 'fix-problems': {
        return t('workbench.actionFixProblems')
      }
      case 'project-review': {
        return t('workbench.actionProjectReview')
      }
      case 'selected-file': {
        return t('workbench.actionSelectedFile')
      }
      case 'verification': {
        return t('workbench.actionVerification')
      }
      default: {
        return t('workbench.actionImplementationPass')
      }
    }
  }

  function actionTitle(action: WorkbenchActionPrompt): string {
    if (action.disabled && action.id === 'fix-problems') return t('workbench.actionNeedsProblems')

    if (action.disabled && action.id === 'selected-file') return t('workbench.actionNeedsFile')

    return actionLabel(action.id)
  }

  function actionStatusLabel(status: WorkbenchActionRunStatus): string {
    switch (status) {
      case 'completed': {
        return t('workbench.actionStatusCompleted')
      }
      case 'failed': {
        return t('workbench.actionStatusFailed')
      }
      case 'dispatched': {
        return t('workbench.actionStatusDispatched')
      }
      default: {
        return t('workbench.actionStatusDrafted')
      }
    }
  }

  function actionRunTitle(run: WorkbenchActionRunRecord): string {
    const lines = [
      run.resultDetails ?? run.resultSummary ?? run.promptPreview,
      !isEmpty(run.changedFiles)
        ? `${t('workbench.actionRunChangedFiles', { count: run.changedFiles.length })}: ${run.changedFiles.join(', ')}`
        : null,
      run.verificationEvidence?.command
        ? `${t('workbench.actionRunVerificationCommand')}: ${run.verificationEvidence.command}`
        : null,
      toNullable(run.verificationEvidence?.summary),
    ].filter((line): line is string => !!line)

    return lines.join('\n')
  }

  function actionRunMeta(run: WorkbenchActionRunRecord): string {
    const parts: string[] = []

    if (!isEmpty(run.changedFiles)) {
      parts.push(t('workbench.actionRunChangedFiles', { count: run.changedFiles.length }))
    }

    if (run.verificationEvidence) {
      if (isTrue(run.verificationEvidence.success)) {
        parts.push(t('workbench.actionRunVerificationPassed'))
      } else if (isFalse(run.verificationEvidence.success)) {
        parts.push(t('workbench.actionRunVerificationFailed'))
      } else {
        parts.push(t('workbench.actionRunVerificationUnknown'))
      }
    }

    return parts.join(' · ')
  }

  async function sendActionPromptToChat(): Promise<void> {
    if (!selectedAction || !actionPrompt.trim() || isSendingAction) return

    const owningProjectId = project.id

    setIsSendingAction(true)

    try {
      const run = createWorkbenchActionRun({
        projectId: owningProjectId,
        actionId: selectedAction.id,
        targetPath: toNullable(selectedFilePath ?? selectedEntry?.path),
        command: toNullable(selectedAction.command),
        prompt: actionPrompt,
      })
      const handoff = writeWorkbenchChatDraftHandoff(actionPrompt, run.id, {
        agentSurfaceId: 'workbench-ai',
        projectRoot: project.rootPath,
      })
      if (!handoff) return

      setActionRuns(readWorkbenchActionRuns(owningProjectId))
      await workbenchHost.shell.openChatWindow()
    } catch (error) {
      log.debug('打开聊天窗口承接 workbench action 失败，退回页面导航', {
        projectId: owningProjectId,
        actionId: selectedAction.id,
        error: String(error),
      })
      if (activeWorkbenchProjectRef.current !== owningProjectId) return

      void navigate(getPagePath('chat'))
    } finally {
      setIsSendingAction(false)
    }
  }

  function downloadLanguagePlugin(plugin: WorkbenchLanguagePluginDescriptor): void {
    if (downloadingLanguagePluginId || downloadedLanguagePluginIds.has(plugin.id)) return

    // 触发异步下载；spinner 由安装状态事件（refresh）在装好/失败时复位。
    setDownloadingLanguagePluginId(plugin.id)
    markWorkbenchLanguagePluginDownloaded(plugin.id)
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
            {!!selectedAction?.command && (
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
            )}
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
                  {!!meta && (
                    <Text truncate tone="caption" className={styles.actionRunMeta}>
                      {meta}
                    </Text>
                  )}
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
