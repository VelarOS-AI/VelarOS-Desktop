import { SidebarSimpleIcon } from '@phosphor-icons/react/dist/csr/SidebarSimple'
import type { ReactElement } from 'react'

import { StyleUtils } from '@velaros-ai/ui'
import { VelarSailMark } from '@velaros-ai/ui/conversation'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'
import { Inline } from '@velaros-ai/ui/primitives/layout/Inline'

import { useDesktopUpdateState } from '@/hooks/app/useDesktopUpdate'
import { useI18n } from '@/i18n/core/I18nContext'

import { resolveSidebarEditionLabel, type SidebarEditionLabel } from './sidebarEditionLabel.pure'
import {
  getSidebarItemId,
  type SidebarHeaderControl,
  SidebarItemAttribute,
} from './sidebarSessionList.shared'

import styles from '@/styles/components/shell/Sidebar.module.css'

const cx = StyleUtils.bindCx(styles)

interface SidebarHeaderProps {
  control: SidebarHeaderControl
}

function SidebarBrandTitle({ edition }: { edition: Nullable<SidebarEditionLabel> }): ReactElement {
  return (
    <span className={styles.brandLockup}>
      <span className={styles.brandTitle}>VelarOS Desktop</span>
      {!!edition && <span className={styles.brandEdition}>{edition}</span>}
    </span>
  )
}

export function SidebarHeader({ control }: SidebarHeaderProps): ReactElement {
  const { t } = useI18n()
  const { collapsed, onToggleSidebar } = control
  const desktopUpdate = useDesktopUpdateState()
  const edition = resolveSidebarEditionLabel(import.meta.env.DEV, desktopUpdate.channel)

  return (
    <Inline className={styles.header} justify="between">
      {collapsed ? (
        <Button
          {...{
            [SidebarItemAttribute]: getSidebarItemId('header', 'brand'),
          }}
          variant="ghost"
          size="icon-sm"
          className={cx('brandButton', 'collapsed')}
          onClick={onToggleSidebar}
          title={t('sidebar.expand')}
        >
          <VelarSailMark
            animated={false}
            className={styles.collapsedBrandMark}
            motion="steady"
            size="tiny"
          />
        </Button>
      ) : (
        <div className={styles.brandDisplay}>
          <SidebarBrandTitle edition={edition} />
        </div>
      )}

      <IconButton
        {...{
          [SidebarItemAttribute]: getSidebarItemId('header', 'collapse'),
        }}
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
