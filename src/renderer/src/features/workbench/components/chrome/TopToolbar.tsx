import {
  ArchiveBoxIcon,
  BrainIcon,
  GearSixIcon,
  GraphIcon,
  PlayIcon,
  SpinnerGapIcon,
  WarningCircleIcon,
} from '@phosphor-icons/react'
import type { ReactElement, ReactNode } from 'react'

import type { SystemWorkspaceGitSummary,WorkbenchProjectAiIndexStatus } from '@velaros/core/types'
import { Button } from '@velaros/ui/primitives/buttons/Button'
import { IconButton } from '@velaros/ui/primitives/buttons/IconButton'
import { Select } from '@velaros/ui/primitives/forms/Select'
import { BubbleTooltip } from '@velaros/ui/primitives/overlays/Tooltip'

import {
  WorkspaceGitCommitControl,
  type WorkspaceGitCommitControlVariant,
} from '@components/business'
import { type WorkbenchTopRunControl } from '@/features/workbench/hooks/useWorkbenchTopRunControl'
import { useI18n } from '@/i18n'

import styles from '@/styles/features/workbench/WorkbenchPage.module.css'

export interface TopToolbarProps {
  gitSessionId: string
  gitSummary: Nullable<SystemWorkspaceGitSummary>
  onGitRefresh: () => Promise<void>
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
  hasActiveRunCommand: boolean
  projectAiIndexStatus: Nullable<WorkbenchProjectAiIndexStatus>
  projectAiIndexSkipped: boolean
  isStartingProjectAiIndex: boolean
  onStartProjectAiIndex: () => void
  onOpenProjectMemory: () => void
  canOpenCodeGraph: boolean
  onOpenCodeGraph: () => void
}

export function WorkbenchTopLeading({
  gitSessionId,
  gitSummary,
  onGitRefresh,
  gitSshKeyPath,
  hasGitRepository,
  hasUnsavedOpenTabs,
  gitControlVariant,
  onRepositoryChanged,
  onOpenGitBottomTool,
}: Pick<
  TopToolbarProps,
  | 'gitSessionId'
  | 'gitSummary'
  | 'onGitRefresh'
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
            summary={gitSummary}
            onRefresh={onGitRefresh}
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
  onOpenSettings,
  topRun,
  isRunningCommand,
  hasActiveRunCommand,
  projectAiIndexStatus,
  projectAiIndexSkipped,
  isStartingProjectAiIndex,
  onStartProjectAiIndex,
  onOpenProjectMemory,
  canOpenCodeGraph,
  onOpenCodeGraph,
}: Pick<
  TopToolbarProps,
  | 'onOpenSettings'
  | 'topRun'
  | 'isRunningCommand'
  | 'hasActiveRunCommand'
  | 'projectAiIndexStatus'
  | 'projectAiIndexSkipped'
  | 'isStartingProjectAiIndex'
  | 'onStartProjectAiIndex'
  | 'onOpenProjectMemory'
  | 'canOpenCodeGraph'
  | 'onOpenCodeGraph'
>): ReactElement {
  const { t } = useI18n()
  const aiIndexRunning = isStartingProjectAiIndex || projectAiIndexStatus?.status === 'indexing'
  const projectMemoryLabel = t('workbench.openProjectMemoryTitle')
  const aiIndexTooltip = aiIndexRunning
    ? getProjectAiIndexActionLabel({
        status: projectAiIndexStatus,
        skipped: projectAiIndexSkipped,
        running: aiIndexRunning,
        t,
      })
    : getProjectAiIndexActionTitle({
        status: projectAiIndexStatus,
        skipped: projectAiIndexSkipped,
        t,
      })
  const codeGraphLabel = canOpenCodeGraph
    ? t('workbench.codeGraphOpenTitle')
    : t('workbench.codeGraphDisabledTitle')
  const runCommandLabel = t('workbench.runCommand')
  const settingsLabel = t('workbench.settingsTitle')

  return (
    <>
      <WorkbenchTopIconAction
        tooltip={projectMemoryLabel}
        label={projectMemoryLabel}
        className={styles.topToolbarIconButton}
        onClick={onOpenProjectMemory}
      >
        <ArchiveBoxIcon size={17} />
      </WorkbenchTopIconAction>
      <WorkbenchTopIconAction
        tooltip={aiIndexTooltip}
        label={aiIndexTooltip}
        className={styles.topToolbarIconButton}
        disabled={aiIndexRunning}
        onClick={onStartProjectAiIndex}
      >
        {aiIndexRunning ? (
          <SpinnerGapIcon size={17} className={styles.spinIcon} />
        ) : (
          <BrainIcon size={17} />
        )}
      </WorkbenchTopIconAction>
      <WorkbenchTopIconAction
        tooltip={codeGraphLabel}
        label={codeGraphLabel}
        className={styles.topToolbarIconButton}
        disabled={!canOpenCodeGraph}
        onClick={onOpenCodeGraph}
      >
        <GraphIcon size={17} />
      </WorkbenchTopIconAction>
      <Select
        className={styles.topRunSelect}
        size="sm"
        value={topRun.activeCommand || undefined}
        options={topRun.options}
        placeholder={t('workbench.runConfigurationPlaceholder')}
        disabled={topRun.options.isEmpty || isRunningCommand || hasActiveRunCommand}
        onChange={(value) => topRun.setSelectedCommand(value)}
      />
      <WorkbenchTopIconAction
        tooltip={runCommandLabel}
        label={runCommandLabel}
        className={styles.topRunButton}
        disabled={!topRun.activeCommand || isRunningCommand || hasActiveRunCommand}
        onClick={topRun.run}
      >
        {isRunningCommand ? (
          <SpinnerGapIcon size={17} className={styles.spinIcon} />
        ) : (
          <PlayIcon size={17} weight="regular" />
        )}
      </WorkbenchTopIconAction>
      <WorkbenchTopIconAction
        tooltip={settingsLabel}
        label={settingsLabel}
        className={styles.topToolbarIconButton}
        onClick={onOpenSettings}
      >
        <GearSixIcon size={17} />
      </WorkbenchTopIconAction>
    </>
  )
}

function WorkbenchTopIconAction({
  tooltip,
  label,
  className,
  disabled,
  onClick,
  children,
}: {
  tooltip: string
  label: string
  className?: string
  disabled?: boolean
  onClick?: () => void
  children: ReactNode
}): ReactElement {
  return (
    <BubbleTooltip content={tooltip} ariaLabel={tooltip} delayDuration={80} sideOffset={6}>
      <IconButton
        variant="ghost"
        size="icon-sm"
        className={className}
        label={label}
        disabled={disabled}
        onClick={onClick}
      >
        {children}
      </IconButton>
    </BubbleTooltip>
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
  if (running) return t(projectAiIndexPhaseKey(status?.phase ?? 'scanning-project'))

  switch (status?.status) {
    case 'ready': {
      return t('workbench.aiIndexRewarm')
    }
    case 'failed': {
      return t('workbench.aiIndexRetry')
    }
    default: {
      return skipped ? t('workbench.aiIndexWarmSkipped') : t('workbench.aiIndexWarm')
    }
  }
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
  if (status?.status === 'ready' && status.indexedAt) return t('workbench.aiIndexReadyTitle', {
      time: new Intl.DateTimeFormat(undefined, {
        dateStyle: 'short',
        timeStyle: 'short',
      }).format(status.indexedAt),
    })

  if (status?.status === 'failed' && status.error) return t('workbench.aiIndexFailedWithReason', { reason: status.error })

  if (skipped) return t('workbench.aiIndexSkippedTitle')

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

/** 旧的独立标题行；工作台现在在编辑器面板中组合左侧、标签和右侧区域。 */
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
