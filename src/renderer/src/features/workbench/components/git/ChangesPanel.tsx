import type { ReactElement } from 'react'

import { Paragraph } from '@velaros/ui/primitives/display/Paragraph'

import { ChangesPanelLogView } from '@/features/workbench/components/git/ChangesPanelLogView'
import type { WorkbenchChangesPanelGitProps } from '@/features/workbench/components/git/workbenchGitPanelProps'
import { useWorkbenchChangesPanel } from '@/features/workbench/hooks/useWorkbenchChangesPanel'
import type { WorkbenchThemeId } from '@/features/workbench/models/settings/workbenchPreferences'

import styles from '@/styles/features/workbench/WorkbenchPage.module.css'

interface ChangesPanelProps {
  git: WorkbenchChangesPanelGitProps
  workbenchTheme: WorkbenchThemeId
  onOpenFile: (path: string) => void
}

export function ChangesPanel({ git, workbenchTheme, onOpenFile }: ChangesPanelProps): ReactElement {
  const { isLoading, error, summary } = git
  const panel = useWorkbenchChangesPanel(git, onOpenFile)

  return (
    <section className={styles.toolWindowPanel}>
      <div className={styles.gitIdeShell}>
        {!summary?.repository ? (
          <Paragraph spacing="none" tone="muted" className={styles.insightEmpty}>
            {isLoading ? panel.t('workbench.gitLoading') : error || panel.t('workbench.gitNoRepository')}
          </Paragraph>
        ) : (
          <div className={styles.gitIdeContent}>
            <ChangesPanelLogView
              t={panel.t}
              locale={panel.locale}
              branches={panel.branches}
              logBranch={panel.logBranch}
              onSelectLogBranch={panel.setSelectedLogBranch}
              logSearch={panel.logSearch}
              onLogSearchChange={panel.setLogSearch}
              isLoadingLog={panel.isLoadingLog}
              gitLogError={panel.gitLogError}
              filteredCommits={panel.filteredCommits}
              selectedCommit={panel.selectedCommit}
              onSelectCommitSha={panel.setSelectedCommitSha}
              isLoadingCommitDiff={panel.isLoadingCommitDiff}
              commitDiffError={panel.commitDiffError}
              commitDiffPreview={panel.commitDiffPreview}
              commitDiffRows={panel.commitDiffRows}
              workbenchTheme={workbenchTheme}
            />
          </div>
        )}
      </div>
    </section>
  )
}
