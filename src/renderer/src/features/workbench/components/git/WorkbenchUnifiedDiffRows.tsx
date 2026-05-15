import { memo, type ReactElement } from 'react'

import type { WorkbenchUnifiedDiffRow } from '@/features/workbench/models/git/workbenchGitDiffModel'

import styles from '@/styles/features/workbench/WorkbenchPage.module.css'

interface WorkbenchUnifiedDiffRowsProps {
  rows: WorkbenchUnifiedDiffRow[]
  ariaLabel?: string
}

export const WorkbenchUnifiedDiffRows = memo(function WorkbenchUnifiedDiffRows({
  rows,
  ariaLabel,
}: WorkbenchUnifiedDiffRowsProps): ReactElement {
  return (
    <div className={styles.diffUnifiedRows} aria-label={ariaLabel}>
      {rows.map((row) => (
        <div key={row.id} className={styles.diffUnifiedRow} data-kind={row.kind}>
          <span className={styles.diffUnifiedOldLine}>{row.oldLine ?? ''}</span>
          <span className={styles.diffUnifiedNewLine}>{row.newLine ?? ''}</span>
          <span className={styles.diffUnifiedMarker}>{row.marker}</span>
          <pre className={styles.diffUnifiedCode}>{row.text}</pre>
        </div>
      ))}
    </div>
  )
})
