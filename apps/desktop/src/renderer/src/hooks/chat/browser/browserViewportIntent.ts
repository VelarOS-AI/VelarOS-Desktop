import type { BrowserViewportOptions } from '@velaros-ai/browser-core/contracts'

function areBrowserViewportDimensionsEqual(
  left: Nullable<BrowserViewportOptions>,
  right: Nullable<BrowserViewportOptions>
): boolean {
  return !!left && !!right && left.width === right.width && left.height === right.height
}

/**
 * 浏览器工作区保持挂载时，内部 WebView 仍可能因返回主页等操作被重建。
 * 新 guest 可能没有 viewport，但工作区仍保留着明确的 PC、H5 或自定义分辨率意图；
 * 此时返回需要在新 guest 展示前重放的 viewport。
 */
export function resolveBrowserViewportIntentRestore(
  attachedViewport: Nullable<BrowserViewportOptions>,
  viewportIntent: Nullable<BrowserViewportOptions>
): Nullable<BrowserViewportOptions> {
  if (!viewportIntent || areBrowserViewportDimensionsEqual(attachedViewport, viewportIntent))
    return null

  return viewportIntent
}
