import { memo, type ReactElement } from 'react'

import { Paragraph } from '@velaros/ui/primitives/display/Paragraph'
import { Text } from '@velaros/ui/primitives/display/Text'
import type { WorkbenchI18nContextValue } from '@velaros/workbench/i18n'
import { workbenchGitDiffScopeLabel } from '@velaros/workbench/models/git/changesPanel.model'
import type { WorkbenchGitDiffPreview } from '@velaros/workbench/models/git/changesPanel.types'
import type { WorkbenchUnifiedDiffRow } from '@velaros/workbench/models/git/workbenchGitDiffModel'
import type { WorkbenchGitChangeItem } from '@velaros/workbench/models/git/workbenchGitModel'
import type { WorkbenchThemeId } from '@velaros/workbench/models/settings/workbenchPreferences'

import { WorkbenchUnifiedDiffRows } from '@/features/workbench/components/git/WorkbenchUnifiedDiffRows'

import styles from '@/styles/features/workbench/WorkbenchPage.module.css'

export interface ChangesPanelFileDiffPreviewProps {
  t: WorkbenchI18nContextValue['t']
  diffPreview: Nullable<WorkbenchGitDiffPreview>
  isLoadingDiff: boolean
  diffError: Nullable<string>
  selectedItem: Nullable<WorkbenchGitChangeItem>
  diffRows: WorkbenchUnifiedDiffRow[]
  workbenchTheme: WorkbenchThemeId
}

export const ChangesPanelFileDiffPreview = memo(function ChangesPanelFileDiffPreview({
  t,
  diffPreview,
  isLoadingDiff,
  diffError,
  selectedItem,
  diffRows,
  workbenchTheme,
}: ChangesPanelFileDiffPreviewProps): ReactElement {
  return (
    <section className={styles.gitDiffPreview}>
      <div className={styles.gitDiffHeader}>
        <Paragraph spacing="none" className={styles.gitDiffTitle}>
          {t('workbench.gitDiffPreview')}
        </Paragraph>
        {!!diffPreview && (
          <Text className={styles.gitDiffMeta} tone="caption">
            {workbenchGitDiffScopeLabel(diffPreview.scope, t)}
          </Text>
        )}
      </div>
      {isLoadingDiff ? (
        <Paragraph spacing="none" tone="muted" className={styles.gitDiffEmpty}>
          {t('workbench.gitDiffLoading')}
        </Paragraph>
      ) : diffError ? (
        <Paragraph spacing="none" tone="muted" className={styles.gitDiffEmpty}>
          {diffError}
        </Paragraph>
      ) : !selectedItem ? (
        <Paragraph spacing="none" tone="muted" className={styles.gitDiffEmpty}>
          {t('workbench.gitDiffSelectChange')}
        </Paragraph>
      ) : !diffPreview?.diff ? (
        <Paragraph spacing="none" tone="muted" className={styles.gitDiffEmpty}>
          {t('workbench.gitDiffEmpty')}
        </Paragraph>
      ) : (
        <div className={styles.gitDiffLines} aria-label={t('workbench.gitDiffPreview')}>
          <WorkbenchUnifiedDiffRows
            rows={diffRows}
            path={selectedItem.path}
            workbenchTheme={workbenchTheme}
          />
          {!!diffPreview.truncated && (
            <Paragraph spacing="none" tone="muted" className={styles.gitDiffTruncated}>
              {t('workbench.gitDiffTruncated')}
            </Paragraph>
          )}
        </div>
      )}
    </section>
  )
})
