import { type ReactElement, useEffect, useRef } from 'react'
import { DesktopIcon, DeviceMobileIcon } from '@phosphor-icons/react'

import { IconButton } from '@velaros/ui/primitives/buttons/IconButton'

import type { BrowserPageStageController } from '@hooks/chat/browser/useBrowserPageStage'
import { useI18n } from '@/i18n'

import {
  BrowserViewportByMode,
  resolveBrowserViewportMode,
  resolveDefaultBrowserViewportMode,
} from './browserViewportModes'

import styles from '@/styles/components/chat/browser/workspace/BrowserWorkspaceStage.module.css'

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
  const currentMode = resolveBrowserViewportMode(controller.pageState.viewport)
  const nextMode = currentMode === 'desktop' ? 'mobile' : 'desktop'
  const title =
    nextMode === 'desktop'
      ? t('browser.switchToDesktopViewport')
      : t('browser.switchToMobileViewport')

  useEffect(() => {
    didResolveDefaultRef.current = false
  }, [controller.scopeId])

  useEffect(() => {
    if (didResolveDefaultRef.current) return
    if (!controller.browserContext || !controller.pageState.url || availableWidth <= 0) return

    didResolveDefaultRef.current = true
    if (controller.pageState.viewport) return

    const mode = resolveDefaultBrowserViewportMode(availableWidth)
    void controller.setViewport(BrowserViewportByMode[mode])
  }, [availableWidth, controller])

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
      onClick={() => void controller.setViewport(BrowserViewportByMode[nextMode])}
    >
      {currentMode === 'desktop' ? (
        <DesktopIcon className={styles.chromeIcon} />
      ) : (
        <DeviceMobileIcon className={styles.chromeIcon} />
      )}
    </IconButton>
  )
}
