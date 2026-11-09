import type { BrowserViewportOptions } from '@velaros-ai/capabilities/browser/contracts'

import type { BrowserViewMode } from '../hooks/browserPageStage.shared'

const BrowserViewportByMode: Record<
  Exclude<BrowserViewMode, 'fullscreen'>,
  BrowserViewportOptions
> = {
  desktop: { width: 1440, height: 900, mobile: false },
  mobile: { width: 390, height: 844, mobile: true },
}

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
  return viewport.mobile ? 'mobile' : 'desktop'
}

/** 设备模式使用稳定的 CSS viewport，不随 Desktop 面板尺寸变化。 */
export function resolveBrowserViewModeViewport(
  mode: Exclude<BrowserViewMode, 'fullscreen'>
): BrowserViewportOptions {
  return { ...BrowserViewportByMode[mode] }
}

export function resolveBrowserViewModeForViewport(
  viewport: BrowserViewportOptions
): Nullable<BrowserViewMode> {
  const mode = viewport.mobile ? 'mobile' : 'desktop'
  const expectedViewport = BrowserViewportByMode[mode]
  return viewport.width === expectedViewport.width && viewport.height === expectedViewport.height
    ? mode
    : null
}
