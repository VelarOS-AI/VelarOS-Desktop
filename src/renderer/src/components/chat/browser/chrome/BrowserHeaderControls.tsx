import {
  type FormEvent,
  memo,
  type MouseEvent,
  type ReactElement,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  ArrowsClockwiseIcon,
  ArrowSquareOutIcon,
  BracketsCurlyIcon,
  CameraIcon,
  CaretDownIcon,
  DotsThreeIcon,
  FolderOpenIcon,
  HouseIcon,
  SignOutIcon,
} from '@phosphor-icons/react'

import type { BrowserPageNavigationAction } from '@velaros/core/types'
import { Button } from '@velaros/ui/primitives/buttons/Button'
import { IconButton } from '@velaros/ui/primitives/buttons/IconButton'
import { Text } from '@velaros/ui/primitives/display/Text'
import { Input } from '@velaros/ui/primitives/forms/Input'
import { Popover, PopoverAnchor, PopoverContent } from '@velaros/ui/primitives/overlays/Popover'

import { useSystemConfig } from '@hooks/app/provider/AppConfigProvider'
import type { BrowserPageStageController } from '@hooks/chat/browser/useBrowserPageStage'
import { useTimerScope } from '@hooks/generic'
import {
  formatBrowserAddressLabel,
  getBrowserSiteKey,
  normalizeBrowserWorkspaceUrls,
  resolveBrowserNavigationInput,
  resolveBrowserSearchOrNavigationInput,
} from '@utils/browser/browserAddress.utils'
import { StyleUtils } from '@utils/style/style.utils'
import { useI18n } from '@/i18n'

import { BrowserViewportModeButton } from './BrowserViewportModeButton'
import { shouldCollapseBrowserHeaderActions } from './browserViewportModes'

import styles from '@/styles/components/chat/browser/workspace/BrowserWorkspaceStage.module.css'

const cx = StyleUtils.bindCx(styles)
const EmptyBrowserSiteUrls: string[] = []

interface BrowserHeaderControlsProps {
  controller: BrowserPageStageController
  browserSiteUrls?: string[]
  isSwitchingBrowserSite?: boolean
  onSelectBrowserSite?: (url: string) => void
  onOpenBrowserHome?: () => Promise<void> | void
  onExitBrowserWorkspace?: () => Promise<void> | void
  artifactsPanelOpen?: boolean
  onToggleArtifactsPanel?: () => void
  userScriptsPanelOpen?: boolean
  onToggleUserScriptsPanel?: () => void
  persistentAction?: ReactNode
  collapsibleActions?: ReactNode
}

function BrowserHeaderControlsInner({
  controller,
  browserSiteUrls = EmptyBrowserSiteUrls,
  isSwitchingBrowserSite = false,
  onSelectBrowserSite,
  onOpenBrowserHome,
  onExitBrowserWorkspace,
  artifactsPanelOpen = false,
  onToggleArtifactsPanel,
  userScriptsPanelOpen = false,
  onToggleUserScriptsPanel,
  persistentAction,
  collapsibleActions: additionalCollapsibleActions,
}: BrowserHeaderControlsProps): ReactElement {
  const { t } = useI18n()
  const {
    browser: { config: browserConfig },
  } = useSystemConfig()
  const timers = useTimerScope('BrowserHeaderControls')
  const {
    browserContext,
    addressUrl,
    addressLabel,
    isCapturing,
    isExiting,
    isNavigating,
    pageState,
    navigate,
    captureScreenshot,
    exitBrowser,
  } = controller
  const addressInputRef = useRef<HTMLInputElement>(null)
  const toolbarRef = useRef<HTMLDivElement>(null)
  const [isAddressEditing, setIsAddressEditing] = useState(false)
  const [addressDraft, setAddressDraft] = useState(addressUrl ?? addressLabel)
  const [siteMenuOpen, setSiteMenuOpen] = useState(false)
  const [overflowMenuOpen, setOverflowMenuOpen] = useState(false)
  const [toolbarWidth, setToolbarWidth] = useState(0)
  const collapseActions = shouldCollapseBrowserHeaderActions(toolbarWidth)
  const controlsDisabled =
    !browserContext || isCapturing || isExiting || isNavigating || isSwitchingBrowserSite
  const fullAddress = addressUrl ?? addressLabel
  const displayAddress = addressLabel
  const addressInputValue = isAddressEditing ? addressDraft : displayAddress
  const externalUrl = resolveBrowserNavigationInput(addressUrl)
  const savedBrowserSiteUrls = useMemo(
    () => normalizeBrowserWorkspaceUrls(browserSiteUrls),
    [browserSiteUrls]
  )
  const activeSiteKey = getBrowserSiteKey(addressUrl)
  const switchableBrowserSiteUrls = useMemo(() => {
    if (!activeSiteKey) return savedBrowserSiteUrls

    return savedBrowserSiteUrls.filter((url) => getBrowserSiteKey(url) !== activeSiteKey)
  }, [activeSiteKey, savedBrowserSiteUrls])
  const canOpenSiteMenu =
    !!onSelectBrowserSite &&
    !!switchableBrowserSiteUrls.length &&
    !controlsDisabled &&
    !isSwitchingBrowserSite
  const canExitBrowserWorkspace = !!onExitBrowserWorkspace || !!browserContext

  useEffect(() => {
    if (!isAddressEditing) {
      setAddressDraft(fullAddress)
    }
  }, [fullAddress, isAddressEditing])

  useEffect(() => {
    const toolbar = toolbarRef.current
    if (!toolbar) return

    const updateToolbarWidth = (): void => {
      setToolbarWidth(Math.max(0, Math.round(toolbar.getBoundingClientRect().width)))
    }

    updateToolbarWidth()
    if (!window.ResizeObserver) {
      window.addEventListener('resize', updateToolbarWidth)
      return () => window.removeEventListener('resize', updateToolbarWidth)
    }

    const observer = new ResizeObserver(updateToolbarWidth)
    observer.observe(toolbar)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (!collapseActions) setOverflowMenuOpen(false)
  }, [collapseActions])

  const handleNavigate = useCallback(
    (action: BrowserPageNavigationAction): void => {
      void navigate(action)
    },
    [navigate]
  )

  const resetAddressDraft = useCallback((): void => {
    setAddressDraft(fullAddress)
    setIsAddressEditing(false)
  }, [fullAddress])

  const handleAddressSubmit = useCallback(
    (event: FormEvent<HTMLFormElement>): void => {
      event.preventDefault()

      if (controlsDisabled) {
        resetAddressDraft()
        return
      }

      const nextUrl = resolveBrowserSearchOrNavigationInput(addressDraft, {
        searchEngine: browserConfig.searchEngine,
      })
      if (!nextUrl) {
        resetAddressDraft()
        return
      }

      const currentUrl = resolveBrowserNavigationInput(addressUrl)
      setAddressDraft(nextUrl)
      setIsAddressEditing(false)
      setSiteMenuOpen(false)

      if (nextUrl !== currentUrl) {
        void navigate('goto', nextUrl)
      }
    },
    [
      addressDraft,
      addressUrl,
      browserConfig.searchEngine,
      controlsDisabled,
      navigate,
      resetAddressDraft,
    ]
  )

  const handleAddressFocus = useCallback((): void => {
    if (controlsDisabled) return

    setAddressDraft(fullAddress)
    setIsAddressEditing(true)
    timers.nextFrame(() => addressInputRef.current?.select(), {
      label: 'browser.address.select',
    })
  }, [controlsDisabled, fullAddress, timers])

  const handleOpenExternal = useCallback(
    (event: MouseEvent<HTMLButtonElement>): void => {
      event.preventDefault()
      event.stopPropagation()
      if (!externalUrl) return

      window.open(externalUrl, '_blank', 'noopener,noreferrer')
    },
    [externalUrl]
  )

  const handleSelectSavedSite = useCallback(
    (url: string): void => {
      setSiteMenuOpen(false)
      onSelectBrowserSite?.(url)
    },
    [onSelectBrowserSite]
  )

  const handleOpenHome = useCallback((): void => {
    if (controlsDisabled || !onOpenBrowserHome) return

    setSiteMenuOpen(false)
    void onOpenBrowserHome()
  }, [controlsDisabled, onOpenBrowserHome])

  const handleCaptureScreenshot = useCallback((): void => {
    void captureScreenshot()
  }, [captureScreenshot])

  const handleExitBrowserWorkspace = useCallback((): void => {
    setSiteMenuOpen(false)
    if (onExitBrowserWorkspace) {
      void onExitBrowserWorkspace()
      return
    }

    void exitBrowser()
  }, [exitBrowser, onExitBrowserWorkspace])

  return (
    <div
      ref={toolbarRef}
      className={styles.topBarChrome}
      data-tour-id="browser-toolbar"
      aria-label={t('browser.stageTitle')}
    >
      <div className={styles.navControls}>
        <IconButton
          variant="ghost"
          size="icon-sm"
          className={styles.navButton}
          title={t('browser.home')}
          label={t('browser.home')}
          disabled={controlsDisabled || !onOpenBrowserHome}
          onClick={handleOpenHome}
        >
          <HouseIcon className={styles.chromeIcon} />
        </IconButton>
        <IconButton
          variant="ghost"
          size="icon-sm"
          className={styles.navButton}
          title={t('browser.goBack')}
          label={t('browser.goBack')}
          disabled={controlsDisabled || !pageState.canGoBack}
          onClick={() => handleNavigate('back')}
        >
          <ArrowLeftIcon className={styles.chromeIcon} />
        </IconButton>
        <IconButton
          variant="ghost"
          size="icon-sm"
          className={styles.navButton}
          title={t('browser.goForward')}
          label={t('browser.goForward')}
          disabled={controlsDisabled || !pageState.canGoForward}
          onClick={() => handleNavigate('forward')}
        >
          <ArrowRightIcon className={styles.chromeIcon} />
        </IconButton>
        <IconButton
          variant="ghost"
          size="icon-sm"
          className={styles.navButton}
          title={t('browser.reload')}
          label={t('browser.reload')}
          disabled={controlsDisabled}
          onClick={() => handleNavigate('reload')}
        >
          <ArrowsClockwiseIcon className={styles.chromeIcon} />
        </IconButton>
      </div>

      <Popover open={siteMenuOpen} onOpenChange={setSiteMenuOpen}>
        <PopoverAnchor asChild>
          <form
            className={styles.addressForm}
            data-tour-id="browser-address"
            aria-label={t('browser.addressInput')}
            onSubmit={handleAddressSubmit}
            onBlur={(event) => {
              const nextFocused = event.relatedTarget
              if (nextFocused instanceof Node && event.currentTarget.contains(nextFocused)) return

              resetAddressDraft()
            }}
          >
            <Input
              ref={addressInputRef}
              variant="ghost"
              size="sm"
              className={styles.addressInput}
              value={addressInputValue}
              title={addressUrl ?? addressLabel}
              aria-label={t('browser.addressInput')}
              disabled={controlsDisabled}
              spellCheck={false}
              onFocus={handleAddressFocus}
              onChange={(event) => setAddressDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Escape') {
                  resetAddressDraft()
                  addressInputRef.current?.blur()
                }
              }}
            />

            <Button
              variant="ghost"
              size="icon-sm"
              className={styles.addressExternalButton}
              title={t('browser.openExternal')}
              aria-label={t('browser.openExternal')}
              disabled={!externalUrl || controlsDisabled}
              onPointerDown={(event) => {
                event.stopPropagation()
              }}
              onClick={handleOpenExternal}
            >
              <Text className={styles.addressExternalTooltip}>{t('browser.openExternal')}</Text>
              <ArrowSquareOutIcon className={styles.chromeIcon} />
            </Button>
            <span className={styles.addressMenuAnchor}>
              <IconButton
                variant="ghost"
                size="icon-sm"
                label={t('browser.switchAddress')}
                className={cx('addressSwitchButton', isSwitchingBrowserSite && 'pending')}
                title={t('browser.switchAddress')}
                aria-expanded={siteMenuOpen}
                aria-haspopup="listbox"
                data-state={siteMenuOpen ? 'open' : 'closed'}
                disabled={!canOpenSiteMenu}
                onPointerDown={(event) => {
                  if (!canOpenSiteMenu || event.button !== 0) return

                  event.preventDefault()
                  setSiteMenuOpen((open) => !open)
                }}
                onClick={(event) => {
                  if (!canOpenSiteMenu) return

                  event.preventDefault()
                  if (event.detail === 0) {
                    setSiteMenuOpen((open) => !open)
                  }
                }}
              >
                <CaretDownIcon className={styles.chromeIcon} />
              </IconButton>
            </span>
          </form>
        </PopoverAnchor>
        <PopoverContent
          className={styles.addressMenu}
          side="bottom"
          align="start"
          sideOffset={8}
          widthStrategy="anchor"
        >
          <div
            className={styles.addressMenuList}
            role="listbox"
            aria-label={t('browser.savedSites')}
          >
            {switchableBrowserSiteUrls.map((url) => (
              <Button
                key={url}
                variant="ghost"
                size="block"
                className={styles.addressMenuItem}
                disabled={isSwitchingBrowserSite}
                title={url}
                role="option"
                aria-selected={false}
                onClick={() => handleSelectSavedSite(url)}
              >
                <span className={styles.addressMenuItemText}>
                  <Text className={styles.addressMenuItemLabel}>
                    {formatBrowserAddressLabel(url, url)}
                  </Text>
                  <Text className={styles.addressMenuItemUrl}>{url}</Text>
                </span>
              </Button>
            ))}
          </div>
        </PopoverContent>
      </Popover>

      <div className={styles.chromeActions}>
        <BrowserViewportModeButton availableWidth={toolbarWidth} controller={controller} />
        {!collapseActions && (
          <>
            {!!onToggleArtifactsPanel && (
              <IconButton
                variant="ghost"
                size="icon-sm"
                label={t('browser.workspaceArtifacts')}
                className={cx('chromeActionButton', artifactsPanelOpen && 'pending')}
                title={t('browser.workspaceArtifacts')}
                aria-pressed={artifactsPanelOpen}
                disabled={!browserContext || isExiting}
                onClick={onToggleArtifactsPanel}
              >
                <FolderOpenIcon className={styles.chromeIcon} />
              </IconButton>
            )}
            {!!onToggleUserScriptsPanel && (
              <IconButton
                variant="ghost"
                size="icon-sm"
                label={t('browser.userScripts')}
                className={cx('chromeActionButton', userScriptsPanelOpen && 'pending')}
                title={t('browser.userScripts')}
                aria-pressed={userScriptsPanelOpen}
                disabled={!browserContext || isExiting}
                onClick={onToggleUserScriptsPanel}
              >
                <BracketsCurlyIcon className={styles.chromeIcon} />
              </IconButton>
            )}
            <IconButton
              variant="ghost"
              size="icon-sm"
              label={t('browser.captureScreenshot')}
              className={cx('chromeActionButton', isCapturing && 'pending')}
              title={t('browser.captureScreenshot')}
              disabled={!browserContext || isCapturing || isExiting || isNavigating}
              onClick={handleCaptureScreenshot}
            >
              <CameraIcon className={styles.chromeIcon} />
            </IconButton>
            {persistentAction}
            {additionalCollapsibleActions}
          </>
        )}
        {collapseActions && (
          <>
            <Popover open={overflowMenuOpen} onOpenChange={setOverflowMenuOpen}>
              <PopoverAnchor asChild>
                <IconButton
                  variant="ghost"
                  size="icon-sm"
                  label={t('browser.moreActions')}
                  className={styles.chromeActionButton}
                  title={t('browser.moreActions')}
                  aria-expanded={overflowMenuOpen}
                  aria-haspopup="menu"
                  onClick={() => setOverflowMenuOpen((current) => !current)}
                >
                  <DotsThreeIcon className={styles.chromeIcon} weight="bold" />
                </IconButton>
              </PopoverAnchor>
              <PopoverContent
                className={styles.browserActionsOverflowMenu}
                side="bottom"
                align="end"
                sideOffset={8}
                widthStrategy="adaptive"
              >
                <div
                  className={styles.browserActionsOverflowPalette}
                  role="menu"
                  aria-label={t('browser.moreActions')}
                  onClickCapture={(event) => {
                    if ((event.target as HTMLElement).closest('button')) setOverflowMenuOpen(false)
                  }}
                >
                  {!!onToggleArtifactsPanel && (
                    <IconButton
                      variant="ghost"
                      size="icon-sm"
                      label={t('browser.workspaceArtifacts')}
                      className={cx('chromeActionButton', artifactsPanelOpen && 'pending')}
                      title={t('browser.workspaceArtifacts')}
                      aria-pressed={artifactsPanelOpen}
                      disabled={!browserContext || isExiting}
                      role="menuitem"
                      onClick={onToggleArtifactsPanel}
                    >
                      <FolderOpenIcon className={styles.chromeIcon} />
                    </IconButton>
                  )}
                  {!!onToggleUserScriptsPanel && (
                    <IconButton
                      variant="ghost"
                      size="icon-sm"
                      label={t('browser.userScripts')}
                      className={cx('chromeActionButton', userScriptsPanelOpen && 'pending')}
                      title={t('browser.userScripts')}
                      aria-pressed={userScriptsPanelOpen}
                      disabled={!browserContext || isExiting}
                      role="menuitem"
                      onClick={onToggleUserScriptsPanel}
                    >
                      <BracketsCurlyIcon className={styles.chromeIcon} />
                    </IconButton>
                  )}
                  <IconButton
                    variant="ghost"
                    size="icon-sm"
                    label={t('browser.captureScreenshot')}
                    className={cx('chromeActionButton', isCapturing && 'pending')}
                    title={t('browser.captureScreenshot')}
                    disabled={!browserContext || isCapturing || isExiting || isNavigating}
                    role="menuitem"
                    onClick={handleCaptureScreenshot}
                  >
                    <CameraIcon className={styles.chromeIcon} />
                  </IconButton>
                  {additionalCollapsibleActions}
                </div>
              </PopoverContent>
            </Popover>
            {persistentAction}
          </>
        )}
        <IconButton
          variant="ghost"
          size="icon-sm"
          label={t('browser.exit')}
          className={cx('chromeActionButton', isExiting && 'pending')}
          title={t('browser.exit')}
          disabled={isExiting || !canExitBrowserWorkspace}
          onClick={handleExitBrowserWorkspace}
        >
          <SignOutIcon className={styles.chromeIcon} />
        </IconButton>
      </div>
    </div>
  )
}

export const BrowserHeaderControls = memo(BrowserHeaderControlsInner)
BrowserHeaderControls.displayName = 'BrowserHeaderControls'
