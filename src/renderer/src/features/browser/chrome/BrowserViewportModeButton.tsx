import { ArrowsOutIcon } from '@phosphor-icons/react/dist/csr/ArrowsOut'
import { DesktopIcon } from '@phosphor-icons/react/dist/csr/Desktop'
import { DeviceMobileIcon } from '@phosphor-icons/react/dist/csr/DeviceMobile'
import type { ReactElement, RefObject } from 'react'

import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'

import { useI18n } from '@/i18n/core/I18nContext'

import type { BrowserWindowActions } from '../hooks/useBrowserWindow'

import {
  type BrowserViewMode,
  resolveBrowserViewModeViewport,
  resolveNextBrowserViewportMode,
} from './browserViewportModes'

import styles from '@/styles/features/browser/BrowserWorkspaceStage.module.css'

interface BrowserViewportModeButtonProps {
  viewportRef: RefObject<Nullable<HTMLDivElement>>
  mode: BrowserViewMode
  disabled: boolean
  onSetViewMode: BrowserWindowActions['setViewMode']
}

export function BrowserViewportModeButton({
  viewportRef,
  mode,
  disabled,
  onSetViewMode,
}: BrowserViewportModeButtonProps): ReactElement {
  const { t } = useI18n()
  const nextMode = resolveNextBrowserViewportMode(mode)
  const title =
    nextMode === 'fullscreen'
      ? t('browser.switchToFullscreenViewport')
      : nextMode === 'desktop'
        ? t('browser.switchToDesktopViewport')
        : t('browser.switchToMobileViewport')

  return (
    <IconButton
      variant="ghost"
      size="icon-sm"
      label={title}
      className={styles.chromeActionButton}
      title={title}
      disabled={disabled}
      aria-pressed={mode !== 'fullscreen'}
      onClick={() => {
        const bounds = viewportRef.current!.getBoundingClientRect()
        const viewport =
          nextMode === 'fullscreen'
            ? { width: Math.round(bounds.width), height: Math.round(bounds.height), mobile: false }
            : resolveBrowserViewModeViewport(nextMode)
        void onSetViewMode(nextMode, viewport)
      }}
    >
      {mode === 'fullscreen' ? (
        <ArrowsOutIcon className={styles.chromeIcon} />
      ) : mode === 'desktop' ? (
        <DesktopIcon className={styles.chromeIcon} />
      ) : (
        <DeviceMobileIcon className={styles.chromeIcon} />
      )}
    </IconButton>
  )
}
