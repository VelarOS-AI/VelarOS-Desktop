import { type ReactElement, useEffect, useRef } from 'react'
import { DesktopIcon, DeviceMobileIcon } from '@phosphor-icons/react'
import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'

import { useMemoizedFn } from '@hooks/generic'
import { useI18n } from '@/i18n'

import type { BrowserPageStageController } from '../../../../hooks/chat/browser/useBrowserPageStage'

import {
  resolveBrowserViewModeForViewport,
  resolveBrowserViewModeViewport,
  resolveBrowserViewportMode,
  resolveDefaultBrowserViewportMode,
} from './browserViewportModes'

import styles from '../../../../styles/components/chat/browser/workspace/BrowserWorkspaceStage.module.css'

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
  const nextMode = currentMode === 'desktop' ? 'mobile' : 'desktop'
  const title =
    nextMode === 'desktop'
      ? t('browser.switchToDesktopViewport')
      : t('browser.switchToMobileViewport')

  useEffect(() => {
    didResolveDefaultRef.current = false
  }, [controller.scopeId])

  const requestBrowserViewMode = useMemoizedFn(
    (mode: ReturnType<typeof resolveBrowserViewportMode>, targetController = controller): void => {
      const viewport = resolveBrowserViewModeViewport(mode)
      void targetController.setBrowserViewMode(mode, viewport)
    }
  )

  useEffect(() => {
    if (didResolveDefaultRef.current) return
    if (!controller.browserContext || !controller.pageState.url || availableWidth <= 0) return

    didResolveDefaultRef.current = true
    const currentViewport = controller.pageState.viewport
    const restoredMode = currentViewport ? resolveBrowserViewModeForViewport(currentViewport) : null
    if (currentViewport && !restoredMode) return

    const mode = restoredMode ?? resolveDefaultBrowserViewportMode(availableWidth)
    requestBrowserViewMode(mode)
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
      {currentMode === 'desktop' ? (
        <DesktopIcon className={styles.chromeIcon} />
      ) : (
        <DeviceMobileIcon className={styles.chromeIcon} />
      )}
    </IconButton>
  )
}
