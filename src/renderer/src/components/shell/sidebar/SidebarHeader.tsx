import type { ReactElement } from 'react'
import { SidebarSimpleIcon } from '@phosphor-icons/react'
import { VelarSailMark } from '@/components/brand'
import { Button, IconButton, Inline } from '@/components/ui'
import { useI18n } from '@/i18n'
import { StyleUtils } from '@/utils/style/style.utils'
import styles from '@/styles/components/shell/Sidebar.module.css'
import type { SidebarHeaderControl } from './sidebarSessionList.shared'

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
        type="button"
        variant="ghost"
        size={collapsed ? 'icon-sm' : 'sm'}
        className={cx('brandButton', collapsed && 'collapsed')}
        onClick={collapsed ? onToggleSidebar : onNavigateChat}
        title={collapsed ? t('sidebar.expand') : t('common.chat')}
      >
        {collapsed ? (
          <VelarSailMark className={styles.collapsedBrandMark} motion="steady" size="tiny" />
        ) : (
          <p className={styles.brandTitle}>VelarOS</p>
        )}
      </Button>

      <IconButton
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
