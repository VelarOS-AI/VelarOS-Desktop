import { type ReactElement, useEffect, useRef } from 'react'
import { ArrowsOutIcon } from '@phosphor-icons/react/dist/csr/ArrowsOut'
import { DesktopIcon } from '@phosphor-icons/react/dist/csr/Desktop'
import { DeviceMobileIcon } from '@phosphor-icons/react/dist/csr/DeviceMobile'
import { useMemoizedFn } from 'ahooks'

import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'

import { useI18n } from '@/i18n/core/I18nContext'

import type { BrowserPageStageController } from '../hooks/useBrowserPageStage'

import {
  resolveBrowserViewModeViewport,
  resolveBrowserViewportMode,
  resolveDefaultBrowserViewportMode,
  resolveNextBrowserViewportMode,
} from './browserViewportModes'

import styles from '@/styles/features/browser/BrowserWorkspaceStage.module.css'

interface BrowserViewportModeButtonProps {
  availableWidth: number
  controller: BrowserPageStageController
}

export function BrowserViewportModeButton({
  availableWidth,
  controller,
}: BrowserViewportModeButtonProps): ReactElement {
  const { t } = useI18n()
  const didResolveDefaultRef = useRef(false)
  const currentMode =
    controller.browserViewMode ?? resolveBrowserViewportMode(controller.pageState.viewport)
  const nextMode = resolveNextBrowserViewportMode(currentMode)
  const title =
    nextMode === 'fullscreen'
      ? t('browser.switchToFullscreenViewport')
      : nextMode === 'desktop'
        ? t('browser.switchToDesktopViewport')
        : t('browser.switchToMobileViewport')

  useEffect(() => {
    didResolveDefaultRef.current = false
  }, [controller.scopeId])

  const requestBrowserViewMode = useMemoizedFn(
    (mode: ReturnType<typeof resolveBrowserViewportMode>, targetController = controller): void => {
      const bounds = targetController.viewportRef.current?.getBoundingClientRect()
      const viewport =
        mode === 'fullscreen'
          ? {
              width: Math.round(bounds?.width ?? 0),
              height: Math.round(bounds?.height ?? 0),
              mobile: false,
            }
          : resolveBrowserViewModeViewport(mode)
      if (viewport.width <= 0 || viewport.height <= 0) return
      void targetController.setBrowserViewMode(mode, viewport)
    }
  )

  useEffect(() => {
    if (didResolveDefaultRef.current) return
    if (!controller.browserContext || !controller.pageState.url || availableWidth <= 0) return

    didResolveDefaultRef.current = true
    requestBrowserViewMode(resolveDefaultBrowserViewportMode())
  }, [availableWidth, controller, requestBrowserViewMode])

  return (
    <IconButton
      variant="ghost"
      size="icon-sm"
      label={title}
      className={styles.chromeActionButton}
      title={title}
      disabled={
        !controller.browserContext || controller.isNavigating || controller.isSettingViewport
      }
      aria-pressed={!!controller.browserViewMode}
      onClick={() => requestBrowserViewMode(nextMode)}
    >
      {currentMode === 'fullscreen' ? (
        <ArrowsOutIcon className={styles.chromeIcon} />
      ) : currentMode === 'desktop' ? (
        <DesktopIcon className={styles.chromeIcon} />
      ) : (
        <DeviceMobileIcon className={styles.chromeIcon} />
      )}
    </IconButton>
  )
}
