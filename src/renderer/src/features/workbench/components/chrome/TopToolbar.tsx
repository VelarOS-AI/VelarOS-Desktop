import { type MouseEvent, type ReactElement, type ReactNode, useMemo, useState } from 'react'
import {
  BrainIcon,
  CheckIcon,
  GearSixIcon,
  GraphIcon,
  PlayIcon,
  SpinnerGapIcon,
} from '@phosphor-icons/react'

import type { SystemWorkspaceGitSummary, WorkbenchProjectAiIndexStatus } from '@velaros/core/types'
import { IconButton } from '@velaros/ui/primitives/buttons/IconButton'
import { AnchoredPopover } from '@velaros/ui/primitives/overlays/AnchoredPopover'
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
  canOpenCodeGraph: boolean
  onOpenCodeGraph: () => void
}

type WorkbenchTopTrailingPlacement = 'rail' | 'top'

export function WorkbenchTopLeading({
  gitSessionId,
  gitSummary,
  onGitRefresh,
  gitSshKeyPath,
  hasGitRepository,
  hasUnsavedOpenTabs,
  gitControlVariant,
  onRepositoryChanged,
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
>): Nullable<ReactElement> {
  const { t } = useI18n()
  const gitControlReady = !!gitSummary?.repository && !!gitSummary.status?.branch

  return (
    <div className={styles.topGitControl}>
      {gitControlReady ? (
        <WorkspaceGitCommitControl
          sessionId={gitSessionId}
          summary={gitSummary}
          onRefresh={onGitRefresh}
          gitSshKeyPath={gitSshKeyPath}
          disabled={hasUnsavedOpenTabs}
          variant={gitControlVariant ?? 'branch-menu-actions'}
          onRepositoryChanged={onRepositoryChanged}
        />
      ) : (
        <span className={styles.topGitPlaceholder}>
          {hasGitRepository ? t('workbench.gitLoading') : t('workbench.gitNoRepository')}
        </span>
      )}
    </div>
  )
}

export function WorkbenchTopTrailing({
  placement = 'top',
  onOpenSettings,
  topRun,
  isRunningCommand,
  hasActiveRunCommand,
  projectAiIndexStatus,
  projectAiIndexSkipped,
  isStartingProjectAiIndex,
  onStartProjectAiIndex,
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
  | 'canOpenCodeGraph'
  | 'onOpenCodeGraph'
> & {
  placement?: WorkbenchTopTrailingPlacement
}): ReactElement {
  const { t } = useI18n()
  const isRailPlacement = placement === 'rail'
  const actionButtonClassName = isRailPlacement
    ? styles.rightToolButton
    : styles.topToolbarIconButton
  const runButtonClassName = isRailPlacement
    ? `${styles.rightToolButton} ${styles.rightToolRunButton}`
    : styles.topRunButton
  const tooltipSide = isRailPlacement ? 'left' : 'top'
  const aiIndexRunning = isStartingProjectAiIndex || projectAiIndexStatus?.status === 'indexing'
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
        tooltip={settingsLabel}
        label={settingsLabel}
        className={actionButtonClassName}
        tooltipSide={tooltipSide}
        onClick={onOpenSettings}
      >
        <GearSixIcon size={17} />
      </WorkbenchTopIconAction>
      <WorkbenchRunAction
        topRun={topRun}
        label={runCommandLabel}
        placeholder={t('workbench.runConfigurationPlaceholder')}
        className={runButtonClassName}
        tooltipSide={tooltipSide}
        isRunningCommand={isRunningCommand}
        hasActiveRunCommand={hasActiveRunCommand}
      />
      <WorkbenchTopIconAction
        tooltip={aiIndexTooltip}
        label={aiIndexTooltip}
        className={actionButtonClassName}
        tooltipSide={tooltipSide}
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
        className={actionButtonClassName}
        tooltipSide={tooltipSide}
        disabled={!canOpenCodeGraph}
        onClick={onOpenCodeGraph}
      >
        <GraphIcon size={17} />
      </WorkbenchTopIconAction>
    </>
  )
}

function WorkbenchRunAction({
  topRun,
  label,
  placeholder,
  className,
  tooltipSide,
  isRunningCommand,
  hasActiveRunCommand,
}: {
  topRun: WorkbenchTopRunControl
  label: string
  placeholder: string
  className?: string
  tooltipSide: 'bottom' | 'left' | 'right' | 'top'
  isRunningCommand: boolean
  hasActiveRunCommand: boolean
}): ReactElement {
  const [menuOpen, setMenuOpen] = useState(false)
  const activeOption = useMemo(
    () => toNullable(topRun.options.find((option) => option.value === topRun.activeCommand)),
    [topRun.activeCommand, topRun.options]
  )
  const activeDescription = activeOption?.description?.trim()
  const actionLabel = [label, activeOption?.label ?? placeholder, activeDescription]
    .filter((value) => !!value)
    .join(' · ')
  const disabled =
    !topRun.activeCommand || topRun.options.isEmpty || isRunningCommand || hasActiveRunCommand

  function handleRunContextMenu(event: MouseEvent<HTMLButtonElement>): void {
    event.preventDefault()
    event.stopPropagation()
    if (topRun.options.isEmpty || isRunningCommand || hasActiveRunCommand) return
    setMenuOpen(true)
  }

  function handleRunClick(): void {
    setMenuOpen(false)
    topRun.run()
  }

  return (
    <AnchoredPopover
      open={menuOpen}
      onOpenChange={setMenuOpen}
      className={styles.runActionPopover}
      side="left"
      align="start"
      sideOffset={8}
      widthStrategy="content"
      anchor={({ getAnchorProps }) => (
        <BubbleTooltip
          content={
            <span className={styles.runActionTooltip}>
              <span className={styles.runActionTooltipTitle}>
                {activeOption?.label ?? placeholder}
              </span>
              {activeDescription ? (
                <span className={styles.runActionTooltipDescription}>{activeDescription}</span>
              ) : null}
            </span>
          }
          ariaLabel={actionLabel}
          side={tooltipSide}
          sideOffset={6}
          delayDuration={80}
        >
          <IconButton
            {...getAnchorProps<HTMLButtonElement>({ disabled: true, onClick: handleRunClick })}
            variant="ghost"
            size="icon-sm"
            className={className}
            label={actionLabel}
            disabled={disabled}
            onContextMenu={handleRunContextMenu}
          >
            {isRunningCommand ? (
              <SpinnerGapIcon size={17} className={styles.spinIcon} />
            ) : (
              <PlayIcon size={17} weight="regular" />
            )}
          </IconButton>
        </BubbleTooltip>
      )}
    >
      <div className={styles.runActionPanel} role="menu" aria-label={placeholder}>
        {topRun.options.map((option) => {
          const active = option.value === topRun.activeCommand
          return (
            <button
              key={option.value}
              type="button"
              className={`${styles.runActionOption} ${active ? styles.runActionOptionActive : ''}`}
              data-active={active ? 'true' : 'false'}
              role="menuitemradio"
              aria-checked={active}
              title={option.description || option.label}
              onClick={() => {
                topRun.setSelectedCommand(option.value)
                setMenuOpen(false)
              }}
            >
              <span className={styles.runActionOptionMeta}>
                <span className={styles.runActionOptionLabel}>{option.label}</span>
                {option.description ? (
                  <span className={styles.runActionOptionDescription}>{option.description}</span>
                ) : null}
              </span>
              {active ? (
                <CheckIcon size={13} weight="bold" className={styles.runActionOptionCheck} />
              ) : null}
            </button>
          )
        })}
      </div>
    </AnchoredPopover>
  )
}

function WorkbenchTopIconAction({
  tooltip,
  label,
  className,
  tooltipSide = 'top',
  disabled,
  onClick,
  children,
}: {
  tooltip: string
  label: string
  className?: string
  tooltipSide?: 'bottom' | 'left' | 'right' | 'top'
  disabled?: boolean
  onClick?: () => void
  children: ReactNode
}): ReactElement {
  return (
    <BubbleTooltip
      content={tooltip}
      ariaLabel={tooltip}
      delayDuration={80}
      side={tooltipSide}
      sideOffset={6}
    >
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
  if (status?.status === 'ready' && status.indexedAt)
    return t('workbench.aiIndexReadyTitle', {
      time: new Intl.DateTimeFormat(undefined, {
        dateStyle: 'short',
        timeStyle: 'short',
      }).format(status.indexedAt),
    })

  if (status?.status === 'failed' && status.error)
    return t('workbench.aiIndexFailedWithReason', { reason: status.error })

  if (skipped) return t('workbench.aiIndexSkippedTitle')

  return t('workbench.aiIndexWarmTitle')
}

function projectAiIndexPhaseKey(
  phase: WorkbenchProjectAiIndexStatus['phase']
):
  | 'workbench.aiIndexPreparing'
  | 'workbench.aiIndexBuildingCodeGraph'
  | 'workbench.aiIndexSyncingKnowledge'
  | 'workbench.aiIndexWritingMemory'
  | 'workbench.aiIndexing' {
  switch (phase) {
    case 'scanning-project':
      return 'workbench.aiIndexPreparing'
    case 'building-codegraph':
      return 'workbench.aiIndexBuildingCodeGraph'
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
