import type { BrowserViewportOptions } from '@velaros-ai/velaros/browser/contracts'
import { isPresent } from '@velaros-ai/velaros/core'

import {
  type BrowserViewportWithDeviceMode,
  readBrowserViewportMobile,
} from '@shared/browser/browserViewport'

import type { BrowserViewMode } from '../hooks/browserPageStage.shared'

const BrowserViewportByMode: Record<
  Exclude<BrowserViewMode, 'fullscreen'>,
  BrowserViewportWithDeviceMode
> = {
  desktop: { width: 1440, height: 900, mobile: false },
  mobile: { width: 390, height: 844, mobile: true },
}

const DesktopDefaultMinimumWidth = 768

export function resolveDefaultBrowserViewportMode(): BrowserViewMode {
  return 'fullscreen'
}

export function resolveNextBrowserViewportMode(mode: BrowserViewMode): BrowserViewMode {
  return mode === 'fullscreen' ? 'desktop' : mode === 'desktop' ? 'mobile' : 'fullscreen'
}

export function resolveBrowserViewportMode(
  viewport: Nullable<BrowserViewportOptions>
): BrowserViewMode {
  if (!viewport) return 'fullscreen'
  const mobile = readBrowserViewportMobile(viewport)
  if (isPresent(mobile)) return mobile ? 'mobile' : 'desktop'

  return viewport.width >= DesktopDefaultMinimumWidth ? 'desktop' : 'mobile'
}

/** 设备模式使用稳定的 CSS viewport，不随 Desktop 面板尺寸变化。 */
export function resolveBrowserViewModeViewport(
  mode: Exclude<BrowserViewMode, 'fullscreen'>
): BrowserViewportWithDeviceMode {
  return { ...BrowserViewportByMode[mode] }
}

export function resolveBrowserViewModeForViewport(
  viewport: BrowserViewportOptions
): Nullable<BrowserViewMode> {
  const mode = resolveBrowserViewportMode(viewport)
  if (mode === 'fullscreen') return null
  const expectedViewport = resolveBrowserViewModeViewport(mode)
  const mobile = readBrowserViewportMobile(viewport)
  const matchesDeviceMode = !isPresent(mobile) || mobile === expectedViewport.mobile
  return viewport.width === expectedViewport.width &&
    viewport.height === expectedViewport.height &&
    matchesDeviceMode
    ? mode
    : null
}
