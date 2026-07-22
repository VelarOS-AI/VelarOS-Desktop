import { memo, type ReactElement } from 'react'
import { GitBranchIcon } from '@phosphor-icons/react'

import type { WorkspaceGitBranch } from '@velaros/core/types'
import { Button } from '@velaros/ui/primitives/buttons/Button'
import { Paragraph } from '@velaros/ui/primitives/display/Paragraph'
import { Text } from '@velaros/ui/primitives/display/Text'
import type { WorkbenchI18nContextValue } from '@velaros/workbench/i18n'

import styles from '@/styles/features/workbench/WorkbenchPage.module.css'

export interface ChangesPanelBranchListProps {
  t: WorkbenchI18nContextValue['t']
  branches: WorkspaceGitBranch[]
  logBranch: string
  onSelectLogBranch: (name: string) => void
}

export const ChangesPanelBranchList = memo(function ChangesPanelBranchList({
  t,
  branches,
  logBranch,
  onSelectLogBranch,
}: ChangesPanelBranchListProps): ReactElement {
  return (
    <section className={styles.gitBranchList}>
      <Paragraph spacing="none" tone="muted" className={styles.gitPaneSectionTitle}>
        {t('workbench.gitBranchLocal')}
      </Paragraph>
      {branches.map((entry) => (
        <Button
          key={entry.name}
          variant="ghost"
          size="block"
          className={styles.gitBranchRow}
          data-active={logBranch === entry.name}
          onClick={() => onSelectLogBranch(entry.name)}
        >
          <GitBranchIcon size={14} />
          <Text truncate className={styles.gitBranchName}>
            {entry.name}
          </Text>
          {!!entry.current && (
            <Text className={styles.gitBranchMark} tone="strong">
              HEAD
            </Text>
          )}
          {!!entry.upstream && <small>{entry.upstream}</small>}
        </Button>
      ))}
    </section>
  )
})
