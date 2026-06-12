import { ListBulletsIcon, SparkleIcon } from '@phosphor-icons/react'
import type { ReactElement } from 'react'

import { IconButton } from '@velaros/ui/primitives/buttons/IconButton'

import { useI18n } from '@/i18n'

import styles from '@/styles/features/workbench/WorkbenchPage.module.css'

export type RightToolWindow = 'outline' | 'chat'

interface RightToolStripProps {
  activeTool: Nullable<RightToolWindow>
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
        label={t('workbench.aiChatToolWindow')}
        title={t('workbench.aiChatToolWindow')}
        className={`${styles.rightToolButton} ${
          activeTool === 'chat' ? styles.rightToolButtonActive : ''
        }`}
        aria-pressed={activeTool === 'chat'}
        onClick={() => onToggleTool('chat')}
      >
        <SparkleIcon size={15} />
      </IconButton>
    </div>
  )
}
