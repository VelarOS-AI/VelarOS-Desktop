import type { ReactElement } from 'react'
import { PlusIcon } from '@phosphor-icons/react'
import { IconButton, Inline } from '@/components/ui'
import { useI18n } from '@/i18n'
import styles from '@/styles/Sidebar.module.css'

interface SidebarSessionHeaderProps {
  onStartNewChat: () => void
}

export function SidebarSessionHeader({ onStartNewChat }: SidebarSessionHeaderProps): ReactElement {
  const { t } = useI18n()

  return (
    <Inline className={styles.sessionHeader} justify="between">
      <p className={styles.sessionHeaderLabel}>{t('sidebar.sessions')}</p>
      <IconButton
        label={t('sidebar.newChat')}
        size="icon-sm"
        className={styles.sessionNewButton}
        onClick={onStartNewChat}
      >
        <PlusIcon size={14} weight="bold" />
      </IconButton>
    </Inline>
  )
}
