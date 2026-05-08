import type { ReactElement } from 'react'
import { useI18n } from '@/i18n'
import styles from '@/styles/features/workbench/WorkbenchPage.module.css'

interface WorkbenchStatusBarProps {
  selectedFilePath: string | null
  cursorPosition: {
    line: number
    column: number
  }
  hasUnsavedChanges: boolean
  isSavingFile: boolean
  openFileCount: number
  commandStatusLabel: string
}

export function WorkbenchStatusBar({
  selectedFilePath,
  cursorPosition,
  hasUnsavedChanges,
  isSavingFile,
  openFileCount,
  commandStatusLabel,
}: WorkbenchStatusBarProps): ReactElement {
  const { t } = useI18n()

  return (
    <footer className={styles.statusBar}>
      <span className={styles.statusBarItem}>
        {selectedFilePath ?? t('workbench.noFileSelected')}
      </span>
      <span className={styles.statusBarItem}>{t('workbench.cursorPosition', cursorPosition)}</span>
      {selectedFilePath ? (
        <span className={styles.statusBarItem}>
          {isSavingFile
            ? t('workbench.saving')
            : hasUnsavedChanges
              ? t('workbench.unsaved')
              : t('workbench.saved')}
        </span>
      ) : null}
      <span className={styles.statusBarSpacer} />
      <span className={styles.statusBarItem}>
        {t('workbench.openFileCount', { count: openFileCount })}
      </span>
      <span className={styles.statusBarItem}>{commandStatusLabel}</span>
    </footer>
  )
}
