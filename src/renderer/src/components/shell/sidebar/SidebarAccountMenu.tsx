import { type CSSProperties, type ReactElement, useEffect, useRef, useState } from 'react'
import { DesktopModSidebarAccountFooterSlots } from '@mods/rendererCatalog'
import { GlobalExternalAgentBridgeButton } from '@plugins/chatgpt/renderer/components/GlobalExternalAgentBridgeButton'
import {
  ArchiveIcon,
  ArrowClockwiseIcon,
  DownloadSimpleIcon,
  MapTrifoldIcon,
  PuzzlePieceIcon,
  ShieldCheckIcon,
  SignInIcon,
  SignOutIcon,
  UserCircleIcon,
} from '@phosphor-icons/react'
import { AnchoredPopover } from '@velaros-ai/ui/primitives/overlays/AnchoredPopover'
import { BubbleTooltip } from '@velaros-ai/ui/primitives/overlays/Tooltip'

import {
  dispatchOnboardingSidebarAccountMenuOpened,
  dispatchOnboardingSidebarPageSelected,
} from '@utils/onboarding/onboardingInteractionEvents'
import type { PageId } from '@/config/pages.config'
import { requestTourStart } from '@/features/onboarding/model/tourController'
import { NewUserTour } from '@/features/onboarding/tours/newUserTour'
import { useDesktopUpdate } from '@/hooks/app/useDesktopUpdate'
import { useI18n } from '@/i18n'
import { useCloudAccount } from '@/runtime/account/CloudAccountContext'

import { CloudSignInDialog } from './CloudSignInDialog'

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
  const { state, signIn, signInWithGoogle, signOut, openWebsitePage } = useCloudAccount()
  const desktopUpdate = useDesktopUpdate()
  const [open, setOpen] = useState(false)
  const [signInOpen, setSignInOpen] = useState(false)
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
      ? t(
          desktopUpdate.state.updatePolicy === 'required'
            ? 'sidebar.updateRequiredDownloadingLabel'
            : 'sidebar.updateDownloadingLabel'
        )
      : desktopUpdate.state.phase === 'error'
        ? t('sidebar.updateRetryLabel', { version: desktopUpdate.state.targetVersion ?? '' })
        : t(
            desktopUpdate.state.updatePolicy === 'required'
              ? 'sidebar.updateRequiredAvailableLabel'
              : 'sidebar.updateAvailableLabel',
            { version: desktopUpdate.state.targetVersion ?? '' }
          )
  const updateCanDownload =
    desktopUpdate.state.phase === 'available' || desktopUpdate.state.phase === 'error'

  const navigate = (page: PageId): void => {
    setOpen(false)
    onNavigate(page)
    dispatchOnboardingSidebarPageSelected(page)
  }

  const handleOpenChange = (nextOpen: boolean): void => {
    setOpen(nextOpen)
    if (nextOpen) dispatchOnboardingSidebarAccountMenuOpened()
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
        onOpenChange={handleOpenChange}
        side="top"
        // 面板比触发器窄，`start` 会让它贴着侧边栏左内边距、右边空一截（真机上看着是歪的）。
        // `center` 让它对齐触发器中线，也就是居中于侧边栏。
        align="center"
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
              {!!snapshot?.account.administrator && (
                <span className={styles.administratorBadge}>
                  <ShieldCheckIcon size={12} weight="fill" />
                  {t('account.administratorAccount')}
                </span>
              )}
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
                setSignInOpen(true)
              }}
            >
              <SignInIcon size={17} />
              <span>{t('account.menuSignIn')}</span>
            </button>
          )}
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
            data-tour-id="sidebar-account-mods"
            data-active={activePageId === 'mods'}
            onClick={() => navigate('mods')}
          >
            <PuzzlePieceIcon size={17} />
            <span>{t('account.menuMods')}</span>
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
      <DesktopModSidebarAccountFooterSlots />
      <GlobalExternalAgentBridgeButton />
      {updateVisible && (
        <BubbleTooltip content={updateLabel} ariaLabel={updateLabel} side="top" sideOffset={7}>
          <button
            type="button"
            className={styles.updateButton}
            data-phase={desktopUpdate.state.phase}
            data-tour-id="sidebar-desktop-update"
            aria-label={updateLabel}
            aria-disabled={!updateCanDownload}
            style={
              {
                '--desktop-update-progress': `${updatePercent}%`,
              } as CSSProperties
            }
            onClick={updateCanDownload ? desktopUpdate.download : undefined}
          >
            {desktopUpdate.state.phase === 'downloading' ? (
              <span className={styles.updateProgress} aria-hidden="true">
                <span className={styles.updateProgressRing} />
                <span className={styles.updateProgressValue}>{updatePercent}%</span>
              </span>
            ) : desktopUpdate.state.phase === 'error' ? (
              <ArrowClockwiseIcon size={16} weight="bold" />
            ) : (
              <DownloadSimpleIcon size={17} weight="bold" />
            )}
          </button>
        </BubbleTooltip>
      )}
      <CloudSignInDialog
        open={signInOpen}
        onOpenChange={setSignInOpen}
        signIn={signIn}
        signInWithGoogle={signInWithGoogle}
        openWebsitePage={openWebsitePage}
      />
    </div>
  )
}
