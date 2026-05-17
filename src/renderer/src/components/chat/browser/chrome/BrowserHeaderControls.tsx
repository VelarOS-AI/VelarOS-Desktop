import { type FormEvent, type ReactElement, useEffect, useMemo, useRef, useState } from 'react'
import { StyleUtils } from '@utils'
import {
  ArrowLeft,
  ArrowRight,
  Camera,
  ChevronDown,
  ExternalLink,
  LogOut,
  RefreshCw,
} from 'lucide-react'

import {
  Button,
  IconButton,
  Input,
  Popover,
  PopoverAnchor,
  PopoverContent,
  Text,
} from '@velaros/ui-foundation'

import type { BrowserPageNavigationAction } from '@shared/types'
import type { BrowserPageStageController } from '@hooks/chat/browser/useBrowserPageStage'
import { useTimerScope } from '@hooks/generic'
import {
  formatBrowserAddressLabel,
  getBrowserSiteKey,
  normalizeBrowserDisplayUrl,
  resolveBrowserNavigationInput,
} from '@utils/browser/browserAddress.utils'
import { useI18n } from '@/i18n'

import styles from '@/styles/components/chat/browser/workspace/BrowserWorkspaceStage.module.css'

interface BrowserHeaderControlsProps {
  controller: BrowserPageStageController
  browserSiteUrls?: string[]
  isSwitchingBrowserSite?: boolean
  onSelectBrowserSite?: (url: string) => void
}

export function BrowserHeaderControls({
  controller,
  browserSiteUrls = [],
  isSwitchingBrowserSite = false,
  onSelectBrowserSite,
}: BrowserHeaderControlsProps): ReactElement {
  const { t } = useI18n()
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
  const addressInputRef = useRef<HTMLInputElement | null>(null)
  const [isAddressEditing, setIsAddressEditing] = useState(false)
  const [addressDraft, setAddressDraft] = useState(addressUrl ?? addressLabel)
  const [siteMenuOpen, setSiteMenuOpen] = useState(false)
  const controlsDisabled =
    !browserContext || isCapturing || isExiting || isNavigating || isSwitchingBrowserSite
  const fullAddress = addressUrl ?? addressLabel
  const displayAddress = addressLabel
  const addressInputValue = isAddressEditing ? addressDraft : displayAddress
  const externalUrl = resolveBrowserNavigationInput(addressUrl)
  const savedBrowserSiteUrls = useMemo(() => {
    const seenKeys = new Set<string>()
    const urls: string[] = []

    for (const url of browserSiteUrls) {
      const normalizedUrl = normalizeBrowserDisplayUrl(url)
      const siteKey = getBrowserSiteKey(normalizedUrl)
      if (!normalizedUrl || !siteKey || seenKeys.has(siteKey)) {
        continue
      }

      seenKeys.add(siteKey)
      urls.push(normalizedUrl)
    }

    return urls
  }, [browserSiteUrls])
  const activeSiteKey = getBrowserSiteKey(addressUrl)
  const switchableBrowserSiteUrls = useMemo(
    () =>
      savedBrowserSiteUrls.filter((url) => {
        if (!activeSiteKey) {
          return true
        }

        return getBrowserSiteKey(url) !== activeSiteKey
      }),
    [activeSiteKey, savedBrowserSiteUrls]
  )
  const canOpenSiteMenu =
    !!onSelectBrowserSite &&
    !!switchableBrowserSiteUrls.length &&
    !controlsDisabled &&
    !isSwitchingBrowserSite

  useEffect(() => {
    if (!isAddressEditing) {
      setAddressDraft(fullAddress)
    }
  }, [fullAddress, isAddressEditing])

  const handleNavigate = (action: BrowserPageNavigationAction): void => {
    void navigate(action)
  }

  const resetAddressDraft = (): void => {
    setAddressDraft(fullAddress)
    setIsAddressEditing(false)
  }

  const handleAddressSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault()

    if (controlsDisabled) {
      resetAddressDraft()
      return
    }

    const nextUrl = resolveBrowserNavigationInput(addressDraft)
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
  }

  const handleAddressFocus = (): void => {
    if (controlsDisabled) {
      return
    }

    setAddressDraft(fullAddress)
    setIsAddressEditing(true)
    timers.nextFrame(() => addressInputRef.current?.select(), {
      label: 'browser.address.select',
    })
  }

  return (
    <div className={styles.topBarChrome} aria-label={t('browser.stageTitle')}>
      <div className={styles.navControls}>
        <IconButton
          variant="ghost"
          size="icon-sm"
          className={styles.navButton}
          title={t('browser.goBack')}
          label={t('browser.goBack')}
          disabled={controlsDisabled || !pageState.canGoBack}
          onClick={() => handleNavigate('back')}
        >
          <ArrowLeft className={styles.chromeIcon} strokeWidth={1.7} />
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
          <ArrowRight className={styles.chromeIcon} strokeWidth={1.7} />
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
          <RefreshCw className={styles.chromeIcon} strokeWidth={1.7} />
        </IconButton>
      </div>

      <Popover open={siteMenuOpen} onOpenChange={setSiteMenuOpen}>
        <PopoverAnchor asChild>
          <form
            className={styles.addressForm}
            aria-label={t('browser.addressInput')}
            onSubmit={handleAddressSubmit}
            onBlur={(event) => {
              const nextFocused = event.relatedTarget
              if (nextFocused instanceof Node && event.currentTarget.contains(nextFocused)) {
                return
              }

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
              onClick={(event) => {
                event.preventDefault()
                event.stopPropagation()
                if (!externalUrl) {
                  return
                }

                window.open(externalUrl, '_blank', 'noopener,noreferrer')
              }}
            >
              <Text className={styles.addressExternalTooltip}>{t('browser.openExternal')}</Text>
              <ExternalLink className={styles.chromeIcon} strokeWidth={1.75} />
            </Button>
            <span className={styles.addressMenuAnchor}>
              <IconButton
                variant="ghost"
                size="icon-sm"
                label={t('browser.switchAddress')}
                className={StyleUtils.cx(
                  styles.addressSwitchButton,
                  isSwitchingBrowserSite && styles.pending
                )}
                title={t('browser.switchAddress')}
                aria-expanded={siteMenuOpen}
                aria-haspopup="listbox"
                data-state={siteMenuOpen ? 'open' : 'closed'}
                disabled={!canOpenSiteMenu}
                onPointerDown={(event) => {
                  if (!canOpenSiteMenu || event.button !== 0) {
                    return
                  }

                  event.preventDefault()
                  setSiteMenuOpen((open) => !open)
                }}
                onClick={(event) => {
                  if (!canOpenSiteMenu) {
                    return
                  }

                  event.preventDefault()
                  if (event.detail === 0) {
                    setSiteMenuOpen((open) => !open)
                  }
                }}
              >
                <ChevronDown className={styles.chromeIcon} strokeWidth={1.75} />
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
                onClick={() => {
                  setSiteMenuOpen(false)
                  onSelectBrowserSite?.(url)
                }}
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
        <IconButton
          variant="ghost"
          size="icon-sm"
          label={t('browser.captureScreenshot')}
          className={StyleUtils.cx(styles.chromeActionButton, isCapturing && styles.pending)}
          title={t('browser.captureScreenshot')}
          disabled={!browserContext || isCapturing || isExiting || isNavigating}
          onClick={() => {
            void captureScreenshot()
          }}
        >
          <Camera className={styles.chromeIcon} strokeWidth={1.75} />
        </IconButton>
        <IconButton
          variant="ghost"
          size="icon-sm"
          label={t('browser.exit')}
          className={StyleUtils.cx(styles.chromeActionButton, isExiting && styles.pending)}
          title={t('browser.exit')}
          disabled={!browserContext || isExiting}
          onClick={() => {
            void exitBrowser()
          }}
        >
          <LogOut className={styles.chromeIcon} strokeWidth={1.75} />
        </IconButton>
      </div>
    </div>
  )
}
