import { FolderSimpleIcon } from '@phosphor-icons/react/dist/csr/FolderSimple'
import { KeyboardIcon } from '@phosphor-icons/react/dist/csr/Keyboard'
import { MagnifyingGlassIcon } from '@phosphor-icons/react/dist/csr/MagnifyingGlass'
import { PlusIcon } from '@phosphor-icons/react/dist/csr/Plus'
import type { ReactElement } from 'react'

import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'
import { Text } from '@velaros-ai/ui/primitives/display/Text'
import { Inline } from '@velaros-ai/ui/primitives/layout/Inline'
import { optionalWhen } from '@velaros-ai/velaros/core'

import { useI18n } from '@/i18n/core/I18nContext'

import {
  getSidebarSessionKeyboardItemId,
  SidebarSessionKeyboardItemAttribute,
} from './sidebarSessionList.shared'

import styles from '@/styles/components/shell/Sidebar.module.css'

interface SidebarSessionHeaderProps {
  keyboardNavigationActive: boolean
  onStartNewFolder: () => void
  onStartNewChat: () => void
  onOpenSearch: () => void
  onToggleKeyboardNavigation: () => void
  sessionsLabelId?: string
}

export function SidebarSessionHeader({
  keyboardNavigationActive,
  onStartNewFolder,
  onStartNewChat,
  onOpenSearch,
  onToggleKeyboardNavigation,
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
          label={t('sidebar.newChat')}
          size="icon-sm"
          className={styles.sessionNewButton}
          onClick={() => onStartNewChat()}
        >
          <PlusIcon size={13} />
        </IconButton>
        <IconButton
          {...{
            [SidebarSessionKeyboardItemAttribute]: getSidebarSessionKeyboardItemId(
              'session-action',
              'keyboard'
            ),
          }}
          label={
            keyboardNavigationActive
              ? t('sidebar.sessionKeyboardNavigationDisable')
              : t('sidebar.sessionKeyboardNavigationEnable')
          }
          size="icon-sm"
          className={`${styles.sessionNewButton} ${
            keyboardNavigationActive ? styles.sessionNewButtonActive : ''
          }`}
          aria-pressed={keyboardNavigationActive}
          onClick={onToggleKeyboardNavigation}
        >
          <KeyboardIcon
            size={13}
            className={optionalWhen(keyboardNavigationActive, styles.sessionNewButtonActiveIcon)}
          />
        </IconButton>
        <IconButton
          {...{
            [SidebarSessionKeyboardItemAttribute]: getSidebarSessionKeyboardItemId(
              'session-action',
              'search'
            ),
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
            [SidebarSessionKeyboardItemAttribute]: getSidebarSessionKeyboardItemId(
              'session-action',
              'new-folder'
            ),
          }}
          label={t('sidebar.newFolder')}
          data-tour-id="sidebar-session-new-folder"
          size="icon-sm"
          className={styles.sessionNewButton}
          onClick={() => onStartNewFolder()}
        >
          <FolderSimpleIcon size={13} />
        </IconButton>
      </span>
    </Inline>
  )
}
