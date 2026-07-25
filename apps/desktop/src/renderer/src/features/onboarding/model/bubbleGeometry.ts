import { isEmpty } from '@velaros-ai/core'

/**
 * 引导气泡几何计算（静态 tour 与 AI 动态引导共用）：
 * 聚光灯矩形、自动选边、视口收敛与事件层挖孔 clip-path。全部纯函数。
 */

export interface SpotlightRect {
  top: number
  left: number
  width: number
  height: number
}

export interface BubbleSize {
  width: number
  height: number
}

export type BubbleSide = 'top' | 'bottom' | 'left' | 'right'

export interface BubblePosition {
  top: number
  left: number
  side: BubbleSide
  arrowOffset: number
}

export type BubblePlacement = BubbleSide | 'auto'

export const BubbleGapPx = 30
export const ViewportPaddingPx = 28
const ArrowInsetPx = 18

/**
 * 把一个逻辑锚点的多个实际盒子合成一个聚光区域。
 * 用于 display: contents 一类本身没有布局盒子、但子按钮有真实坐标的控件组。
 */
export function unionSpotlightRects(
  rects: readonly SpotlightRect[]
): Nullable<SpotlightRect> {
  const visibleRects = rects.filter((rect) => rect.width > 0 && rect.height > 0)
  if (isEmpty(visibleRects)) return null

  const left = Math.min(...visibleRects.map((rect) => rect.left))
  const top = Math.min(...visibleRects.map((rect) => rect.top))
  const right = Math.max(...visibleRects.map((rect) => rect.left + rect.width))
  const bottom = Math.max(...visibleRects.map((rect) => rect.top + rect.height))
  return { top, left, width: right - left, height: bottom - top }
}

/** 入场「光圈收拢」用：把孔从外扩状态过渡到目标实位。 */
export function inflateSpotlightRect(spot: SpotlightRect, amount: number): SpotlightRect {
  return {
    top: spot.top - amount,
    left: spot.left - amount,
    width: spot.width + amount * 2,
    height: spot.height + amount * 2,
  }
}

/** 文字块 → 目标的发光引导线，按吸附方向取样式类。 */
export const ConnectorClassBySide = {
  top: 'connectorTop',
  bottom: 'connectorBottom',
  left: 'connectorLeft',
  right: 'connectorRight',
} as const satisfies Record<BubbleSide, string>

export function isSameSpotlightRect(a: Nullable<SpotlightRect>, b: SpotlightRect): boolean {
  if (!a) return false
  return (
    Math.abs(a.top - b.top) < 0.5 &&
    Math.abs(a.left - b.left) < 0.5 &&
    Math.abs(a.width - b.width) < 0.5 &&
    Math.abs(a.height - b.height) < 0.5
  )
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max < min ? min : max)
}

/** 自动选边：按候选顺序找第一个装得下的方向，全都装不下就用钳制后的 bottom。 */
export function computeBubblePosition(
  spot: SpotlightRect,
  bubble: BubbleSize,
  preferred: LooseOptional<BubblePlacement>
): BubblePosition {
  const viewportWidth = window.innerWidth
  const viewportHeight = window.innerHeight
  const centerX = spot.left + spot.width / 2
  const centerY = spot.top + spot.height / 2

  const candidates: BubbleSide[] =
    preferred && preferred !== 'auto'
      ? [preferred, 'bottom', 'top', 'right', 'left']
      : ['bottom', 'top', 'right', 'left']

  const positionFor = (side: BubbleSide): { top: number; left: number } => {
    switch (side) {
      case 'bottom':
        return {
          top: spot.top + spot.height + BubbleGapPx,
          left: clamp(
            centerX - bubble.width / 2,
            ViewportPaddingPx,
            viewportWidth - ViewportPaddingPx - bubble.width
          ),
        }
      case 'top':
        return {
          top: spot.top - BubbleGapPx - bubble.height,
          left: clamp(
            centerX - bubble.width / 2,
            ViewportPaddingPx,
            viewportWidth - ViewportPaddingPx - bubble.width
          ),
        }
      case 'right':
        return {
          top: clamp(
            centerY - bubble.height / 2,
            ViewportPaddingPx,
            viewportHeight - ViewportPaddingPx - bubble.height
          ),
          left: spot.left + spot.width + BubbleGapPx,
        }
      case 'left':
        return {
          top: clamp(
            centerY - bubble.height / 2,
            ViewportPaddingPx,
            viewportHeight - ViewportPaddingPx - bubble.height
          ),
          left: spot.left - BubbleGapPx - bubble.width,
        }
    }
  }

  const fits = (position: { top: number; left: number }): boolean => {
    if (position.top < ViewportPaddingPx) return false
    if (position.left < ViewportPaddingPx) return false
    if (position.top + bubble.height > viewportHeight - ViewportPaddingPx) return false
    return position.left + bubble.width <= viewportWidth - ViewportPaddingPx
  }

  const side = candidates.find((candidate) => fits(positionFor(candidate))) ?? 'bottom'
  const raw = positionFor(side)
  const position = {
    top: clamp(raw.top, ViewportPaddingPx, viewportHeight - ViewportPaddingPx - bubble.height),
    left: clamp(raw.left, ViewportPaddingPx, viewportWidth - ViewportPaddingPx - bubble.width),
  }

  const arrowOffset =
    side === 'top' || side === 'bottom'
      ? clamp(centerX - position.left, ArrowInsetPx, bubble.width - ArrowInsetPx)
      : clamp(centerY - position.top, ArrowInsetPx, bubble.height - ArrowInsetPx)

  return { ...position, side, arrowOffset }
}

/**
 * 遮罩层挖孔 clip-path：整屏矩形 + 目标处圆角孔（evenodd）。
 * 视觉与命中共用一条路径——孔内既不压暗虚化、点击也直达应用；
 * path 结构固定（同段数），孔位变化可被 CSS transition 平滑插值。
 */
export function buildScrimClipPath(spot: Nullable<SpotlightRect>, radius: number): string {
  const viewportWidth = window.innerWidth
  const viewportHeight = window.innerHeight
  const outer = `M0 0H${viewportWidth}V${viewportHeight}H0Z`
  // 锚点切换/懒加载期间把退化孔放到视口外：蒙层始终存在，同时保持 path 命令结构一致，
  // 新锚点出现时可以直接过渡为真实聚光孔，不会先整层退出再突然回来。
  const target = spot ?? { top: -2, left: -2, width: 1, height: 1 }

  const x = spot ? Math.max(target.left, 0) : target.left
  const y = spot ? Math.max(target.top, 0) : target.top
  const w = Math.max(target.width, 1)
  const h = Math.max(target.height, 1)
  const r = Math.min(radius, w / 2, h / 2)
  const hole =
    `M${x + r} ${y}` +
    `H${x + w - r}A${r} ${r} 0 0 1 ${x + w} ${y + r}` +
    `V${y + h - r}A${r} ${r} 0 0 1 ${x + w - r} ${y + h}` +
    `H${x + r}A${r} ${r} 0 0 1 ${x} ${y + h - r}` +
    `V${y + r}A${r} ${r} 0 0 1 ${x + r} ${y}Z`

  return `path(evenodd, "${outer} ${hole}")`
}
