import { type ReactElement, useState } from 'react'
import {
  ArchiveIcon,
  ChartDonutIcon,
  ChartLineUpIcon,
  ChatCircleTextIcon,
  SealCheckIcon,
  ShieldCheckIcon,
  SignInIcon,
  SignOutIcon,
  TicketIcon,
  UserCircleIcon,
} from '@phosphor-icons/react'

import { AnchoredPopover } from '@velaros/ui/primitives/overlays/AnchoredPopover'

import { RedeemCodeDialog } from '@components/account/RedeemCodeDialog'
import type { PageId } from '@/config/pages.config'
import { useI18n } from '@/i18n'
import { useCloudAccount } from '@/runtime/account/CloudAccountContext'

import { CloudSignInDialog } from './CloudSignInDialog'
import { FeedbackDialog } from './FeedbackDialog'

import styles from '@/styles/components/shell/SidebarAccountMenu.module.css'

interface SidebarAccountMenuProps {
  readonly collapsed: boolean
  readonly activePageId: PageId
  readonly onNavigate: (page: PageId) => void
}

export function SidebarAccountMenu({
  collapsed,
  activePageId,
  onNavigate,
}: SidebarAccountMenuProps): ReactElement {
  const { t } = useI18n()
  const { state, signOut } = useCloudAccount()
  const [open, setOpen] = useState(false)
  const [feedbackOpen, setFeedbackOpen] = useState(false)
  const [redeemCodeOpen, setRedeemCodeOpen] = useState(false)
  const [signInOpen, setSignInOpen] = useState(false)
  const [openSupportAfterSignIn, setOpenSupportAfterSignIn] = useState(false)
  const snapshot = state.status === 'ready' ? state.snapshot : null
  const displayName = snapshot?.account.displayName ?? t('account.signedOutLabel')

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
            data-testid="sidebar-account-trigger"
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
        <button
          type="button"
          className={styles.profile}
          data-testid="sidebar-account-profile"
          data-active={activePageId === 'profile'}
          disabled={!snapshot}
          onClick={() => navigate('profile')}
        >
          <span className={styles.avatar} data-signed-in={!!snapshot}>
            {snapshot ? snapshot.account.initials : <UserCircleIcon size={18} />}
          </span>
          <div className={styles.profileText}>
            <div className={styles.profileName}>
              <strong>{displayName}</strong>
              {snapshot?.account.administrator ? (
                <span className={styles.administratorBadge}>
                  <ShieldCheckIcon size={12} weight="fill" />
                  {t('account.administratorAccount')}
                </span>
              ) : snapshot?.account.official ? (
                <span className={styles.officialBadge}>
                  <SealCheckIcon size={12} weight="fill" />
                  {t('account.officialAccount')}
                </span>
              ) : null}
            </div>
          </div>
        </button>

        <div className={styles.separator} />

        <nav className={styles.menu} aria-label={t('account.accountMenu')}>
          {!snapshot && (
            <button
              type="button"
              onClick={() => {
                setOpen(false)
                setOpenSupportAfterSignIn(false)
                setSignInOpen(true)
              }}
            >
              <SignInIcon size={17} />
              <span>{t('account.menuSignIn')}</span>
            </button>
          )}
          {!!snapshot && (
            <button
              type="button"
              onClick={() => {
                setOpen(false)
                setRedeemCodeOpen(true)
              }}
            >
              <TicketIcon size={17} />
              <span>{t('account.menuRedeemCode')}</span>
            </button>
          )}
          <button
            type="button"
            data-active={activePageId === 'usage'}
            onClick={() => navigate('usage')}
          >
            <ChartDonutIcon size={17} />
            <span>{t('account.menuUsage')}</span>
          </button>
          <button
            type="button"
            data-active={activePageId === 'token-usage'}
            onClick={() => navigate('token-usage')}
          >
            <ChartLineUpIcon size={17} />
            <span>{t('account.menuTokenUsage')}</span>
          </button>
          <button
            type="button"
            data-active={activePageId === 'archive'}
            onClick={() => navigate('archive')}
          >
            <ArchiveIcon size={17} />
            <span>{t('account.menuArchive')}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setOpen(false)
              if (snapshot) {
                setFeedbackOpen(true)
                return
              }
              setOpenSupportAfterSignIn(true)
              setSignInOpen(true)
            }}
          >
            <ChatCircleTextIcon size={17} />
            <span>{t('account.menuFeedback')}</span>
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
      <FeedbackDialog open={feedbackOpen} onOpenChange={setFeedbackOpen} />
      <RedeemCodeDialog open={redeemCodeOpen} onOpenChange={setRedeemCodeOpen} />
      <CloudSignInDialog
        open={signInOpen}
        onOpenChange={(nextOpen) => {
          setSignInOpen(nextOpen)
          if (!nextOpen) setOpenSupportAfterSignIn(false)
        }}
        onSignedIn={() => {
          if (!openSupportAfterSignIn) return
          setFeedbackOpen(true)
        }}
      />
    </div>
  )
}
