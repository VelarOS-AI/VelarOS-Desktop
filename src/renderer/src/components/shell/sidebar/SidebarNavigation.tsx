import type { ReactElement } from 'react'

import { StyleUtils } from '@velaros-ai/ui'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { List } from '@velaros-ai/ui/primitives/layout/List'
import { Stack } from '@velaros-ai/ui/primitives/layout/Stack'
import { optionalWhen } from '@velaros-ai/velaros/core'

import { useI18n } from '@/i18n/core/I18nContext'
import { dispatchOnboardingSidebarPageSelected } from '@/utils/onboardingInteractionEvents'

import {
  getSidebarSessionKeyboardItemId,
  type SidebarNavigationControl,
  SidebarSessionKeyboardItemAttribute,
} from './sidebarSessionList.shared'

import styles from '@/styles/components/shell/Sidebar.module.css'

const cx = StyleUtils.bindCx(styles)

interface SidebarNavigationProps {
  control: SidebarNavigationControl
}

export function SidebarNavigation({ control }: SidebarNavigationProps): ReactElement {
  const { t } = useI18n()
  const { activePageId, collapsed, pages, onNavigate } = control
  const navItems = pages.map((page) => ({
    id: page.id,
    label: t(page.labelKey),
    icon: page.icon,
  }))

  return (
    <nav
      className={styles.navBlock}
      aria-label={t('sidebar.primaryNavigationAriaLabel')}
      data-tour-id="sidebar-nav"
    >
      <Stack gap="xs">
        <List
          items={navItems}
          keyExtractor={(item) => item.id}
          wrapper="fragment"
          renderItem={(item) => {
            const isActive = activePageId === item.id

            return (
              <Button
                {...{
                  [SidebarSessionKeyboardItemAttribute]: getSidebarSessionKeyboardItemId(
                    'nav',
                    item.id
                  ),
                }}
                data-tour-id={`sidebar-nav-${item.id}`}
                key={item.id}
                variant="ghost"
                aria-current={isActive ? 'page' : undefined}
                className={cx(
                  'navItem',
                  isActive ? 'active' : 'inactive',
                  collapsed && 'collapsed'
                )}
                onClick={() => {
                  onNavigate(item.id)
                  dispatchOnboardingSidebarPageSelected(item.id)
                }}
                title={optionalWhen(collapsed, item.label)}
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
