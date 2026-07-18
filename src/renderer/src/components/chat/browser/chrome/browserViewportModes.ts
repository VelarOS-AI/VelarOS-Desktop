import type { BrowserViewportOptions } from '@velaros/core/types'

export type BrowserViewportMode = 'desktop' | 'mobile'

export const BrowserViewportByMode: Record<BrowserViewportMode, BrowserViewportOptions> = {
  desktop: { width: 1440, height: 900 },
  mobile: { width: 390, height: 844 },
}

const DesktopDefaultMinimumWidth = 768
const BrowserHeaderActionsCollapseWidth = 680

export function resolveDefaultBrowserViewportMode(availableWidth: number): BrowserViewportMode {
  return availableWidth >= DesktopDefaultMinimumWidth ? 'desktop' : 'mobile'
}

export function resolveBrowserViewportMode(
  viewport: Nullable<BrowserViewportOptions>
): BrowserViewportMode {
  if (!viewport) return 'desktop'
  return viewport.width >= DesktopDefaultMinimumWidth ? 'desktop' : 'mobile'
}

export function shouldCollapseBrowserHeaderActions(availableWidth: number): boolean {
  return availableWidth > 0 && availableWidth < BrowserHeaderActionsCollapseWidth
}
