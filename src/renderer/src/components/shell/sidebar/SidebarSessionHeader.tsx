import {
  FolderPlusIcon,
  KeyboardIcon,
  MagnifyingGlassIcon,
  PlusIcon,
} from '@phosphor-icons/react'
import type { ReactElement } from 'react'

import { IconButton } from '@velaros/ui/primitives/buttons/IconButton'
import { Text } from '@velaros/ui/primitives/display/Text'
import { Inline } from '@velaros/ui/primitives/layout/Inline'

import type { PageSessionKind } from '@/config/pages.config'
import { useI18n } from '@/i18n'

import styles from '@/styles/components/shell/Sidebar.module.css'

interface SidebarSessionHeaderProps {
  keyboardNavigationActive: boolean
  keyboardNavigationVisualActive?: boolean
  onStartNewSession: (kind?: PageSessionKind) => void
  onCreateFolder: () => void
  onOpenSearch: () => void
  onToggleKeyboardNavigation: () => void
  sessionsLabelId?: string
}

export function SidebarSessionHeader({
  keyboardNavigationActive,
  keyboardNavigationVisualActive = keyboardNavigationActive,
  onStartNewSession,
  onCreateFolder,
  onOpenSearch,
  onToggleKeyboardNavigation,
  sessionsLabelId,
}: SidebarSessionHeaderProps): ReactElement {
  const { t } = useI18n()

  const startNewSession = (): void => {
    onStartNewSession()
  }

  return (
    <Inline className={styles.sessionHeader} justify="between">
      <span className={styles.sessionHeaderTitle}>
        <Text id={sessionsLabelId} className={styles.sessionHeaderLabel}>
          {t('sidebar.sessions')}
        </Text>
      </span>
      <span className={styles.sessionHeaderActions}>
        <IconButton
          label={
            keyboardNavigationActive
              ? t('sidebar.sessionKeyboardNavigationDisable')
              : t('sidebar.sessionKeyboardNavigationEnable')
          }
          size="icon-sm"
          className={`${styles.sessionNewButton} ${
            keyboardNavigationVisualActive ? styles.sessionNewButtonActive : ''
          }`}
          aria-pressed={keyboardNavigationActive}
          onClick={onToggleKeyboardNavigation}
        >
          <KeyboardIcon
            size={13}
            className={
              optionalWhen(keyboardNavigationVisualActive, styles.sessionNewButtonActiveIcon)
            }
          />
        </IconButton>
        <IconButton
          label={t('sidebar.sessionSearchAriaLabel')}
          size="icon-sm"
          className={styles.sessionNewButton}
          onClick={onOpenSearch}
        >
          <MagnifyingGlassIcon size={13} />
        </IconButton>
        <IconButton
          label={t('sidebar.newFolder')}
          size="icon-sm"
          className={styles.sessionNewButton}
          onClick={onCreateFolder}
        >
          <FolderPlusIcon size={13} />
        </IconButton>
        <IconButton
          label={t('sidebar.newChat')}
          size="icon-sm"
          className={styles.sessionNewButton}
          onClick={() => startNewSession()}
        >
          <PlusIcon size={13} />
        </IconButton>
      </span>
    </Inline>
  )
}
