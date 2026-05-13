import type { ReactElement } from 'react'
import {
  MagnifyingGlassIcon,
  PlayIcon,
  SpinnerGapIcon,
  WarningCircleIcon,
} from '@phosphor-icons/react'
import {
  WorkspaceGitCommitControl,
  type WorkspaceGitCommitControlVariant,
} from '@components/business'
import { Button, IconButton } from '@velaros/ui-foundation'
import type { WorkbenchTopRunControl } from '@/features/workbench/hooks/useWorkbenchTopRunControl'
import { useI18n } from '@/i18n'
import styles from '@/styles/features/workbench/WorkbenchPage.module.css'

export interface TopToolbarProps {
  gitSessionId: string
  gitRefreshKey: string
  hasGitRepository: boolean
  hasUnsavedOpenTabs: boolean
  gitControlVariant?: WorkspaceGitCommitControlVariant
  onRepositoryChanged: () => void | Promise<void>
  onOpenGitBottomTool: () => void
  onOpenQuickOpen: () => void
  topRun: WorkbenchTopRunControl
  isRunningCommand: boolean
}

export function WorkbenchTopLeading({
  gitSessionId,
  gitRefreshKey,
  hasGitRepository,
  hasUnsavedOpenTabs,
  gitControlVariant,
  onRepositoryChanged,
  onOpenGitBottomTool,
}: Pick<
  TopToolbarProps,
  | 'gitSessionId'
  | 'gitRefreshKey'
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
  topRun,
  isRunningCommand,
}: Pick<TopToolbarProps, 'onOpenQuickOpen' | 'topRun' | 'isRunningCommand'>): ReactElement {
  const { t } = useI18n()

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
      <select
        className={styles.topRunSelect}
        value={topRun.activeCommand}
        disabled={!topRun.options.length || isRunningCommand}
        aria-label={t('workbench.runConfigurationPlaceholder')}
        onChange={(event) => topRun.setSelectedCommand(event.currentTarget.value)}
      >
        {!topRun.options.length ? (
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
    </>
  )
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
