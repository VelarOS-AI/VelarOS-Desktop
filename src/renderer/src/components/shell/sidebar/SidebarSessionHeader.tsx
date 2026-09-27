import { FolderSimpleIcon, KeyboardIcon, MagnifyingGlassIcon } from '@phosphor-icons/react'
import type { ReactElement } from 'react'

import { optionalWhen } from '@velaros-ai/core'
import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'
import { Text } from '@velaros-ai/ui/primitives/display/Text'
import { Inline } from '@velaros-ai/ui/primitives/layout/Inline'

import { useI18n } from '@/i18n'
import { dispatchOnboardingSidebarDemoFolderCreated } from '@/utils/onboarding/onboardingInteractionEvents'

import {
  getSidebarSessionKeyboardItemId,
  SidebarSessionKeyboardItemAttribute,
} from './sidebarSessionList.shared'

import styles from '@/styles/components/shell/Sidebar.module.css'

interface SidebarSessionHeaderProps {
  keyboardNavigationActive: boolean
  keyboardNavigationVisualActive?: boolean
  onStartNewFolder: () => string
  onOpenSearch: () => void
  onToggleKeyboardNavigation: () => void
  sessionsLabelId?: string
}

export function SidebarSessionHeader({
  keyboardNavigationActive,
  keyboardNavigationVisualActive = keyboardNavigationActive,
  onStartNewFolder,
  onOpenSearch,
  onToggleKeyboardNavigation,
  sessionsLabelId,
}: SidebarSessionHeaderProps): ReactElement {
  const { t } = useI18n()

  const startNewFolder = (): void => {
    const folderId = onStartNewFolder()
    if (document.documentElement.dataset.tourStep === 'sidebar-session-new-folder')
      dispatchOnboardingSidebarDemoFolderCreated(folderId)
  }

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
            keyboardNavigationVisualActive ? styles.sessionNewButtonActive : ''
          }`}
          aria-pressed={keyboardNavigationActive}
          onClick={onToggleKeyboardNavigation}
        >
          <KeyboardIcon
            size={13}
            className={optionalWhen(
              keyboardNavigationVisualActive,
              styles.sessionNewButtonActiveIcon
            )}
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
          onClick={() => startNewFolder()}
        >
          <FolderSimpleIcon size={13} />
        </IconButton>
      </span>
    </Inline>
  )
}
