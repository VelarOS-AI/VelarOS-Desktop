import type { BrowserViewportOptions } from '@velaros-ai/capabilities/browser/contracts'

const EmulatedViewportGutter = 32

interface BrowserViewportPresentation {
  displayScale: number
  emulated: boolean
  layoutHeight: number
  layoutWidth: number
}

/**
 * 保持浏览器工作区外框尺寸不变，只在内部缩放目标 CSS viewport。
 * 固定 viewport 同时受宽高约束、只缩小不放大并在工作区居中。
 */
export function computeBrowserViewportPresentation(
  available: BrowserViewportOptions,
  viewport: Nullable<BrowserViewportOptions>
): BrowserViewportPresentation {
  if (viewport) {
    const availableWidth = Math.max(0, available.width - EmulatedViewportGutter)
    const availableHeight = Math.max(0, available.height - EmulatedViewportGutter)
    const displayScale =
      availableWidth > 0 && availableHeight > 0
        ? Math.min(1, availableWidth / viewport.width, availableHeight / viewport.height)
        : 1
    return {
      displayScale,
      emulated: true,
      layoutHeight: viewport.height,
      layoutWidth: viewport.width,
    }
  }

  return {
    displayScale: 1,
    emulated: false,
    layoutHeight: available.height,
    layoutWidth: available.width,
  }
}
