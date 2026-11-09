import type { BrowserViewportOptions } from '@velaros-ai/capabilities/browser/contracts'

export type BrowserViewportResizeDirection = 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w' | 'nw'

export interface BrowserViewportResizeDrag {
  direction: BrowserViewportResizeDirection
  displayScale: number
  pointerId: number
  startViewport: BrowserViewportOptions
  startX: number
  startY: number
  viewport: BrowserViewportOptions
}

export const BrowserViewportResizeDirections: BrowserViewportResizeDirection[] = [
  'n',
  'ne',
  'e',
  'se',
  's',
  'sw',
  'w',
  'nw',
]

const MinimumBrowserViewportWidth = 320
const MaximumBrowserViewportWidth = 3840
const MinimumBrowserViewportHeight = 240
const MaximumBrowserViewportHeight = 2160

function clampBrowserViewportDimension(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, Math.round(value)))
}

/** 画布保持居中，所以拖动一侧时使用双倍视觉位移，让手柄跟随指针。 */
export function resolveDraggedBrowserViewport(
  drag: BrowserViewportResizeDrag,
  clientX: number,
  clientY: number
): BrowserViewportOptions {
  const scale = Math.max(0.01, drag.displayScale)
  const horizontalDelta = ((clientX - drag.startX) * 2) / scale
  const verticalDelta = ((clientY - drag.startY) * 2) / scale
  const changesWidth = drag.direction.includes('e') || drag.direction.includes('w')
  const changesHeight = drag.direction.includes('n') || drag.direction.includes('s')
  const widthDelta = drag.direction.includes('w') ? -horizontalDelta : horizontalDelta
  const heightDelta = drag.direction.includes('n') ? -verticalDelta : verticalDelta

  return {
    ...drag.startViewport,
    width: changesWidth
      ? clampBrowserViewportDimension(
          drag.startViewport.width + widthDelta,
          MinimumBrowserViewportWidth,
          MaximumBrowserViewportWidth
        )
      : drag.startViewport.width,
    height: changesHeight
      ? clampBrowserViewportDimension(
          drag.startViewport.height + heightDelta,
          MinimumBrowserViewportHeight,
          MaximumBrowserViewportHeight
        )
      : drag.startViewport.height,
  }
}

export function resolveKeyboardResizedBrowserViewport(
  viewport: BrowserViewportOptions,
  key: 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'ArrowDown',
  step: number
): BrowserViewportOptions {
  return {
    ...viewport,
    width:
      key === 'ArrowLeft' || key === 'ArrowRight'
        ? clampBrowserViewportDimension(
            viewport.width + (key === 'ArrowRight' ? step : -step),
            MinimumBrowserViewportWidth,
            MaximumBrowserViewportWidth
          )
        : viewport.width,
    height:
      key === 'ArrowUp' || key === 'ArrowDown'
        ? clampBrowserViewportDimension(
            viewport.height + (key === 'ArrowDown' ? step : -step),
            MinimumBrowserViewportHeight,
            MaximumBrowserViewportHeight
          )
        : viewport.height,
  }
}
