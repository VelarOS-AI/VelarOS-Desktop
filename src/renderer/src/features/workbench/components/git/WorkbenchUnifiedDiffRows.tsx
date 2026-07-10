import { Fragment, memo, type ReactElement } from 'react'

import type { WorkbenchUnifiedDiffRow } from '@/features/workbench/models/git/workbenchGitDiffModel'

import styles from '@/styles/features/workbench/WorkbenchPage.module.css'

interface WorkbenchUnifiedDiffRowsProps {
  rows: WorkbenchUnifiedDiffRow[]
  ariaLabel?: string
}

function isChangeKind(row: WorkbenchUnifiedDiffRow | undefined): boolean {
  return row?.kind === 'addition' || row?.kind === 'deletion'
}

function renderCode(row: WorkbenchUnifiedDiffRow): ReactElement {
  if (!row.segments?.length) return <pre className={styles.diffUnifiedCode}>{row.text}</pre>

  return (
    <pre className={styles.diffUnifiedCode}>
      {row.segments.map((segment, index) => (
        <Fragment key={index}>
          {segment.changed ? (
            <span className={styles.diffUnifiedWord}>{segment.text}</span>
          ) : (
            segment.text
          )}
        </Fragment>
      ))}
    </pre>
  )
}

export const WorkbenchUnifiedDiffRows = memo(function WorkbenchUnifiedDiffRows({
  rows,
  ariaLabel,
}: WorkbenchUnifiedDiffRowsProps): ReactElement {
  return (
    <div className={styles.diffUnifiedRows} aria-label={ariaLabel}>
      {rows.map((row, index) => (
        <div
          key={row.id}
          className={styles.diffUnifiedRow}
          data-kind={row.kind}
          data-change-start={isChangeKind(row) && !isChangeKind(rows[index - 1]) ? 'true' : undefined}
        >
          <span className={styles.diffUnifiedOldLine}>{row.oldLine ?? ''}</span>
          <span className={styles.diffUnifiedNewLine}>{row.newLine ?? ''}</span>
          <span className={styles.diffUnifiedMarker}>{row.marker}</span>
          {renderCode(row)}
        </div>
      ))}
    </div>
  )
})
