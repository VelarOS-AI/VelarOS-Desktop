import type { ReactElement } from 'react'
import {
  ChatCircleTextIcon,
  CodeIcon,
  GearSixIcon,
  PaletteIcon,
  SquaresFourIcon,
} from '@phosphor-icons/react'
import { Button, List, Stack } from '@velaros/ui-foundation'
import { useI18n } from '@/i18n'
import { StyleUtils } from '@utils/style/style.utils'
import styles from '@/styles/components/shell/Sidebar.module.css'
import type { SidebarNavigationControl } from './sidebarSessionList.shared'

const cx = StyleUtils.bindCx(styles)

interface SidebarNavigationProps {
  control: SidebarNavigationControl
}

export function SidebarNavigation({ control }: SidebarNavigationProps): ReactElement {
  const { t } = useI18n()
  const { activePageId, collapsed, showDevConsole, showComponentLibrary, onNavigate } = control
  const navItems = [
    { id: 'chat' as const, label: t('common.chat'), icon: ChatCircleTextIcon },
    { id: 'workbench' as const, label: t('common.workbench'), icon: CodeIcon },
    ...(showDevConsole
      ? [{ id: 'devConsole' as const, label: t('common.devConsole'), icon: SquaresFourIcon }]
      : []),
    ...(showComponentLibrary
      ? [
          {
            id: 'componentLibrary' as const,
            label: t('common.componentLibrary'),
            icon: PaletteIcon,
          },
        ]
      : []),
    { id: 'settings' as const, label: t('common.settings'), icon: GearSixIcon },
  ]

  return (
    <nav className={styles.navBlock} aria-label={t('sidebar.primaryNavigationAriaLabel')}>
      <Stack gap="xs">
        <List
          items={navItems}
          keyExtractor={(item) => item.id}
          wrapper="fragment"
          renderItem={(item) => {
            const isActive = activePageId === item.id

            return (
              <Button
                key={item.id}
                variant="ghost"
                className={cx('navItem', isActive ? 'active' : 'inactive', collapsed && 'collapsed')}
                onClick={() => {
                  onNavigate(item.id)
                }}
                title={collapsed ? item.label : undefined}
              >
                <item.icon size={16} weight={isActive ? 'fill' : 'regular'} />
                <p className={cx('navLabel', collapsed && 'hiddenLabel')}>{item.label}</p>
              </Button>
            )
          }}
        />
      </Stack>
    </nav>
  )
}
