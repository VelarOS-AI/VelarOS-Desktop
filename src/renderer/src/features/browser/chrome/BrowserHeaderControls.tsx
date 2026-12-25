import { type ReactElement, type RefObject, useEffect, useRef, useState } from 'react'
import { ArrowLeftIcon } from '@phosphor-icons/react/dist/csr/ArrowLeft'
import { ArrowRightIcon } from '@phosphor-icons/react/dist/csr/ArrowRight'
import { ArrowsClockwiseIcon } from '@phosphor-icons/react/dist/csr/ArrowsClockwise'
import { ArrowSquareOutIcon } from '@phosphor-icons/react/dist/csr/ArrowSquareOut'
import { BracketsCurlyIcon } from '@phosphor-icons/react/dist/csr/BracketsCurly'
import { CameraIcon } from '@phosphor-icons/react/dist/csr/Camera'
import { DotsThreeIcon } from '@phosphor-icons/react/dist/csr/DotsThree'
import { FolderOpenIcon } from '@phosphor-icons/react/dist/csr/FolderOpen'
import { HouseIcon } from '@phosphor-icons/react/dist/csr/House'
import type { DesktopBrowserSessionState } from '@velaros/ipc'

import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'
import { Text } from '@velaros-ai/ui/primitives/display/Text'
import { Popover, PopoverAnchor, PopoverContent } from '@velaros-ai/ui/primitives/overlays/Popover'

import { useTimerScope } from '@/hooks/ui/useTimerScope'
import { useI18n } from '@/i18n/core/I18nContext'

import type { BrowserWindowActions } from '../hooks/useBrowserWindow'

import { formatBrowserAddressLabel } from './browserAddress'
import { BrowserViewportModeButton } from './BrowserViewportModeButton'
import type { BrowserViewMode } from './browserViewportModes'
import { BrowserViewportResolutionButton } from './BrowserViewportResolutionButton'

import styles from '@/styles/features/browser/BrowserWorkspaceStage.module.css'

export type BrowserWindowPanel = 'artifacts' | 'scripts'

interface BrowserHeaderControlsProps {
  state: Nullable<DesktopBrowserSessionState>
  viewportRef: RefObject<Nullable<HTMLDivElement>>
  mode: BrowserViewMode
  isSettingViewport: boolean
  isCapturing: boolean
  actions: BrowserWindowActions
  menuOpen: boolean
  onMenuOpenChange: (open: boolean) => void
  onOpenPanel: (panel: BrowserWindowPanel) => void
}

/** 原浏览器工具栏；只负责地址编辑与控件展示，不持有页面运行态。 */
export function BrowserHeaderControls({
  state,
  viewportRef,
  mode,
  isSettingViewport,
  isCapturing,
  actions,
  menuOpen,
  onMenuOpenChange,
  onOpenPanel,
}: BrowserHeaderControlsProps): ReactElement {
  const { t } = useI18n()
  const timers = useTimerScope('BrowserHeaderControls')
  const inputRef = useRef<HTMLInputElement>(null)
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const url = state?.site ? state.url || state.site.url : ''
  const hasPage = !!state?.site

  useEffect(() => {
    if (!editing) setDraft(url)
  }, [editing, url])

  return (
    <div
      className={styles.topBarChrome}
      data-tour-id="browser-toolbar"
      aria-label={t('browser.stageTitle')}
    >
      <div className={styles.navControls}>
        <IconButton
          variant="ghost"
          size="icon-sm"
          className={styles.navButton}
          label={t('browser.home')}
          title={t('browser.home')}
          onClick={() => void actions.home()}
        >
          <HouseIcon className={styles.chromeIcon} />
        </IconButton>
        <IconButton
          variant="ghost"
          size="icon-sm"
          className={styles.navButton}
          label={t('browser.goBack')}
          title={t('browser.goBack')}
          disabled={!state?.canGoBack}
          onClick={() => void actions.navigate({ action: 'back' })}
        >
          <ArrowLeftIcon className={styles.chromeIcon} />
        </IconButton>
        <IconButton
          variant="ghost"
          size="icon-sm"
          className={styles.navButton}
          label={t('browser.goForward')}
          title={t('browser.goForward')}
          disabled={!state?.canGoForward}
          onClick={() => void actions.navigate({ action: 'forward' })}
        >
          <ArrowRightIcon className={styles.chromeIcon} />
        </IconButton>
        <IconButton
          variant="ghost"
          size="icon-sm"
          className={styles.navButton}
          label={t('browser.reload')}
          title={t('browser.reload')}
          disabled={!hasPage}
          onClick={() => void actions.navigate({ action: 'reload' })}
        >
          <ArrowsClockwiseIcon className={styles.chromeIcon} />
        </IconButton>
      </div>
      <form
        className={styles.addressForm}
        data-tour-id="browser-address"
        aria-label={t('browser.addressInput')}
        onSubmit={(event) => {
          event.preventDefault()
          const input = draft
          setEditing(false)
          inputRef.current?.blur()
          void actions.openAddress(input)
        }}
        onBlur={(event) => {
          if (
            event.relatedTarget instanceof Node &&
            event.currentTarget.contains(event.relatedTarget)
          )
            return
          setEditing(false)
        }}
      >
        <input
          ref={inputRef}
          className={styles.addressInput}
          value={editing ? draft : formatBrowserAddressLabel(url)}
          title={url}
          aria-label={t('browser.addressInput')}
          placeholder={t('browser.startSearchPlaceholder')}
          spellCheck={false}
          onFocus={() => {
            setDraft(url)
            setEditing(true)
            timers.nextFrame(() => {
              const input = inputRef.current
              if (input?.matches(':focus')) input.select()
            })
          }}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              setEditing(false)
              inputRef.current?.blur()
            }
          }}
        />
        <Button
          variant="ghost"
          size="icon-sm"
          className={styles.addressExternalButton}
          title={t('browser.openExternal')}
          aria-label={t('browser.openExternal')}
          disabled={!url}
          onClick={() => window.open(url, '_blank', 'noopener,noreferrer')}
        >
          <Text className={styles.addressExternalTooltip}>{t('browser.openExternal')}</Text>
          <ArrowSquareOutIcon className={styles.chromeIcon} />
        </Button>
      </form>
      <div className={styles.chromeActions}>
        <BrowserViewportModeButton
          viewportRef={viewportRef}
          mode={mode}
          disabled={!hasPage || isSettingViewport}
          onSetViewMode={actions.setViewMode}
        />
        <Popover open={menuOpen} onOpenChange={onMenuOpenChange}>
          <PopoverAnchor asChild>
            <IconButton
              variant="ghost"
              size="icon-sm"
              className={styles.chromeActionButton}
              label={t('browser.moreActions')}
              title={t('browser.moreActions')}
              aria-expanded={menuOpen}
              aria-haspopup="menu"
              onClick={() => onMenuOpenChange(!menuOpen)}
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
              onClick={(event) => {
                const button = (event.target as HTMLElement).closest('button')
                if (button && !button.getAttribute('aria-haspopup')) onMenuOpenChange(false)
              }}
            >
              {hasPage && (
                <BrowserViewportResolutionButton
                  viewport={state.viewport}
                  mode={mode}
                  isSettingViewport={isSettingViewport}
                  onSetViewMode={actions.setViewMode}
                  menuItem
                />
              )}
              <IconButton
                variant="ghost"
                size="icon-sm"
                className={styles.chromeActionButton}
                label={t('browser.workspaceArtifacts')}
                title={t('browser.workspaceArtifacts')}
                disabled={!hasPage}
                role="menuitem"
                onClick={() => onOpenPanel('artifacts')}
              >
                <FolderOpenIcon className={styles.chromeIcon} />
              </IconButton>
              <IconButton
                variant="ghost"
                size="icon-sm"
                className={styles.chromeActionButton}
                label={t('browser.userScripts')}
                title={t('browser.userScripts')}
                disabled={!hasPage}
                role="menuitem"
                onClick={() => onOpenPanel('scripts')}
              >
                <BracketsCurlyIcon className={styles.chromeIcon} />
              </IconButton>
              <IconButton
                variant="ghost"
                size="icon-sm"
                className={styles.chromeActionButton}
                label={t('browser.captureScreenshot')}
                title={t('browser.captureScreenshot')}
                disabled={!hasPage || isCapturing}
                role="menuitem"
                onClick={() => void actions.captureScreenshot()}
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
