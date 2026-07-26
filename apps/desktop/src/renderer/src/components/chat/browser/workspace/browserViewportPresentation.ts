import type { BrowserViewportOptions } from '@velaros-ai/browser-core/contracts'

const EmulatedViewportGutter = 32
const FitViewportWidth = 1365
const BrowserScrollbarDisplayThickness = 6
const MinimumBrowserScrollbarLayoutThickness = 1
const MaximumBrowserScrollbarLayoutThickness = 8

export interface BrowserViewportPresentation {
  displayScale: number
  emulated: boolean
  layoutHeight: number
  layoutWidth: number
}

/** 让随页面一起缩放的移动端滚动条最终保持约 6px 的屏幕宽度。 */
export function resolveBrowserScrollbarLayoutThickness(displayScale: number): number {
  const normalizedScale = Number.isFinite(displayScale) && displayScale > 0 ? displayScale : 1
  return Math.min(
    MaximumBrowserScrollbarLayoutThickness,
    Math.max(
      MinimumBrowserScrollbarLayoutThickness,
      BrowserScrollbarDisplayThickness / normalizedScale
    )
  )
}

/**
 * 保持浏览器工作区外框尺寸不变，只在内部缩放目标 CSS viewport。
 * 浏览模式按宽度铺满；模型或用户显式设置的 viewport 同时受宽高约束；
 * 普通的 side-pane fit 维持原来的仅按宽度压缩语义。
 */
export function computeBrowserViewportPresentation(
  available: BrowserViewportOptions,
  viewport: Nullable<BrowserViewportOptions>,
  fitViewportWidth: boolean,
  fillViewportWidth = false
): BrowserViewportPresentation {
  if (viewport) {
    const availableWidth = Math.max(
      0,
      available.width - (fillViewportWidth ? 0 : EmulatedViewportGutter)
    )
    const availableHeight = Math.max(
      0,
      available.height - (fillViewportWidth ? 0 : EmulatedViewportGutter)
    )
    const displayScale = fillViewportWidth
      ? availableWidth > 0
        ? availableWidth / viewport.width
        : 1
      : availableWidth > 0 && availableHeight > 0
        ? Math.min(1, availableWidth / viewport.width, availableHeight / viewport.height)
        : 1
    return {
      displayScale,
      emulated: true,
      layoutHeight: viewport.height,
      layoutWidth: viewport.width,
    }
  }

  const shouldFit = fitViewportWidth && available.width > 0
  const displayScale = shouldFit ? Math.min(1, available.width / FitViewportWidth) : 1
  return {
    displayScale,
    emulated: false,
    layoutHeight:
      shouldFit && displayScale < 1 && available.height > 0
        ? available.height / displayScale
        : available.height,
    layoutWidth: shouldFit && displayScale < 1 ? FitViewportWidth : available.width,
  }
}
