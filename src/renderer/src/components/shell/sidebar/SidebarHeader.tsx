import { SidebarSimpleIcon } from '@phosphor-icons/react'
import type { ReactElement } from 'react'

import { Button } from '@velaros/ui/primitives/buttons/Button'
import { IconButton } from '@velaros/ui/primitives/buttons/IconButton'
import { Inline } from '@velaros/ui/primitives/layout/Inline'

import { VelarSailMark } from '@components/brand'
import { StyleUtils } from '@utils/style/style.utils'
import { useI18n } from '@/i18n'

import {
  getSidebarSessionKeyboardItemId,
  type SidebarHeaderControl,
  SidebarSessionKeyboardItemAttribute,
} from './sidebarSessionList.shared'

import styles from '@/styles/components/shell/Sidebar.module.css'

const cx = StyleUtils.bindCx(styles)

interface SidebarHeaderProps {
  control: SidebarHeaderControl
}

export function SidebarHeader({ control }: SidebarHeaderProps): ReactElement {
  const { t } = useI18n()
  const { collapsed, onToggleSidebar, onNavigateChat } = control

  return (
    <Inline className={styles.header} justify="between">
      <Button
        {...{
          [SidebarSessionKeyboardItemAttribute]: getSidebarSessionKeyboardItemId(
            'header',
            'brand'
          ),
        }}
        variant="ghost"
        size={collapsed ? 'icon-sm' : 'sm'}
        className={cx('brandButton', collapsed && 'collapsed')}
        onClick={collapsed ? onToggleSidebar : onNavigateChat}
        title={collapsed ? t('sidebar.expand') : t('common.chat')}
      >
        {collapsed ? (
          <VelarSailMark
            animated={false}
            className={styles.collapsedBrandMark}
            motion="steady"
            size="tiny"
          />
        ) : (
          <p className={styles.brandTitle}>VelarOS</p>
        )}
      </Button>

      <IconButton
        {...(!collapsed
          ? {
              [SidebarSessionKeyboardItemAttribute]: getSidebarSessionKeyboardItemId(
                'header',
                'collapse'
              ),
            }
          : {})}
        label={t('sidebar.collapse')}
        size="icon-sm"
        className={cx('toggleButton', collapsed && 'hidden')}
        onClick={onToggleSidebar}
      >
        <SidebarSimpleIcon size={16} />
      </IconButton>
    </Inline>
  )
}
