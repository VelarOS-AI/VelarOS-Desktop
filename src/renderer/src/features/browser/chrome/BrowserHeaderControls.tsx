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
import { ArrowLeftIcon } from '@phosphor-icons/react/dist/csr/ArrowLeft'
import { ArrowRightIcon } from '@phosphor-icons/react/dist/csr/ArrowRight'
import { ArrowsClockwiseIcon } from '@phosphor-icons/react/dist/csr/ArrowsClockwise'
import { ArrowSquareOutIcon } from '@phosphor-icons/react/dist/csr/ArrowSquareOut'
import { BracketsCurlyIcon } from '@phosphor-icons/react/dist/csr/BracketsCurly'
import { CameraIcon } from '@phosphor-icons/react/dist/csr/Camera'
import { CaretDownIcon } from '@phosphor-icons/react/dist/csr/CaretDown'
import { DotsThreeIcon } from '@phosphor-icons/react/dist/csr/DotsThree'
import { FolderOpenIcon } from '@phosphor-icons/react/dist/csr/FolderOpen'
import { HouseIcon } from '@phosphor-icons/react/dist/csr/House'

import type { BrowserPageNavigationAction } from '@velaros-ai/capabilities/browser/contracts'
import { StyleUtils } from '@velaros-ai/ui'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'
import { Text } from '@velaros-ai/ui/primitives/display/Text'
import { Popover, PopoverAnchor, PopoverContent } from '@velaros-ai/ui/primitives/overlays/Popover'

import { useAppConfig } from '@/hooks/app/provider/AppConfigProvider'
import { useTimerScope } from '@/hooks/ui/useTimerScope'
import { useStableGlobalMessageTranslate } from '@/hooks/useStableMessaging'
import { translateAppErrorMessage } from '@/i18n/core/errorMessage'
import {
  formatBrowserAddressLabel,
  getBrowserSiteKey,
  normalizeBrowserWorkspaceUrls,
  resolveBrowserNavigationInput,
  resolveBrowserSearchOrNavigationInput,
} from '@/utils/workspace/browserAddress.utils'

import type { BrowserPageStageController } from '../hooks/useBrowserPageStage'

import { resolveBrowserHeaderControlAvailability } from './browserHeaderControls.pure'
import { BrowserViewportModeButton } from './BrowserViewportModeButton'
import { BrowserViewportResolutionButton } from './BrowserViewportResolutionButton'

import styles from '@/styles/features/browser/BrowserWorkspaceStage.module.css'

const cx = StyleUtils.bindCx(styles)
const EmptyBrowserSiteUrls: string[] = []

interface BrowserHeaderControlsProps {
  controller: BrowserPageStageController
  browserSiteUrls?: string[]
  isSwitchingBrowserSite?: boolean
  onSelectBrowserSite?: (url: string) => void
  onOpenBrowserHome?: () => Promise<void> | void
  onNavigateAddress: (url: string) => Promise<void> | void
  /** 打开（已开着就提到前面）「已保存内容」「网页脚本」各自的窗口。 */
  onOpenArtifactsWindow?: () => void
  onOpenUserScriptsWindow?: () => void
  persistentAction?: ReactNode
}

function BrowserHeaderControlsInner({
  controller,
  browserSiteUrls = EmptyBrowserSiteUrls,
  isSwitchingBrowserSite = false,
  onSelectBrowserSite,
  onOpenBrowserHome,
  onNavigateAddress,
  onOpenArtifactsWindow,
  onOpenUserScriptsWindow,
  persistentAction,
}: BrowserHeaderControlsProps): ReactElement {
  const { t, locale, messageLatest, tLatest } = useStableGlobalMessageTranslate()
  const { browser } = useAppConfig()
  const { config: browserConfig, issue: browserIssue } = browser
  const timers = useTimerScope('BrowserHeaderControls')
  const {
    browserContext,
    addressUrl,
    addressLabel,
    isCapturing,
    isNavigating,
    pageState,
    navigate,
    captureScreenshot,
  } = controller
  const addressInputRef = useRef<HTMLInputElement>(null)
  const toolbarRef = useRef<HTMLDivElement>(null)
  const [isAddressEditing, setIsAddressEditing] = useState(false)
  const [addressDraft, setAddressDraft] = useState(addressUrl ?? '')
  const [siteMenuOpen, setSiteMenuOpen] = useState(false)
  const [overflowMenuOpen, setOverflowMenuOpen] = useState(false)
  const [toolbarWidth, setToolbarWidth] = useState(0)
  const browserControlsBusy = isCapturing || isNavigating || isSwitchingBrowserSite
  const { addressDisabled, pageActionsDisabled } = resolveBrowserHeaderControlAvailability(
    !!browserContext,
    browserControlsBusy
  )
  const fullAddress = addressUrl ?? ''
  const displayAddress = addressUrl ? addressLabel : ''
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
    !!onSelectBrowserSite && !!switchableBrowserSiteUrls.length && !addressDisabled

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

      if (addressDisabled) {
        resetAddressDraft()
        return
      }

      let nextUrl = resolveBrowserNavigationInput(addressDraft)
      if (!nextUrl && addressDraft.trim()) {
        if (!browserConfig) {
          messageLatest.current.error({
            title: tLatest.current('settings.configLoadFailed'),
            description: browserIssue
              ? translateAppErrorMessage(locale, browserIssue.error)
              : tLatest.current('errors.config.notReady'),
          })
          return
        }
        nextUrl = resolveBrowserSearchOrNavigationInput(addressDraft, {
          searchEngine: browserConfig.searchEngine,
        })
      }
      if (!nextUrl) {
        resetAddressDraft()
        return
      }

      const currentUrl = resolveBrowserNavigationInput(addressUrl)
      setAddressDraft(nextUrl)
      setIsAddressEditing(false)
      setSiteMenuOpen(false)

      if (nextUrl !== currentUrl) {
        if (browserContext) {
          void navigate('goto', nextUrl)
        } else {
          void onNavigateAddress(nextUrl)
        }
      }
    },
    [
      addressDraft,
      addressUrl,
      addressDisabled,
      browserContext,
      browserConfig,
      browserIssue,
      locale,
      messageLatest,
      tLatest,
      navigate,
      onNavigateAddress,
      resetAddressDraft,
    ]
  )

  const handleAddressFocus = useCallback((): void => {
    if (addressDisabled) return

    setAddressDraft(fullAddress)
    setIsAddressEditing(true)
    timers.nextFrame(() => addressInputRef.current?.select(), {
      label: 'browser.address.select',
    })
  }, [addressDisabled, fullAddress, timers])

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
    if (pageActionsDisabled || !onOpenBrowserHome) return

    setSiteMenuOpen(false)
    void onOpenBrowserHome()
  }, [onOpenBrowserHome, pageActionsDisabled])

  const handleCaptureScreenshot = useCallback((): void => {
    void captureScreenshot()
  }, [captureScreenshot])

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
          disabled={pageActionsDisabled || !onOpenBrowserHome}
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
          disabled={pageActionsDisabled || !pageState.canGoBack}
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
          disabled={pageActionsDisabled || !pageState.canGoForward}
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
          disabled={pageActionsDisabled}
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
            <input
              ref={addressInputRef}
              className={styles.addressInput}
              value={addressInputValue}
              title={addressUrl ?? addressLabel}
              aria-label={t('browser.addressInput')}
              placeholder={t('browser.startSearchPlaceholder')}
              disabled={addressDisabled}
              spellCheck={false}
              onFocus={handleAddressFocus}
              onChange={(event) => {
                setIsAddressEditing(true)
                setAddressDraft(event.target.value)
              }}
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
              disabled={!externalUrl || addressDisabled}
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
        {persistentAction}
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
              // 冒泡阶段才关：菜单项自己的点击先跑完。在捕获阶段关的话，真实点击在捕获与冒泡两轮监听之间会跑一轮微任务，
              // React 趁机把菜单卸掉，冒泡时按钮已不在，文件夹、脚本、截屏的点击就全没了（程序里 .click() 不走微任务，看不出来）
              onClick={(event) => {
                const button = (event.target as HTMLElement).closest('button')
                if (button && !button.getAttribute('aria-haspopup')) setOverflowMenuOpen(false)
              }}
            >
              <BrowserViewportResolutionButton controller={controller} menuItem />
              {!!onOpenArtifactsWindow && (
                <IconButton
                  variant="ghost"
                  size="icon-sm"
                  label={t('browser.workspaceArtifacts')}
                  className={cx('chromeActionButton')}
                  title={t('browser.workspaceArtifacts')}
                  disabled={!browserContext}
                  role="menuitem"
                  onClick={onOpenArtifactsWindow}
                >
                  <FolderOpenIcon className={styles.chromeIcon} />
                </IconButton>
              )}
              {!!onOpenUserScriptsWindow && (
                <IconButton
                  variant="ghost"
                  size="icon-sm"
                  label={t('browser.userScripts')}
                  className={cx('chromeActionButton')}
                  title={t('browser.userScripts')}
                  disabled={!browserContext}
                  role="menuitem"
                  onClick={onOpenUserScriptsWindow}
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
                disabled={!browserContext || isCapturing || isNavigating}
                role="menuitem"
                onClick={handleCaptureScreenshot}
              >
                <CameraIcon className={styles.chromeIcon} />
              </IconButton>
            </div>
          </PopoverContent>
        </Popover>
      </div>
    </div>
  )
}

export const BrowserHeaderControls = memo(BrowserHeaderControlsInner)
BrowserHeaderControls.displayName = 'BrowserHeaderControls'
