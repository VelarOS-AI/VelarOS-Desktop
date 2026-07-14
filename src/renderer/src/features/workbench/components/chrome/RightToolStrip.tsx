import { ChatCircleTextIcon } from '@phosphor-icons/react'
import type { ReactElement } from 'react'

import { IconButton } from '@velaros/ui/primitives/buttons/IconButton'

import {
  type TopToolbarProps,
  WorkbenchTopTrailing,
} from '@/features/workbench/components/chrome/TopToolbar'
import { useI18n } from '@/i18n'

import styles from '@/styles/features/workbench/WorkbenchPage.module.css'

export type RightToolWindow = 'chat'

interface RightToolStripProps {
  activeTool: Nullable<RightToolWindow>
  topActions?: TopToolbarProps
  onToggleTool: (tool: RightToolWindow) => void
}

export function RightToolStrip({
  activeTool,
  topActions,
  onToggleTool,
}: RightToolStripProps): ReactElement {
  const { t } = useI18n()

  return (
    <div className={styles.rightToolStrip} aria-label={t('workbench.rightToolWindows')}>
      {!!topActions && (
        <div className={styles.rightToolActionGroup}>
          <WorkbenchTopTrailing {...topActions} placement="rail" />
        </div>
      )}
      <div className={styles.rightToolWindowGroup}>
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
          <ChatCircleTextIcon size={17} weight="duotone" />
          <span className={styles.rightToolButtonTooltip} aria-hidden="true">
            {t('workbench.aiChatToolWindow')}
          </span>
        </IconButton>
      </div>
    </div>
  )
}
