import { isPresent } from '@velaros-ai/core'
import type { BrowserViewportOptions } from '@velaros-ai/velaros/browser/contracts'

import {
  type BrowserViewportWithDeviceMode,
  readBrowserViewportMobile,
} from '@shared/browser/browserViewport'

import type { BrowserViewMode } from '../hooks/browserPageStage.shared'

const BrowserViewportByMode: Record<BrowserViewMode, BrowserViewportWithDeviceMode> = {
  desktop: { width: 1440, height: 900, mobile: false },
  mobile: { width: 390, height: 844, mobile: true },
}

const DesktopDefaultMinimumWidth = 768

export function resolveDefaultBrowserViewportMode(availableWidth: number): BrowserViewMode {
  return availableWidth >= DesktopDefaultMinimumWidth ? 'desktop' : 'mobile'
}

export function resolveBrowserViewportMode(
  viewport: Nullable<BrowserViewportOptions>
): BrowserViewMode {
  if (!viewport) return 'desktop'
  const mobile = readBrowserViewportMobile(viewport)
  if (isPresent(mobile)) return mobile ? 'mobile' : 'desktop'

  return viewport.width >= DesktopDefaultMinimumWidth ? 'desktop' : 'mobile'
}

/** 设备模式使用稳定的 CSS viewport，不随 Desktop 面板尺寸变化。 */
export function resolveBrowserViewModeViewport(
  mode: BrowserViewMode
): BrowserViewportWithDeviceMode {
  return { ...BrowserViewportByMode[mode] }
}

export function resolveBrowserViewModeForViewport(
  viewport: BrowserViewportOptions
): Nullable<BrowserViewMode> {
  const mode = resolveBrowserViewportMode(viewport)
  const expectedViewport = resolveBrowserViewModeViewport(mode)
  const mobile = readBrowserViewportMobile(viewport)
  const matchesDeviceMode = !isPresent(mobile) || mobile === expectedViewport.mobile
  return viewport.width === expectedViewport.width &&
    viewport.height === expectedViewport.height &&
    matchesDeviceMode
    ? mode
    : null
}
