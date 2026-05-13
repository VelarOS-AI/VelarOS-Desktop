import type { ReactElement } from 'react'
import { ListBulletsIcon, SparkleIcon } from '@phosphor-icons/react'
import { IconButton } from '@velaros/ui-foundation'
import { useI18n } from '@/i18n'
import styles from '@/styles/features/workbench/WorkbenchPage.module.css'

export type RightToolWindow = 'outline' | 'actions'

interface RightToolStripProps {
  activeTool: RightToolWindow | null
  onToggleTool: (tool: RightToolWindow) => void
}

export function RightToolStrip({ activeTool, onToggleTool }: RightToolStripProps): ReactElement {
  const { t } = useI18n()

  return (
    <div className={styles.rightToolStrip} aria-label={t('workbench.rightToolWindows')}>
      <IconButton
        variant="ghost"
        size="icon-sm"
        label={t('workbench.editorOutline')}
        title={t('workbench.editorOutline')}
        className={`${styles.rightToolButton} ${
          activeTool === 'outline' ? styles.rightToolButtonActive : ''
        }`}
        aria-pressed={activeTool === 'outline'}
        onClick={() => onToggleTool('outline')}
      >
        <ListBulletsIcon size={15} />
      </IconButton>
      <IconButton
        variant="ghost"
        size="icon-sm"
        label={t('workbench.actionPanelTitle')}
        title={t('workbench.actionPanelTitle')}
        className={`${styles.rightToolButton} ${
          activeTool === 'actions' ? styles.rightToolButtonActive : ''
        }`}
        aria-pressed={activeTool === 'actions'}
        onClick={() => onToggleTool('actions')}
      >
        <SparkleIcon size={15} />
      </IconButton>
    </div>
  )
}
