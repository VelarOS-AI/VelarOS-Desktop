import type { ReactElement } from 'react'

import {
  type TopToolbarProps,
  WorkbenchTopTrailing,
} from '@/features/workbench/components/chrome/TopToolbar'

import styles from '@/styles/features/workbench/WorkbenchPage.module.css'

export function WorkbenchTopBar(props: TopToolbarProps): ReactElement {
  return (
    <div className={styles.ideUnifiedTopBar}>
      <div className={styles.ideUnifiedTopSpacer} aria-hidden="true" />
      <div className={styles.ideUnifiedTopTrailing}>
        <WorkbenchTopTrailing {...props} />
      </div>
    </div>
  )
}
