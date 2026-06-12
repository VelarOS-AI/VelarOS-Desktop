import { type ReactElement, useMemo } from 'react'

import { FileTypeIcon } from '@velaros/ui/primitives/display/FileTypeIcon'
import { Paragraph } from '@velaros/ui/primitives/display/Paragraph'
import { Text } from '@velaros/ui/primitives/display/Text'
import { ScrollArea } from '@velaros/ui/primitives/layout/ScrollArea'

import { WorkbenchUnifiedDiffRows } from '@/features/workbench/components/git/WorkbenchUnifiedDiffRows'
import { useWorkbenchGitDiffPreview, type WorkbenchEditorDiffPreview } from '@/features/workbench/hooks/useWorkbenchGitDiffPreview'
import { buildWorkbenchUnifiedDiffRows } from '@/features/workbench/models/git/workbenchGitDiffModel'
import {
  getWorkbenchGitChangeDisplayPath,
  type WorkbenchGitChangeItem,
} from '@/features/workbench/models/git/workbenchGitModel'
import { useI18n } from '@/i18n'

import styles from '@/styles/features/workbench/WorkbenchPage.module.css'

interface GitDiffEditorPanelProps {
  sessionId: string
  projectRoot: string
  item: WorkbenchGitChangeItem
}

function diffScopeLabel(
  scope: WorkbenchEditorDiffPreview['scope'],
  t: ReturnType<typeof useI18n>['t']
): string {
  switch (scope) {
    case 'commit':
      return t('workbench.gitDiffCommit')
    case 'staged':
      return t('workbench.gitDiffStaged')
    case 'untracked':
      return t('workbench.gitDiffUntracked')
    default:
      return t('workbench.gitDiffWorking')
  }
}

export function GitDiffEditorPanel({
  sessionId,
  projectRoot,
  item,
}: GitDiffEditorPanelProps): ReactElement {
  const { t } = useI18n()
  const displayPath = getWorkbenchGitChangeDisplayPath(item)
  const { preview, isLoading, error } = useWorkbenchGitDiffPreview({ item, projectRoot, sessionId })
  const diffRows = useMemo(
    () => buildWorkbenchUnifiedDiffRows(preview?.diff ?? '', 1200),
    [preview]
  )
  const changedLineCount = useMemo(
    () => diffRows.filter((row) => row.kind === 'addition' || row.kind === 'deletion').length,
    [diffRows]
  )
  return (
    <section className={styles.diffViewerPanel}>
      <div className={styles.diffViewerToolbar}>
        <div className={styles.diffViewerFile}>
          <FileTypeIcon fileName={item.fileName} size={14} />
          <Text truncate>
            {preview ? diffScopeLabel(preview.scope, t) : t('workbench.gitDiffPreview')}
          </Text>
          <strong title={displayPath}>{displayPath}</strong>
        </div>
        <div className={styles.diffViewerControls}>
          <Text tone="caption">{t('workbench.gitUnifiedViewer')}</Text>
          <Text tone="caption">{t('workbench.gitDiffIgnoreWhitespace')}</Text>
          <Text tone="caption">{t('workbench.gitDiffHighlightWords')}</Text>
        </div>
        <Paragraph spacing="none" className={styles.diffViewerSummary}>
          {t('workbench.gitDiffChangeSummary', { count: changedLineCount })}
        </Paragraph>
      </div>
      <ScrollArea className={styles.diffEditorScroll} axis="both">
        {isLoading ? (
          <Paragraph spacing="none" className={styles.editorPlaceholder}>
            {t('workbench.gitDiffLoading')}
          </Paragraph>
        ) : error ? (
          <Paragraph spacing="none" tone="muted" className={styles.gitDiffEmpty}>
            {error}
          </Paragraph>
        ) : !preview?.diff ? (
          <Paragraph spacing="none" tone="muted" className={styles.gitDiffEmpty}>
            {t('workbench.gitDiffEmpty')}
          </Paragraph>
        ) : (
          <>
            <WorkbenchUnifiedDiffRows rows={diffRows} ariaLabel={t('workbench.gitDiffPreview')} />
            {preview.truncated ? (
              <Paragraph spacing="none" tone="muted" className={styles.gitDiffTruncated}>
                {t('workbench.gitDiffTruncated')}
              </Paragraph>
            ) : null}
          </>
        )}
      </ScrollArea>
    </section>
  )
}
