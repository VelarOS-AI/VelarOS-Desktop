import { FolderSimpleIcon } from '@phosphor-icons/react/dist/csr/FolderSimple'
import { MagnifyingGlassIcon } from '@phosphor-icons/react/dist/csr/MagnifyingGlass'
import { PlusIcon } from '@phosphor-icons/react/dist/csr/Plus'
import type { ReactElement } from 'react'

import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'
import { Text } from '@velaros-ai/ui/primitives/display/Text'
import { Inline } from '@velaros-ai/ui/primitives/layout/Inline'

import { useI18n } from '@/i18n/core/I18nContext'

import { getSidebarItemId, SidebarItemAttribute } from './sidebarSessionList.shared'

import styles from '@/styles/components/shell/Sidebar.module.css'

interface SidebarSessionHeaderProps {
  onStartNewFolder: () => void
  onStartNewChat: () => void
  onOpenSearch: () => void
  sessionsLabelId?: string
}

export function SidebarSessionHeader({
  onStartNewFolder,
  onStartNewChat,
  onOpenSearch,
  sessionsLabelId,
}: SidebarSessionHeaderProps): ReactElement {
  const { t } = useI18n()

  return (
    <Inline
      className={styles.sessionHeader}
      data-tour-id="sidebar-session-overview"
      justify="between"
    >
      <span className={styles.sessionHeaderTitle}>
        <Text id={sessionsLabelId} className={styles.sessionHeaderLabel}>
          {t('sidebar.sessions')}
        </Text>
      </span>
      <span className={styles.sessionHeaderActions}>
        <IconButton
          {...{
            [SidebarItemAttribute]: getSidebarItemId('session-action', 'search'),
          }}
          label={t('sidebar.sessionSearchAriaLabel')}
          data-tour-id="sidebar-session-search"
          size="icon-sm"
          className={styles.sessionNewButton}
          onClick={onOpenSearch}
        >
          <MagnifyingGlassIcon size={13} />
        </IconButton>
        <IconButton
          {...{
            [SidebarItemAttribute]: getSidebarItemId('session-action', 'new-folder'),
          }}
          label={t('sidebar.newFolder')}
          data-tour-id="sidebar-session-new-folder"
          size="icon-sm"
          className={styles.sessionNewButton}
          onClick={() => onStartNewFolder()}
        >
          <FolderSimpleIcon size={13} />
        </IconButton>
        <IconButton
          label={t('sidebar.newChat')}
          size="icon-sm"
          className={styles.sessionNewButton}
          onClick={() => onStartNewChat()}
        >
          <PlusIcon size={13} />
        </IconButton>
      </span>
    </Inline>
  )
}
