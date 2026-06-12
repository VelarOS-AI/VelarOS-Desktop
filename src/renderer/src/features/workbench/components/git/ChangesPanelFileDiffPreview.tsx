import { memo, type ReactElement } from 'react'

import { Paragraph } from '@velaros/ui/primitives/display/Paragraph'
import { Text } from '@velaros/ui/primitives/display/Text'

import { WorkbenchUnifiedDiffRows } from '@/features/workbench/components/git/WorkbenchUnifiedDiffRows'
import { workbenchGitDiffScopeLabel } from '@/features/workbench/models/git/changesPanel.model'
import type { WorkbenchGitDiffPreview } from '@/features/workbench/models/git/changesPanel.types'
import type { WorkbenchUnifiedDiffRow } from '@/features/workbench/models/git/workbenchGitDiffModel'
import type { WorkbenchGitChangeItem } from '@/features/workbench/models/git/workbenchGitModel'
import type { I18nContextValue } from '@/i18n'

import styles from '@/styles/features/workbench/WorkbenchPage.module.css'

export interface ChangesPanelFileDiffPreviewProps {
  t: I18nContextValue['t']
  diffPreview: Nullable<WorkbenchGitDiffPreview>
  isLoadingDiff: boolean
  diffError: Nullable<string>
  selectedItem: Nullable<WorkbenchGitChangeItem>
  diffRows: WorkbenchUnifiedDiffRow[]
}

export const ChangesPanelFileDiffPreview = memo(function ChangesPanelFileDiffPreview({
  t,
  diffPreview,
  isLoadingDiff,
  diffError,
  selectedItem,
  diffRows,
}: ChangesPanelFileDiffPreviewProps): ReactElement {
  return (
    <section className={styles.gitDiffPreview}>
      <div className={styles.gitDiffHeader}>
        <Paragraph spacing="none" className={styles.gitDiffTitle}>
          {t('workbench.gitDiffPreview')}
        </Paragraph>
        {diffPreview ? (
          <Text className={styles.gitDiffMeta} tone="caption">
            {workbenchGitDiffScopeLabel(diffPreview.scope, t)}
          </Text>
        ) : null}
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
          <WorkbenchUnifiedDiffRows rows={diffRows} />
          {diffPreview.truncated ? (
            <Paragraph spacing="none" tone="muted" className={styles.gitDiffTruncated}>
              {t('workbench.gitDiffTruncated')}
            </Paragraph>
          ) : null}
        </div>
      )}
    </section>
  )
})
