export interface BrowserPreviewWorkArea {
  x: number
  y: number
  width: number
  height: number
}

export interface BrowserPreviewWindowBounds extends BrowserPreviewWorkArea {}

export const BrowserPreviewWindowDefaultSize = { width: 640, height: 398 } as const
export const BrowserPreviewWindowMinimumSize = { width: 320, height: 228 } as const
export const BrowserPreviewWindowChromeHeight = 38

/** 与浏览器 viewport 工具当前允许的 320×2160 到 3840×240 范围保持一致。 */
export const BrowserPreviewViewportAspectRatioRange = {
  minimum: 320 / 2160,
  maximum: 3840 / 240,
} as const

const BrowserPreviewWindowMargin = 24
const BrowserPreviewWindowCascadeStep = 24
const BrowserPreviewWindowMaxCascadeIndex = 5
const BrowserPreviewWindowMinimumPageShortEdge = 160

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(Math.max(value, minimum), maximum)
}

export function normalizeBrowserPreviewAspectRatio(aspectRatio: number): number {
  if (!Number.isFinite(aspectRatio) || aspectRatio <= 0) return 16 / 9
  return clamp(
    aspectRatio,
    BrowserPreviewViewportAspectRatioRange.minimum,
    BrowserPreviewViewportAspectRatioRange.maximum
  )
}

/**
 * 最小尺寸跟随页面比例变化。普通比例保留可读的短边；极端比例则优先保证窗口能完整落在屏幕内，
 * 而不是再次篡改页面比例。
 */
export function computeBrowserPreviewWindowMinimumSize({
  workArea,
  aspectRatio,
}: {
  workArea: BrowserPreviewWorkArea
  aspectRatio: number
}): Pick<BrowserPreviewWindowBounds, 'width' | 'height'> {
  const safeRatio = normalizeBrowserPreviewAspectRatio(aspectRatio)
  const maximumWidth = Math.max(1, workArea.width - BrowserPreviewWindowMargin * 2)
  const maximumHeight = Math.max(1, workArea.height - BrowserPreviewWindowMargin * 2)
  const maximumPageHeight = Math.max(1, maximumHeight - BrowserPreviewWindowChromeHeight)

  if (safeRatio >= 1) {
    const pageHeight = Math.min(
      BrowserPreviewWindowMinimumPageShortEdge,
      maximumPageHeight,
      maximumWidth / safeRatio
    )
    return {
      width: clamp(Math.round(pageHeight * safeRatio), 1, maximumWidth),
      height: clamp(Math.round(pageHeight + BrowserPreviewWindowChromeHeight), 1, maximumHeight),
    }
  }

  const pageWidth = Math.min(
    BrowserPreviewWindowMinimumPageShortEdge,
    maximumWidth,
    maximumPageHeight * safeRatio
  )
  return {
    width: clamp(Math.round(pageWidth), 1, maximumWidth),
    height: clamp(
      Math.round(pageWidth / safeRatio + BrowserPreviewWindowChromeHeight),
      1,
      maximumHeight
    ),
  }
}

/** 新画中画窗口从屏幕右下角向左上角逐级错位，天然形成可点击的叠放边缘。 */
export function computeBrowserPreviewWindowBounds(
  workArea: BrowserPreviewWorkArea,
  openWindowCount: number
): BrowserPreviewWindowBounds {
  const availableWidth = Math.max(1, workArea.width - BrowserPreviewWindowMargin * 2)
  const availableHeight = Math.max(1, workArea.height - BrowserPreviewWindowMargin * 2)
  const width = Math.min(BrowserPreviewWindowDefaultSize.width, availableWidth)
  const height = Math.min(BrowserPreviewWindowDefaultSize.height, availableHeight)
  const cascadeIndex = Math.max(0, openWindowCount) % (BrowserPreviewWindowMaxCascadeIndex + 1)
  const requestedOffset = cascadeIndex * BrowserPreviewWindowCascadeStep
  const maximumOffset = Math.max(
    0,
    Math.min(
      workArea.width - width - BrowserPreviewWindowMargin,
      workArea.height - height - BrowserPreviewWindowMargin
    )
  )
  const offset = Math.min(requestedOffset, maximumOffset)

  return {
    x: workArea.x + workArea.width - width - BrowserPreviewWindowMargin - offset,
    y: workArea.y + workArea.height - height - BrowserPreviewWindowMargin - offset,
    width,
    height,
  }
}

/** 保持窗口中心点附近不跳屏，并把自动比例变化后的窗口完整约束在当前屏幕内。 */
export function fitBrowserPreviewWindowToAspectRatio({
  bounds,
  workArea,
  aspectRatio,
}: {
  bounds: BrowserPreviewWindowBounds
  workArea: BrowserPreviewWorkArea
  aspectRatio: number
}): BrowserPreviewWindowBounds {
  const safeRatio = normalizeBrowserPreviewAspectRatio(aspectRatio)
  const maximumWidth = Math.max(1, workArea.width - BrowserPreviewWindowMargin * 2)
  const maximumHeight = Math.max(1, workArea.height - BrowserPreviewWindowMargin * 2)
  const minimumSize = computeBrowserPreviewWindowMinimumSize({ workArea, aspectRatio: safeRatio })
  let width = clamp(bounds.width, minimumSize.width, maximumWidth)
  let height = Math.round(width / safeRatio + BrowserPreviewWindowChromeHeight)

  if (height > maximumHeight) {
    height = maximumHeight
    width = Math.round((height - BrowserPreviewWindowChromeHeight) * safeRatio)
  }

  if (height < minimumSize.height) {
    height = minimumSize.height
    width = Math.round((height - BrowserPreviewWindowChromeHeight) * safeRatio)
  }

  width = clamp(width, 1, maximumWidth)
  height = clamp(height, 1, maximumHeight)

  const centerX = bounds.x + bounds.width / 2
  const centerY = bounds.y + bounds.height / 2
  const x = clamp(
    Math.round(centerX - width / 2),
    workArea.x + BrowserPreviewWindowMargin,
    workArea.x + workArea.width - BrowserPreviewWindowMargin - width
  )
  const y = clamp(
    Math.round(centerY - height / 2),
    workArea.y + BrowserPreviewWindowMargin,
    workArea.y + workArea.height - BrowserPreviewWindowMargin - height
  )

  return { x, y, width, height }
}
