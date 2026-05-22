import { FolderPlusIcon, MagnifyingGlassIcon, PlusIcon } from '@phosphor-icons/react'
import type { ReactElement } from 'react'

import { IconButton, Inline, Text } from '@velaros/ui-foundation'

import { type ChatSessionKind } from '@hooks/chat'
import { useI18n } from '@/i18n'

import styles from '@/styles/components/shell/Sidebar.module.css'

interface SidebarSessionHeaderProps {
  mode: ChatSessionKind
  onStartNewSession: () => void
  onCreateFolder: () => void
  onOpenSearch: () => void
  sessionsLabelId?: string
}

export function SidebarSessionHeader({
  mode,
  onStartNewSession,
  onCreateFolder,
  onOpenSearch,
  sessionsLabelId,
}: SidebarSessionHeaderProps): ReactElement {
  const { t } = useI18n()
  const isDevMode = mode === 'dev'

  return (
    <Inline className={styles.sessionHeader} justify="between">
      <span className={styles.sessionHeaderTitle}>
        <Text id={sessionsLabelId} className={styles.sessionHeaderLabel}>
          {t('sidebar.sessions')}
        </Text>
      </span>
      <span className={styles.sessionHeaderActions}>
        <IconButton
          label={t('sidebar.sessionSearchAriaLabel')}
          size="icon-sm"
          className={styles.sessionNewButton}
          onClick={onOpenSearch}
        >
          <MagnifyingGlassIcon size={14} weight="bold" />
        </IconButton>
        <IconButton
          label={t('sidebar.newFolder')}
          size="icon-sm"
          className={styles.sessionNewButton}
          onClick={onCreateFolder}
        >
          <FolderPlusIcon size={14} weight="bold" />
        </IconButton>
        <IconButton
          label={isDevMode ? t('sidebar.newDevSession') : t('sidebar.newChat')}
          size="icon-sm"
          className={styles.sessionNewButton}
          onClick={onStartNewSession}
        >
          <PlusIcon size={14} weight="bold" />
        </IconButton>
      </span>
    </Inline>
  )
}
