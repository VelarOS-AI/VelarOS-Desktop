/**
 * 游戏舞台的**画面几何**：把「工程声明的画布」摆进「壳给的那块地」。
 *
 * ## 为什么不直接用浏览器空间那套 `computeBrowserViewportPresentation`
 * 那一套的缩放是 `Math.min(1, …)` —— 网页永远不放大，只在放不下时压缩。游戏画布不是网页：
 * 一份 320×180 的像素画布在 1200px 宽的舞台里保持 1× 会缩成邮票，而放大恰恰是像素游戏的
 * 正常观看方式。改那个函数会顺带改浏览器空间的行为，所以这里只借它的**表达形式**
 * （布局尺寸 + transform 缩放 + CSS 变量），不借它的缩放语义。
 */

/** 缩放梯；「适应」之外只走这几档，避免出现 87% 这种没人想要的值。 */
const GameStageZoomSteps = [0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4] as const

/** `'fit'` = 跟着舞台大小走；数字 = 用户钉死的倍率。 */
export type GameStageZoom = 'fit' | number

/** 「适应」允许放大的上限：再大就只是把马赛克摊开，没有信息增量。 */
const MaxFitScale = 3
/** 画面四周留白，让 letterbox 边看得出来是刻意留的，而不是没铺满。 */
const StageGutter = 24
const MinScale = 0.05

interface GameStageViewportPresentation {
  /** 画面框的 CSS 布局尺寸（= 画布尺寸），transform 之前。 */
  readonly layoutWidth: number
  readonly layoutHeight: number
  /** 实际显示倍率；徽标上那个百分比取的就是它。 */
  readonly displayScale: number
}

interface GameStageSize {
  readonly width: number
  readonly height: number
}

export function resolveGameStageViewport(
  available: GameStageSize,
  canvas: GameStageSize,
  zoom: GameStageZoom
): GameStageViewportPresentation {
  const layoutWidth = Math.max(1, Math.round(canvas.width))
  const layoutHeight = Math.max(1, Math.round(canvas.height))
  const fitScale = resolveFitScale(available, layoutWidth, layoutHeight)
  const displayScale = zoom === 'fit' ? fitScale : clampScale(zoom)
  return { layoutWidth, layoutHeight, displayScale }
}

function resolveFitScale(available: GameStageSize, width: number, height: number): number {
  // 还没量到舞台尺寸（首帧）时按 1× 渲染：宁可闪一帧原尺寸，也不要先算出一个 0 倍再跳。
  if (available.width <= 0 || available.height <= 0) return 1
  return clampScale(
    Math.min(
      MaxFitScale,
      (available.width - StageGutter) / width,
      (available.height - StageGutter) / height
    )
  )
}

function clampScale(scale: number): number {
  if (!Number.isFinite(scale)) return 1
  return Math.min(GameStageZoomSteps.at(-1) ?? 4, Math.max(MinScale, scale))
}

/** 在缩放梯上挪一格。`from` 传当前**实际**倍率，于是从「适应」起步也能自然接上。 */
export function stepGameStageZoom(from: number, direction: 'in' | 'out'): number {
  const steps = GameStageZoomSteps
  if (direction === 'in') return steps.find((step) => step > from + 0.001) ?? steps.at(-1) ?? from
  return [...steps].reverse().find((step) => step < from - 0.001) ?? steps[0] ?? from
}
