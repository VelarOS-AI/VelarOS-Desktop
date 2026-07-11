import { useState, type ReactElement } from 'react'
import { ChartDonutIcon, GearSixIcon, SignOutIcon, UserCircleIcon } from '@phosphor-icons/react'

import type { PageId } from '@/config/pages.config'
import { useI18n } from '@/i18n'
import { useCloudAccount } from '@/runtime/account/CloudAccountContext'

import { AnchoredPopover } from '@velaros/ui/primitives/overlays/AnchoredPopover'

import styles from '@/styles/components/shell/SidebarAccountMenu.module.css'

interface SidebarAccountMenuProps {
  readonly collapsed: boolean
  readonly onNavigate: (page: PageId) => void
}

export function SidebarAccountMenu({
  collapsed,
  onNavigate,
}: SidebarAccountMenuProps): ReactElement {
  const { t } = useI18n()
  const { state, signOut } = useCloudAccount()
  const [open, setOpen] = useState(false)
  const snapshot = state.status === 'ready' ? state.snapshot : null
  const displayName = snapshot?.account.displayName ?? t('account.signedOutLabel')
  const secondaryLabel = snapshot?.account.email ?? t('account.connectingHint')

  const navigate = (page: PageId): void => {
    setOpen(false)
    onNavigate(page)
  }

  return (
    <div className={styles.footer} data-collapsed={collapsed}>
      <AnchoredPopover
        open={open}
        onOpenChange={setOpen}
        side="top"
        align="start"
        sideOffset={8}
        className={styles.popover}
        anchorClassName={styles.anchor}
        anchor={({ getAnchorProps }) => (
          <button
            type="button"
            className={styles.trigger}
            aria-label={t('account.accountMenu')}
            title={collapsed ? displayName : undefined}
            {...getAnchorProps<HTMLButtonElement>()}
          >
            <span className={styles.avatar} data-signed-in={!!snapshot}>
              {snapshot ? snapshot.account.initials : <UserCircleIcon size={18} />}
            </span>
            {!collapsed && <span className={styles.triggerLabel}>{displayName}</span>}
          </button>
        )}
      >
        <div className={styles.profile}>
          <span className={styles.avatar} data-signed-in={!!snapshot}>
            {snapshot ? snapshot.account.initials : <UserCircleIcon size={18} />}
          </span>
          <div className={styles.profileText}>
            <strong>{displayName}</strong>
            <span>{secondaryLabel}</span>
          </div>
        </div>

        <div className={styles.separator} />

        <nav className={styles.menu} aria-label={t('account.accountMenu')}>
          <button type="button" onClick={() => navigate('usage')}>
            <ChartDonutIcon size={17} />
            <span>{t('account.menuUsage')}</span>
          </button>
          <button type="button" onClick={() => navigate('settings')}>
            <GearSixIcon size={17} />
            <span>{t('account.menuSettings')}</span>
          </button>
          {!!snapshot && (
            <button
              type="button"
              className={styles.signOut}
              onClick={() => {
                setOpen(false)
                void signOut()
              }}
            >
              <SignOutIcon size={17} />
              <span>{t('account.menuSignOut')}</span>
            </button>
          )}
        </nav>
      </AnchoredPopover>
    </div>
  )
}
