import { type ReactElement, useEffect, useRef } from 'react'
import { DesktopIcon, DeviceMobileIcon } from '@phosphor-icons/react'
import type { TimerLease } from '@velaros-ai/core/utils/TimerScope'
import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'

import { useMemoizedFn, useTimerScope } from '@hooks/generic'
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
  const timers = useTimerScope('BrowserViewportModeButton')
  const didResolveDefaultRef = useRef(false)
  const controllerRef = useRef(controller)
  controllerRef.current = controller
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
      const viewportElement = targetController.viewportRef.current
      const viewport = resolveBrowserViewModeViewport(mode, {
        width: viewportElement?.clientWidth ?? availableWidth,
        height: viewportElement?.clientHeight ?? 0,
      })
      void targetController.setBrowserViewMode(mode, viewport)
    }
  )

  useEffect(() => {
    if (didResolveDefaultRef.current) return
    if (!controller.browserContext || !controller.pageState.url || availableWidth <= 0) return

    didResolveDefaultRef.current = true
    const viewportElement = controller.viewportRef.current
    const currentViewport = controller.pageState.viewport
    const restoredMode = currentViewport
      ? resolveBrowserViewModeForViewport(currentViewport, {
          width: viewportElement?.clientWidth ?? 0,
          height: viewportElement?.clientHeight ?? 0,
        })
      : null
    if (currentViewport && !restoredMode) return

    const mode = restoredMode ?? resolveDefaultBrowserViewportMode(availableWidth)
    requestBrowserViewMode(mode)
  }, [availableWidth, controller, requestBrowserViewMode])

  useEffect(() => {
    const viewportElement = controller.viewportRef.current
    if (!viewportElement || !window.ResizeObserver) return

    let animationFrame: LooseOptional<TimerLease> = null
    const synchronizeBrowserModeViewport = (): void => {
      animationFrame?.cancel()
      animationFrame = timers.nextFrame(() => {
        animationFrame = null
        const currentController = controllerRef.current
        const mode = currentController.browserViewMode
        if (!mode || currentController.isSettingViewport) return

        const nextViewport = resolveBrowserViewModeViewport(mode, {
          width: viewportElement.clientWidth,
          height: viewportElement.clientHeight,
        })
        const currentViewport = currentController.pageState.viewport
        if (
          currentViewport?.width === nextViewport.width &&
          currentViewport.height === nextViewport.height
        )
          return
        void currentController.setBrowserViewMode(mode, nextViewport)
      })
    }

    const observer = new ResizeObserver(synchronizeBrowserModeViewport)
    observer.observe(viewportElement)
    return () => {
      animationFrame?.cancel()
      observer.disconnect()
    }
  }, [controller.scopeId, controller.viewportRef, timers])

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
