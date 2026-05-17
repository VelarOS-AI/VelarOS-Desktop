import { type ReactElement, useEffect, useMemo, useState } from 'react'

import { FileTypeIcon, Paragraph, ScrollArea, Text } from '@velaros/ui-foundation'

import { Result } from '@shared/result'
import type { SystemWorkspaceGitDiffResult } from '@shared/types'
import { useMonotonicAsyncRequest } from '@hooks/generic'
import { WorkbenchUnifiedDiffRows } from '@/features/workbench/components/git/WorkbenchUnifiedDiffRows'
import {
  buildWorkbenchUnifiedDiffRows,
  buildWorkbenchUntrackedPreviewDiff,
} from '@/features/workbench/models/git/workbenchGitDiffModel'
import {
  getWorkbenchGitChangeDisplayPath,
  type WorkbenchGitChangeItem,
} from '@/features/workbench/models/git/workbenchGitModel'
import { useI18n } from '@/i18n'
import { rendererIpc } from '@/ipc'

import styles from '@/styles/features/workbench/WorkbenchPage.module.css'

interface GitDiffEditorPanelProps {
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

export function GitDiffEditorPanel({
  sessionId,
  projectRoot,
  item,
}: GitDiffEditorPanelProps): ReactElement {
  const { t } = useI18n()
  const displayPath = getWorkbenchGitChangeDisplayPath(item)
  const [preview, setPreview] = useState<Nullable<WorkbenchEditorDiffPreview>>(null)
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<Nullable<string>>(null)
  const diffRows = useMemo(
    () => buildWorkbenchUnifiedDiffRows(preview?.diff ?? '', 1200),
    [preview]
  )
  const changedLineCount = useMemo(
    () => diffRows.filter((row) => row.kind === 'addition' || row.kind === 'deletion').length,
    [diffRows]
  )

  const { abandonInFlightRequests, completeIfActive, isActive, start } = useMonotonicAsyncRequest()

  useEffect(() => {
    const generation = start()

    async function loadDiff(): Promise<void> {
      setIsLoading(true)
      setError(null)

      try {
        if (item.group === 'untracked') {
          const file = Result.unwrap(
            await rendererIpc.workbench.readWorkbenchFile({
              projectRoot,
              path: item.path,
              maxChars: 80_000,
            })
          )

          if (!isActive(generation)) {
            return
          }

          setPreview({
            path: item.path,
            scope: 'untracked',
            diff: buildWorkbenchUntrackedPreviewDiff(file.content),
            truncated: file.truncated,
          })
          return
        }

        const result = Result.unwrap(
          await rendererIpc.workspace.getWorkspaceGitDiff(sessionId, {
            path: item.path,
            originalPath: item.originalPath,
            staged: item.group === 'staged',
            maxChars: 80_000,
          })
        )

        if (!isActive(generation)) {
          return
        }

        setPreview({
          path: item.path,
          scope: result.scope,
          diff: result.diff,
          truncated: result.truncated,
        })
      } catch (loadError) {
        if (!isActive(generation)) {
          return
        }

        setPreview(null)
        setError(loadError instanceof Error ? loadError.message : String(loadError))
      } finally {
        completeIfActive(generation, () => setIsLoading(false))
      }
    }

    void loadDiff()
    return () => {
      abandonInFlightRequests()
    }
  }, [
    abandonInFlightRequests,
    completeIfActive,
    isActive,
    item.group,
    item.originalPath,
    item.path,
    projectRoot,
    sessionId,
    start,
  ])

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
