import type { BrowserViewportOptions } from '@velaros-ai/browser/core/contracts'

import type { BrowserViewMode } from '../../../../hooks/chat/browser/browserPageStage.shared'

const BrowserViewModeFallbackViewport: Record<BrowserViewMode, BrowserViewportOptions> = {
  desktop: { width: 1440, height: 900 },
  mobile: { width: 390, height: 844 },
}

const BrowserLayoutWidthByMode: Record<BrowserViewMode, number> = {
  desktop: 1440,
  mobile: 390,
}

const DesktopDefaultMinimumWidth = 768
const MinimumViewportHeight = 240
const MaximumViewportHeight = 2160

export function resolveDefaultBrowserViewportMode(availableWidth: number): BrowserViewMode {
  return availableWidth >= DesktopDefaultMinimumWidth ? 'desktop' : 'mobile'
}

export function resolveBrowserViewportMode(
  viewport: Nullable<BrowserViewportOptions>
): BrowserViewMode {
  if (!viewport) return 'desktop'
  return viewport.width >= DesktopDefaultMinimumWidth ? 'desktop' : 'mobile'
}

/** 浏览模式只固定布局宽度，高度跟随当前浏览器区域，不再代表一组固定分辨率。 */
export function resolveBrowserViewModeViewport(
  mode: BrowserViewMode,
  available: BrowserViewportOptions
): BrowserViewportOptions {
  const width = BrowserLayoutWidthByMode[mode]
  if (available.width <= 0 || available.height <= 0) return BrowserViewModeFallbackViewport[mode]

  return {
    width,
    height: Math.min(
      MaximumViewportHeight,
      Math.max(MinimumViewportHeight, Math.floor((width * available.height) / available.width))
    ),
  }
}

export function resolveBrowserViewModeForViewport(
  viewport: BrowserViewportOptions,
  available: BrowserViewportOptions
): Nullable<BrowserViewMode> {
  if (available.width <= 0 || available.height <= 0) return null

  const mode = resolveBrowserViewportMode(viewport)
  const expectedViewport = resolveBrowserViewModeViewport(mode, available)
  return viewport.width === expectedViewport.width && viewport.height === expectedViewport.height
    ? mode
    : null
}
