import {
  ArchiveBoxIcon,
  BrainIcon,
  GearSixIcon,
  MagnifyingGlassIcon,
  PlayIcon,
  SpinnerGapIcon,
  WarningCircleIcon,
} from '@phosphor-icons/react'
import type { ReactElement } from 'react'

import { Button, IconButton } from '@velaros/ui-foundation'

import { type WorkbenchProjectAiIndexStatus } from '@shared/types'
import {
  WorkspaceGitCommitControl,
  type WorkspaceGitCommitControlVariant,
} from '@components/business'
import { type WorkbenchTopRunControl } from '@/features/workbench/hooks/useWorkbenchTopRunControl'
import { useI18n } from '@/i18n'

import styles from '@/styles/features/workbench/WorkbenchPage.module.css'

export interface TopToolbarProps {
  gitSessionId: string
  gitRefreshKey: string
  gitSshKeyPath?: string
  hasGitRepository: boolean
  hasUnsavedOpenTabs: boolean
  gitControlVariant?: WorkspaceGitCommitControlVariant
  onRepositoryChanged: () => void | Promise<void>
  onOpenGitBottomTool: () => void
  onOpenQuickOpen: () => void
  onOpenSettings: () => void
  topRun: WorkbenchTopRunControl
  isRunningCommand: boolean
  projectAiIndexStatus: Nullable<WorkbenchProjectAiIndexStatus>
  projectAiIndexSkipped: boolean
  isStartingProjectAiIndex: boolean
  onStartProjectAiIndex: () => void
  onOpenProjectMemory: () => void
}

export function WorkbenchTopLeading({
  gitSessionId,
  gitRefreshKey,
  gitSshKeyPath,
  hasGitRepository,
  hasUnsavedOpenTabs,
  gitControlVariant,
  onRepositoryChanged,
  onOpenGitBottomTool,
}: Pick<
  TopToolbarProps,
  | 'gitSessionId'
  | 'gitRefreshKey'
  | 'gitSshKeyPath'
  | 'hasGitRepository'
  | 'hasUnsavedOpenTabs'
  | 'gitControlVariant'
  | 'onRepositoryChanged'
  | 'onOpenGitBottomTool'
>): ReactElement {
  const { t } = useI18n()

  return (
    <>
      {hasGitRepository ? (
        <div className={styles.topGitControl}>
          <WorkspaceGitCommitControl
            sessionId={gitSessionId}
            refreshKey={gitRefreshKey}
            gitSshKeyPath={gitSshKeyPath}
            disabled={hasUnsavedOpenTabs}
            variant={gitControlVariant ?? 'branch-menu-actions'}
            onRepositoryChanged={onRepositoryChanged}
          />
        </div>
      ) : (
        <Button
          variant="ghost"
          size="sm"
          className={styles.topGitFallback}
          onClick={onOpenGitBottomTool}
        >
          <WarningCircleIcon size={15} />
          {t('workbench.gitChanges')}
        </Button>
      )}
    </>
  )
}

export function WorkbenchTopTrailing({
  onOpenQuickOpen,
  onOpenSettings,
  topRun,
  isRunningCommand,
  projectAiIndexStatus,
  projectAiIndexSkipped,
  isStartingProjectAiIndex,
  onStartProjectAiIndex,
  onOpenProjectMemory,
}: Pick<
  TopToolbarProps,
  | 'onOpenQuickOpen'
  | 'onOpenSettings'
  | 'topRun'
  | 'isRunningCommand'
  | 'projectAiIndexStatus'
  | 'projectAiIndexSkipped'
  | 'isStartingProjectAiIndex'
  | 'onStartProjectAiIndex'
  | 'onOpenProjectMemory'
>): ReactElement {
  const { t } = useI18n()
  const aiIndexRunning = isStartingProjectAiIndex || projectAiIndexStatus?.status === 'indexing'
  const aiIndexDisabled = projectAiIndexStatus?.status === 'disabled'
  const aiIndexActionLabel = getProjectAiIndexActionLabel({
    status: projectAiIndexStatus,
    skipped: projectAiIndexSkipped,
    running: aiIndexRunning,
    t,
  })

  return (
    <>
      <IconButton
        variant="ghost"
        size="icon-sm"
        className={styles.topToolbarIconButton}
        title={t('workbench.quickOpenTitle')}
        label={t('workbench.quickOpenTitle')}
        onClick={onOpenQuickOpen}
      >
        <MagnifyingGlassIcon size={17} />
      </IconButton>
      <IconButton
        variant="ghost"
        size="icon-sm"
        className={styles.topToolbarIconButton}
        title={t('workbench.openProjectMemoryTitle')}
        label={t('workbench.openProjectMemoryTitle')}
        onClick={onOpenProjectMemory}
      >
        <ArchiveBoxIcon size={17} />
      </IconButton>
      <Button
        variant="ghost"
        size="sm"
        className={styles.topAiIndexButton}
        title={getProjectAiIndexActionTitle({
          status: projectAiIndexStatus,
          skipped: projectAiIndexSkipped,
          t,
        })}
        disabled={aiIndexDisabled || aiIndexRunning}
        onClick={onStartProjectAiIndex}
      >
        {aiIndexRunning ? (
          <SpinnerGapIcon size={15} className={styles.spinIcon} />
        ) : (
          <BrainIcon size={15} />
        )}
        {aiIndexActionLabel}
      </Button>
      <select
        className={styles.topRunSelect}
        value={topRun.activeCommand}
        disabled={topRun.options.isEmpty || isRunningCommand}
        aria-label={t('workbench.runConfigurationPlaceholder')}
        onChange={(event) => topRun.setSelectedCommand(event.currentTarget.value)}
      >
        {topRun.options.isEmpty ? (
          <option value="">{t('workbench.runConfigurationPlaceholder')}</option>
        ) : null}
        {topRun.options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      <IconButton
        variant="ghost"
        size="icon-sm"
        className={styles.topRunButton}
        title={t('workbench.runCommand')}
        label={t('workbench.runCommand')}
        disabled={!topRun.activeCommand || isRunningCommand}
        onClick={topRun.run}
      >
        {isRunningCommand ? (
          <SpinnerGapIcon size={17} className={styles.spinIcon} />
        ) : (
          <PlayIcon size={17} weight="regular" />
        )}
      </IconButton>
      <IconButton
        variant="ghost"
        size="icon-sm"
        className={styles.topToolbarIconButton}
        title={t('workbench.settingsTitle')}
        label={t('workbench.settingsTitle')}
        onClick={onOpenSettings}
      >
        <GearSixIcon size={17} />
      </IconButton>
    </>
  )
}

function getProjectAiIndexActionLabel({
  status,
  skipped,
  running,
  t,
}: {
  status: Nullable<WorkbenchProjectAiIndexStatus>
  skipped: boolean
  running: boolean
  t: ReturnType<typeof useI18n>['t']
}): string {
  if (running) {
    return t(projectAiIndexPhaseKey(status?.phase ?? 'scanning-project'))
  }

  if (status?.status === 'ready') {
    return t('workbench.aiIndexRewarm')
  }

  if (status?.status === 'failed') {
    return t('workbench.aiIndexRetry')
  }

  if (status?.status === 'disabled') {
    return t('workbench.aiIndexOff')
  }

  return skipped ? t('workbench.aiIndexWarmSkipped') : t('workbench.aiIndexWarm')
}

function getProjectAiIndexActionTitle({
  status,
  skipped,
  t,
}: {
  status: Nullable<WorkbenchProjectAiIndexStatus>
  skipped: boolean
  t: ReturnType<typeof useI18n>['t']
}): string {
  if (status?.status === 'ready' && status.indexedAt) {
    return t('workbench.aiIndexReadyTitle', {
      time: new Intl.DateTimeFormat(undefined, {
        dateStyle: 'short',
        timeStyle: 'short',
      }).format(status.indexedAt),
    })
  }

  if (status?.status === 'failed' && status.error) {
    return t('workbench.aiIndexFailedWithReason', { reason: status.error })
  }

  if (skipped) {
    return t('workbench.aiIndexSkippedTitle')
  }

  return t('workbench.aiIndexWarmTitle')
}

function projectAiIndexPhaseKey(
  phase: WorkbenchProjectAiIndexStatus['phase']
):
  | 'workbench.aiIndexPreparing'
  | 'workbench.aiIndexSyncingKnowledge'
  | 'workbench.aiIndexWritingMemory'
  | 'workbench.aiIndexing' {
  switch (phase) {
    case 'scanning-project':
      return 'workbench.aiIndexPreparing'
    case 'syncing-knowledge':
      return 'workbench.aiIndexSyncingKnowledge'
    case 'writing-memory':
      return 'workbench.aiIndexWritingMemory'
    default:
      return 'workbench.aiIndexing'
  }
}

/** Legacy standalone title row (Workbench now composes Leading + Tabs + Trailing in `EditorPanel`). */
export function TopToolbar(props: TopToolbarProps): ReactElement {
  return (
    <header className={styles.workbenchTopToolbar}>
      <div className={styles.topToolbarLeft}>
        <WorkbenchTopLeading {...props} />
      </div>
      <div className={styles.topToolbarRight}>
        <WorkbenchTopTrailing {...props} />
      </div>
    </header>
  )
}
