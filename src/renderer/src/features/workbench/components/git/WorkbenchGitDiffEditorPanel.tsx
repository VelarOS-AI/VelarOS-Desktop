import { useEffect, useMemo, useState, type ReactElement } from 'react'
import { Result } from '@shared/result'
import type { SystemWorkspaceGitDiffResult } from '@shared/types'
import { FileTypeIcon, ScrollArea } from '@/components/ui'
import { useI18n } from '@/i18n'
import styles from '@/styles/features/workbench/WorkbenchPage.module.css'
import {
  buildWorkbenchUnifiedDiffRows,
  buildWorkbenchUntrackedPreviewDiff,
} from '@/features/workbench/models/git/workbenchGitDiffModel'
import type { WorkbenchGitChangeItem } from '@/features/workbench/models/git/workbenchGitModel'

interface WorkbenchGitDiffEditorPanelProps {
  sessionId: string
  projectRoot: string
  item: WorkbenchGitChangeItem
}

interface WorkbenchEditorDiffPreview {
  path: string
  scope: SystemWorkspaceGitDiffResult['scope'] | 'untracked'
  diff: string
  truncated: boolean
}

function diffScopeLabel(
  scope: WorkbenchEditorDiffPreview['scope'],
  t: ReturnType<typeof useI18n>['t']
): string {
  if (scope === 'commit') {
    return t('workbench.gitDiffCommit')
  }

  if (scope === 'staged') {
    return t('workbench.gitDiffStaged')
  }

  if (scope === 'untracked') {
    return t('workbench.gitDiffUntracked')
  }

  return t('workbench.gitDiffWorking')
}

export function WorkbenchGitDiffEditorPanel({
  sessionId,
  projectRoot,
  item,
}: WorkbenchGitDiffEditorPanelProps): ReactElement {
  const { t } = useI18n()
  const [preview, setPreview] = useState<WorkbenchEditorDiffPreview | null>(null)
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const diffRows = useMemo(
    () => buildWorkbenchUnifiedDiffRows(preview?.diff ?? '', 1200),
    [preview]
  )
  const changedLineCount = useMemo(
    () => diffRows.filter((row) => row.kind === 'addition' || row.kind === 'deletion').length,
    [diffRows]
  )

  useEffect(() => {
    let cancelled = false

    async function loadDiff(): Promise<void> {
      setIsLoading(true)
      setError(null)

      try {
        if (item.group === 'untracked') {
          const file = Result.unwrap(
            await window.api.readWorkbenchFile({
              projectRoot,
              path: item.path,
              maxChars: 80_000,
            })
          )

          if (!cancelled) {
            setPreview({
              path: item.path,
              scope: 'untracked',
              diff: buildWorkbenchUntrackedPreviewDiff(file.content),
              truncated: file.truncated,
            })
          }
          return
        }

        const result = Result.unwrap(
          await window.api.getWorkspaceGitDiff(sessionId, {
            path: item.path,
            staged: item.group === 'staged',
            maxChars: 80_000,
          })
        )

        if (!cancelled) {
          setPreview({
            path: item.path,
            scope: result.scope,
            diff: result.diff,
            truncated: result.truncated,
          })
        }
      } catch (loadError) {
        if (!cancelled) {
          setPreview(null)
          setError(loadError instanceof Error ? loadError.message : String(loadError))
        }
      } finally {
        if (!cancelled) {
          setIsLoading(false)
        }
      }
    }

    void loadDiff()
    return () => {
      cancelled = true
    }
  }, [item.group, item.path, projectRoot, sessionId])

  return (
    <section className={styles.diffViewerPanel}>
      <div className={styles.diffViewerToolbar}>
        <div className={styles.diffViewerFile}>
          <FileTypeIcon fileName={item.fileName} size={14} />
          <span>{preview ? diffScopeLabel(preview.scope, t) : t('workbench.gitDiffPreview')}</span>
          <strong title={item.path}>{item.path}</strong>
        </div>
        <div className={styles.diffViewerControls}>
          <span>{t('workbench.gitUnifiedViewer')}</span>
          <span>{t('workbench.gitDiffIgnoreWhitespace')}</span>
          <span>{t('workbench.gitDiffHighlightWords')}</span>
        </div>
        <p className={styles.diffViewerSummary}>
          {t('workbench.gitDiffChangeSummary', { count: changedLineCount })}
        </p>
      </div>
      <ScrollArea className={styles.diffEditorScroll} axis="both">
        {isLoading ? (
          <p className={styles.editorPlaceholder}>{t('workbench.gitDiffLoading')}</p>
        ) : error ? (
          <p className={styles.gitDiffEmpty}>{error}</p>
        ) : !preview?.diff ? (
          <p className={styles.gitDiffEmpty}>{t('workbench.gitDiffEmpty')}</p>
        ) : (
          <div className={styles.diffUnifiedRows} aria-label={t('workbench.gitDiffPreview')}>
            {diffRows.map((row) => (
              <div key={row.id} className={styles.diffUnifiedRow} data-kind={row.kind}>
                <span className={styles.diffUnifiedOldLine}>{row.oldLine ?? ''}</span>
                <span className={styles.diffUnifiedNewLine}>{row.newLine ?? ''}</span>
                <span className={styles.diffUnifiedMarker}>{row.marker}</span>
                <pre className={styles.diffUnifiedCode}>{row.text}</pre>
              </div>
            ))}
            {preview.truncated ? (
              <p className={styles.gitDiffTruncated}>{t('workbench.gitDiffTruncated')}</p>
            ) : null}
          </div>
        )}
      </ScrollArea>
    </section>
  )
}
