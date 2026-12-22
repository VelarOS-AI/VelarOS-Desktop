import { z } from 'zod'

import { isArray, isNumber, isPresent, isString } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'

import { CuaCapability } from '../../domain/rules/CuaCapability'
import type { CuaDriver, CuaResult, PointerFeedback } from '../../domain/types/CuaTypes'

const DefaultDragDurationMs = 360
const MaxDragPreviewMs = 600
const rect = z.object({
  x: z.number(),
  y: z.number(),
  width: z.number().positive(),
  height: z.number().positive(),
})
const windowInfo = z.object({
  pid: z.number().int().positive(),
  window_id: z.number().int(),
  app_name: z.string(),
  bounds: rect,
  title: z.string().optional(),
  z_index: z.number().nullish(),
  is_on_screen: z.boolean().optional(),
  minimized: z.boolean().nullish(),
  on_current_space: z.boolean().nullish(),
})
const element = z.object({
  element_token: z.string(),
  frame: z
    .object({ x: z.number(), y: z.number(), w: z.number(), h: z.number() })
    .nullish()
    .catch(null),
})
const destination = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('window'),
      pid: z.number().int().positive(),
      window_id: z.number().int(),
    })
    .strict(),
  z.object({ kind: z.literal('desktop'), display_id: z.literal('primary') }).strict(),
])
type WindowInfo = z.infer<typeof windowInfo>
type Bounds = z.infer<typeof rect>
type Point = { x: number; y: number }
interface Observation {
  window: Nullable<WindowInfo>
  pixels: Nullable<{ width: number; height: number }>
  tokens: Map<string, Nullable<Point>>
}
type Paint = (feedback: Nullable<PointerFeedback>) => Promise<void>

function stale(): AppError {
  return new AppError(
    'CONFLICT',
    'Refresh get_window_state or get_desktop_state for this target before acting.'
  )
}
function matches(a: WindowInfo, b: WindowInfo): boolean {
  return (
    a.pid === b.pid &&
    a.window_id === b.window_id &&
    a.app_name === b.app_name &&
    sameBounds(a.bounds, b.bounds)
  )
}
function sameBounds(r: Bounds, s: Bounds): boolean {
  return r.x === s.x && r.y === s.y && r.width === s.width && r.height === s.height
}

// 只缓存最近一次观察。图片经附件通道交付，原图像素坐标原样传给 Cua。
function observe(result: CuaResult, window: Nullable<WindowInfo>): Observation {
  const { data, images } = result
  const width = data.screenshot_width,
    height = data.screenshot_height
  const capture = rect.optional().safeParse(data.window_bounds)
  const pixels =
    images.length &&
    data.screenshot_frame_valid !== false &&
    capture.success &&
    (!window || !capture.data || sameBounds(capture.data, window.bounds)) &&
    isNumber(width) &&
    width > 0 &&
    isNumber(height) &&
    height > 0
      ? { width, height }
      : null
  const tokens = new Map<string, Nullable<Point>>()
  if (window && isArray(data.elements)) {
    for (const item of data.elements) {
      const value = element.safeParse(item)
      if (!value.success) continue
      const { element_token, frame } = value.data
      tokens.set(
        element_token,
        frame && frame.w > 0 && frame.h > 0
          ? { x: Math.floor(frame.x + frame.w / 2), y: Math.floor(frame.y + frame.h / 2) }
          : null
      )
    }
  }
  return { window, pixels, tokens }
}

function actionPointer(
  name: string,
  input: Record<string, unknown>,
  view: Observation
): Nullable<Point & Pick<PointerFeedback, 'motion'>> {
  const token = input.element_token
  if (isPresent(token)) {
    if (!isString(token) || !view.tokens.has(token) || !view.window) throw stale()
    if (input.target || isPresent(input.x) || isPresent(input.y))
      throw new AppError('VALIDATION', 'Use either element_token or target with coordinates.')
    const point = view.tokens.get(token)
    return point ? { ...point, motion: pointerMotion(name, input) } : null
  }
  const parsed = destination.safeParse(input.target)
  if (!parsed.success)
    throw new AppError('VALIDATION', 'Provide an exact Cua target or element_token.')
  const target = parsed.data
  const w = view.window
  if (
    target.kind === 'window'
      ? !w || target.pid !== w.pid || target.window_id !== w.window_id
      : w !== null
  )
    throw stale()
  const pixel = (x: unknown, y: unknown): Point => {
    const size = view.pixels
    if (
      !size ||
      !isNumber(x) ||
      !isNumber(y) ||
      x < 0 ||
      y < 0 ||
      x >= size.width ||
      y >= size.height
    )
      throw stale()
    if (!w) return { x, y }
    const b = w.bounds
    return {
      x: Math.floor(b.x + (x * b.width) / size.width),
      y: Math.floor(b.y + (y * b.height) / size.height),
    }
  }
  if (name === 'drag') {
    const to = pixel(input.to_x, input.to_y)
    const duration = isNumber(input.duration_ms)
      ? Math.min(input.duration_ms, MaxDragPreviewMs)
      : DefaultDragDurationMs
    return { ...pixel(input.from_x, input.from_y), motion: { kind: 'drag', to, duration } }
  }
  if (name === 'click' || name === 'move_cursor' || isPresent(input.x) || isPresent(input.y))
    return { ...pixel(input.x, input.y), motion: pointerMotion(name, input) }
  return null
}

function pointerMotion(name: string, input: Record<string, unknown>): PointerFeedback['motion'] {
  const { count, direction } = input
  switch (name) {
    case 'move_cursor':
      return { kind: 'move' }
    case 'click':
      return { kind: 'click', count: count === 2 || count === 3 ? count : 1 }
    case 'scroll':
      if (
        direction === 'up' ||
        direction === 'down' ||
        direction === 'left' ||
        direction === 'right'
      )
        return { kind: 'scroll', direction }
      throw new AppError('VALIDATION', 'Invalid scroll direction.')
    default:
      return { kind: 'text' }
  }
}

/** 驱动决定如何执行。宿主只限定本次观察的目标、输入模式和状态栏可见区域。 */
export class CuaSession {
  private view?: Observation
  public constructor(private readonly driver: CuaDriver) {}

  public async call(
    name: string,
    input: Record<string, unknown>,
    signal: AbortSignal,
    paint: Paint
  ): Promise<CuaResult> {
    if (!CuaCapability.methods.includes(name)) throw new AppError('VALIDATION', 'Unknown Cua tool.')
    switch (name) {
      case 'check_permissions':
        return this.driver.call(name, {}, signal)
      case 'list_windows':
        return this.driver.call(name, { ...input, on_screen_only: true }, signal)
      case 'get_desktop_state': {
        this.view = undefined
        const result = await this.driver.call(name, { max_image_dimension: 1600, ...input }, signal)
        if (!result.images.length) throw stale()
        this.view = observe(result, null)
        return result
      }
      case 'get_window_state': {
        this.view = undefined
        const target = await this.find(input.pid, input.window_id, signal)
        const result = await this.driver.call(
          name,
          { max_image_dimension: 1600, ...input, tree_format: 'elements' },
          signal
        )
        const { pid, window_id } = result.data
        if (pid !== target.window.pid || window_id !== target.window.window_id) throw stale()
        if (!matches(target.window, (await this.find(pid, window_id, signal)).window)) throw stale()
        this.view = observe(result, target.window)
        return result
      }
    }
    const view = this.view
    if (!view) throw stale()
    const point = actionPointer(name, input, view)
    const w = view.window
    if (w) {
      const feedback = async (showPointer: boolean): Promise<PointerFeedback> => {
        const { window, windows } = await this.find(w.pid, w.window_id, signal)
        if (!matches(w, window)) throw stale()
        return {
          ...(point ?? { x: 0, y: 0, motion: { kind: 'text' } }),
          processId: w.pid,
          appName: w.app_name,
          clip: showPointer && point ? visibleRect(window, point, windows) : null,
        }
      }
      // 首次绘制先确保状态条和退出键就绪，复核遮挡后再播放一次动作。
      await paint(await feedback(false))
      signal.throwIfAborted()
      await paint(await feedback(true))
    } else await paint(null)
    signal.throwIfAborted()
    // 即使拒绝或超时也不能拿同一帧再次点按。按键返回只解释为投递结果。
    this.view = undefined
    const args = { ...input }
    if (name === 'type_text') args.literal = true
    if (name !== 'set_value' && !(w && name === 'move_cursor'))
      args.delivery_mode = w ? 'background' : 'foreground'
    return this.driver.call(name, args, signal)
  }

  private async find(pid: unknown, id: unknown, signal: AbortSignal) {
    const { data } = await this.driver.call('list_windows', { on_screen_only: true }, signal)
    const windows: WindowInfo[] = []
    if (isArray(data.windows)) {
      for (const row of data.windows) {
        const parsed = windowInfo.safeParse(row)
        if (
          parsed.success &&
          parsed.data.is_on_screen !== false &&
          !parsed.data.minimized &&
          parsed.data.on_current_space !== false
        )
          windows.push(parsed.data)
      }
    }
    const window = windows.find((item) => item.pid === pid && item.window_id === id)
    if (!window) throw stale()
    return { window, windows }
  }
}

// 裁切整枚光标和阴影。层级未知时按可能遮挡处理。
function visibleRect(target: WindowInfo, point: Point, windows: WindowInfo[]): Nullable<Bounds> {
  let { x, y, width, height } = target.bounds
  let right = x + width,
    bottom = y + height
  if (point.x < x || point.x >= right || point.y < y || point.y >= bottom) return null
  for (const w of windows) {
    if (w === target || (w.pid === process.pid && w.title === 'VelarOS Computer Overlay')) continue
    if (isPresent(w.z_index) && isPresent(target.z_index) && w.z_index < target.z_index) continue
    const b = w.bounds,
      r = b.x + b.width,
      end = b.y + b.height
    if (r <= x || end <= y || b.x >= right || b.y >= bottom) continue
    if (point.x < b.x) right = b.x
    else if (point.x >= r) x = r
    else if (point.y < b.y) bottom = b.y
    else if (point.y >= end) y = end
    else return null
  }
  return { x, y, width: right - x, height: bottom - y }
}
