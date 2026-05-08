import type { ReactElement } from 'react'
import { ListBulletsIcon, SparkleIcon, WarningCircleIcon } from '@phosphor-icons/react'
import { useI18n } from '@/i18n'
import styles from '@/styles/features/workbench/WorkbenchPage.module.css'

export type WorkbenchRightToolWindow = 'outline' | 'problems' | 'actions'

interface WorkbenchRightToolStripProps {
  activeTool: WorkbenchRightToolWindow | null
  onToggleTool: (tool: WorkbenchRightToolWindow) => void
}

export function WorkbenchRightToolStrip({
  activeTool,
  onToggleTool,
}: WorkbenchRightToolStripProps): ReactElement {
  const { t } = useI18n()

  return (
    <div className={styles.rightToolStrip} aria-label={t('workbench.rightToolWindows')}>
      <button
        type="button"
        className={`${styles.rightToolButton} ${
          activeTool === 'outline' ? styles.rightToolButtonActive : ''
        }`}
        title={t('workbench.editorOutline')}
        aria-label={t('workbench.editorOutline')}
        aria-pressed={activeTool === 'outline'}
        onClick={() => onToggleTool('outline')}
      >
        <ListBulletsIcon size={15} />
      </button>
      <button
        type="button"
        className={`${styles.rightToolButton} ${
          activeTool === 'problems' ? styles.rightToolButtonActive : ''
        }`}
        title={t('workbench.editorProblems')}
        aria-label={t('workbench.editorProblems')}
        aria-pressed={activeTool === 'problems'}
        onClick={() => onToggleTool('problems')}
      >
        <WarningCircleIcon size={15} />
      </button>
      <button
        type="button"
        className={`${styles.rightToolButton} ${
          activeTool === 'actions' ? styles.rightToolButtonActive : ''
        }`}
        title={t('workbench.actionPanelTitle')}
        aria-label={t('workbench.actionPanelTitle')}
        aria-pressed={activeTool === 'actions'}
        onClick={() => onToggleTool('actions')}
      >
        <SparkleIcon size={15} />
      </button>
    </div>
  )
}
