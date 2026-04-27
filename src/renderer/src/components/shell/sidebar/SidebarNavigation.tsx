import type { ReactElement } from 'react'
import { BugBeetleIcon, ChatCircleTextIcon, GearSixIcon } from '@phosphor-icons/react'
import { Button, List, Stack } from '@/components/ui'
import { useRendererPreferences } from '@/hooks/app/AppConfigProvider'
import { useI18n } from '@/i18n'
import { StyleUtils } from '@/utils/style.utils'
import styles from '@/styles/Sidebar.module.css'
import type { SidebarNavigationControl } from './sidebarSessionList.shared'

const cx = StyleUtils.bindCx(styles)

interface SidebarNavigationProps {
  control: SidebarNavigationControl
}

export function SidebarNavigation({ control }: SidebarNavigationProps): ReactElement {
  const { t } = useI18n()
  const { debugFeaturesEnabled } = useRendererPreferences()
  const { activePageId, collapsed, onNavigate } = control
  const navItems = [
    { id: 'chat' as const, label: t('common.chat'), icon: ChatCircleTextIcon },
    ...(import.meta.env.DEV && debugFeaturesEnabled
      ? [{ id: 'devConsole' as const, label: t('common.devConsole'), icon: BugBeetleIcon }]
      : []),
    { id: 'settings' as const, label: t('common.settings'), icon: GearSixIcon },
  ]

  return (
    <Stack className={styles.navBlock} gap="xs">
      <List
        items={navItems}
        keyExtractor={(item) => item.id}
        wrapper="fragment"
        renderItem={(item) => {
          const isActive = activePageId === item.id

          return (
            <Button
              key={item.id}
              type="button"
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
  )
}
