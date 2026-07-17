import { type CSSProperties, type ReactElement, useEffect, useRef, useState } from 'react'
import {
  ArchiveIcon,
  ArrowClockwiseIcon,
  ChartDonutIcon,
  ChartLineUpIcon,
  ChatCircleTextIcon,
  DownloadSimpleIcon,
  MapTrifoldIcon,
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
import { NewUserTour, requestTourStart } from '@/features/onboarding'
import { useDesktopUpdate } from '@/hooks/app/useDesktopUpdate'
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
  const desktopUpdate = useDesktopUpdate()
  const [open, setOpen] = useState(false)
  const [feedbackOpen, setFeedbackOpen] = useState(false)
  const [redeemCodeOpen, setRedeemCodeOpen] = useState(false)
  const [signInOpen, setSignInOpen] = useState(false)
  const [openSupportAfterSignIn, setOpenSupportAfterSignIn] = useState(false)
  const archiveTourMenuOpenRef = useRef(false)
  const snapshot = state.status === 'ready' ? state.snapshot : null
  const displayName = snapshot?.account.displayName ?? t('account.signedOutLabel')
  const updatePercent = Math.round(desktopUpdate.state.percent ?? 0)
  const updateVisible =
    desktopUpdate.state.phase === 'available' ||
    desktopUpdate.state.phase === 'downloading' ||
    (desktopUpdate.state.phase === 'error' && !!desktopUpdate.state.targetVersion)
  const updateLabel =
    desktopUpdate.state.phase === 'downloading'
      ? t('sidebar.updateDownloadingLabel', { percent: updatePercent })
      : desktopUpdate.state.phase === 'error'
        ? t('sidebar.updateRetryLabel', { version: desktopUpdate.state.targetVersion ?? '' })
        : t('sidebar.updateAvailableLabel', { version: desktopUpdate.state.targetVersion ?? '' })

  const navigate = (page: PageId): void => {
    setOpen(false)
    onNavigate(page)
  }

  useEffect(() => {
    const syncTourMenu = (): void => {
      const tourStep = document.documentElement.dataset.tourStep
      if (tourStep === 'sidebar-archive-entry') {
        archiveTourMenuOpenRef.current = true
        return
      }
      if (!archiveTourMenuOpenRef.current) return

      archiveTourMenuOpenRef.current = false
      setOpen(false)
    }
    const observer = new MutationObserver(syncTourMenu)
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-tour-step'],
    })
    return () => observer.disconnect()
  }, [])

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
            data-tour-id="sidebar-account"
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
            data-tour-id="sidebar-account-archive"
            data-active={activePageId === 'archive'}
            onClick={() => navigate('archive')}
          >
            <ArchiveIcon size={17} />
            <span>{t('account.menuArchive')}</span>
          </button>
          <button
            type="button"
            data-tour-id="sidebar-account-tour"
            onClick={() => {
              setOpen(false)
              requestTourStart(NewUserTour.id)
            }}
          >
            <MapTrifoldIcon size={17} />
            <span>{t('account.menuTour')}</span>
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
      {updateVisible && (
        <button
          type="button"
          className={styles.updateButton}
          data-phase={desktopUpdate.state.phase}
          aria-label={updateLabel}
          title={updateLabel}
          disabled={desktopUpdate.state.phase === 'downloading'}
          style={
            {
              '--desktop-update-progress': `${updatePercent * 3.6}deg`,
            } as CSSProperties
          }
          onClick={desktopUpdate.download}
        >
          {desktopUpdate.state.phase === 'downloading' ? (
            <span className={styles.updateProgress}>{updatePercent}</span>
          ) : desktopUpdate.state.phase === 'error' ? (
            <ArrowClockwiseIcon size={16} weight="bold" />
          ) : (
            <DownloadSimpleIcon size={17} weight="bold" />
          )}
        </button>
      )}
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
