import type { ReactElement } from 'react'
import { PlusIcon } from '@phosphor-icons/react'
import { IconButton, Inline } from '@/components/ui'
import type { ChatSessionKind } from '@/hooks/chat'
import { useI18n } from '@/i18n'
import styles from '@/styles/components/shell/Sidebar.module.css'

interface SidebarSessionHeaderProps {
  mode: ChatSessionKind
  onStartNewSession: () => void
}

export function SidebarSessionHeader({
  mode,
  onStartNewSession,
}: SidebarSessionHeaderProps): ReactElement {
  const { t } = useI18n()
  const isDevMode = mode === 'dev'

  return (
    <Inline className={styles.sessionHeader} justify="between">
      <span className={styles.sessionHeaderTitle}>
        <p className={styles.sessionHeaderLabel}>{t('sidebar.sessions')}</p>
      </span>
      <IconButton
        label={isDevMode ? t('sidebar.newDevSession') : t('sidebar.newChat')}
        size="icon-sm"
        className={styles.sessionNewButton}
        onClick={onStartNewSession}
      >
        <PlusIcon size={14} weight="bold" />
      </IconButton>
    </Inline>
  )
}
