import type {
  ComputerBounds,
  ComputerElementInput,
  ComputerMoveResult,
  ComputerPoint,
  ComputerScreenshot,
  ComputerSpacePort,
  ComputerTree,
  ComputerWindow,
} from '@velaros-ai/capabilities/computer'
import { isPresent } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'

export interface PointerFeedback {
  x: number
  y: number
  processId: number
  appName: string
  clip: Nullable<ComputerBounds>
  pressed: boolean
}

interface Indicator {
  point(feedback: Nullable<PointerFeedback>): Promise<void>
}

type Dispatch = <T>(
  send: (signal: AbortSignal, indicator: Indicator) => Promise<T>,
  call?: AbortSignal
) => Promise<T>

interface View {
  bounds: ComputerBounds
  displayId: number
  windowId: string
}

const MaxViews = 8
const BackgroundLimit =
  'Prefer windows → uiTree → invokeElement or setElementValue in the target window. Window move only shows a virtual pointer. Desktop move uses the real mouse. Window clicks, scroll and drag use Cua Driver background delivery with the latest window snapshot. Unsupported window actions never fall back to the foreground. Desktop clicks, focus, keyboard, desktop wheel and desktop drag use real input under the same conversation approval.'

type BackgroundPort = Pick<
  ComputerSpacePort,
  | 'capabilities'
  | 'screenshotWindow'
  | 'uiTree'
  | 'mouseMove'
  | 'click'
  | 'invokeElement'
  | 'setElementValue'
  | 'mouseDown'
  | 'drag'
  | 'scroll'
>

interface DriverWindow extends ComputerWindow {
  appName?: string
  zIndex?: LooseOptional<number>
}

/** 窗口截图只留绑定与几何。原始窗口坐标交给 Cua，绝不自动切换真实输入。 */
export class BackgroundComputer {
  private isolatedCapture?: boolean
  private readonly views = new Map<string, View>()
  private readonly trees = new Map<string, ComputerTree>()
  public readonly port: BackgroundPort

  public constructor(
    private readonly computer: ComputerSpacePort,
    dispatch: Dispatch
  ) {
    const unsupported = async (): Promise<never> => {
      throw new AppError('UNAVAILABLE', BackgroundLimit)
    }
    const pointer = async <T>(
      at: ComputerPoint,
      send: (signal: AbortSignal) => Promise<T>,
      call?: AbortSignal
    ): Promise<T> => {
      if (at.coordinateSpace !== 'window') return unsupported()
      const { point, view } = this.target(at.x, at.y, at.snapshotId)
      if (!this.isolatedCapture) return unsupported()
      return dispatch(
        (signal, indicator) =>
          this.perform(view.windowId, point, signal, indicator, () => send(signal), view.bounds),
        call
      )
    }
    this.port = {
      capabilities: async (s) => {
        const result = await computer.capabilities(s)
        this.isolatedCapture = result.captureMode === 'window'
        return { ...result, limitations: [...result.limitations, BackgroundLimit] }
      },
      screenshotWindow: async (v, s) => {
        if (this.isolatedCapture === undefined) await this.port.capabilities(s)
        const image = await computer.screenshotWindow(v, s)
        if (image.windowId !== v.windowId) throw stale()
        return this.remember(image, v.windowId)
      },
      uiTree: async (v, s) => {
        if (this.isolatedCapture === undefined) await this.port.capabilities(s)
        const tree = await computer.uiTree(v, s)
        if (tree.windowId !== v.windowId) throw stale()
        keep(this.trees, tree.treeId, tree)
        return tree
      },
      mouseMove: async (x, y, options, s) => {
        if (options?.coordinateSpace !== 'window') return unsupported()
        const { point, view } = this.target(x, y, options.snapshotId)
        return dispatch(async (signal, indicator) => {
          const target = await this.visible(view.windowId, point, signal, view.bounds)
          signal.throwIfAborted()
          await indicator.point({ x: point.x, y: point.y, ...target, pressed: false })
          signal.throwIfAborted()
          return point
        }, s)
      },
      click: async (x, y, options, s) => {
        if (options?.coordinateSpace !== 'window') return unsupported()
        return pointer(
          { x, y, coordinateSpace: 'window', snapshotId: options.snapshotId },
          (signal) => computer.click(x, y, options, signal),
          s
        )
      },
      scroll: (v, s) => pointer(v.at, (signal) => computer.scroll(v, signal), s),
      drag: async (v, s) => {
        if (
          v.from.coordinateSpace !== 'window' ||
          v.to.coordinateSpace !== 'window' ||
          v.from.snapshotId !== v.to.snapshotId
        )
          return unsupported()
        this.target(v.to.x, v.to.y, v.to.snapshotId)
        return pointer(v.from, (signal) => computer.drag(v, signal), s)
      },
      invokeElement: (v, s) =>
        dispatch(
          (signal, indicator) =>
            this.act(v, signal, indicator, () => computer.invokeElement(v, signal)),
          s
        ),
      setElementValue: (v, s) =>
        dispatch(
          (signal, indicator) =>
            this.act(v, signal, indicator, () => computer.setElementValue(v, signal)),
          s
        ),
      mouseDown: unsupported,
    }
  }

  private remember(image: ComputerScreenshot, windowId: string): ComputerScreenshot {
    const { originX: x, originY: y, width, height, displayId } = image
    for (const [id, view] of this.views) if (view.windowId === windowId) this.views.delete(id)
    keep(this.views, image.snapshotId, { bounds: { x, y, width, height }, displayId, windowId })
    return image
  }

  private target(
    x: number,
    y: number,
    snapshotId: string
  ): { point: ComputerMoveResult; view: View } {
    const view = this.views.get(snapshotId)
    if (!view) throw stale()
    const point: ComputerMoveResult = {
      x: view.bounds.x + x,
      y: view.bounds.y + y,
      coordinateSpace: 'window',
      snapshotId,
      displayId: view.displayId,
    }
    if (!contains(view.bounds, point)) throw stale()
    return { point, view }
  }

  private async act<T>(
    v: ComputerElementInput,
    signal: AbortSignal,
    indicator: Indicator,
    send: () => Promise<T>
  ): Promise<T> {
    const tree = this.trees.get(v.treeId)
    const node = tree?.nodes.find((n) => n.id === v.elementId)
    if (!tree || !node?.enabled) throw stale()
    const { x, y, width, height } = node.bounds
    const point = { x: Math.floor(x + width / 2), y: Math.floor(y + height / 2) }
    return this.perform(
      tree.windowId,
      point,
      signal,
      indicator,
      send,
      undefined,
      width <= 0 || height <= 0
    )
  }

  private async perform<T>(
    windowId: string,
    point: ComputerMoveResult,
    signal: AbortSignal,
    indicator: Indicator,
    send: () => Promise<T>,
    expected?: ComputerBounds,
    unlocated = false
  ): Promise<T> {
    const target = await this.visible(windowId, point, signal, expected)
    signal.throwIfAborted()
    const position = {
      x: point.x,
      y: point.y,
      processId: target.processId,
      appName: target.appName,
    }
    await indicator.point({ ...position, clip: unlocated ? null : target.clip, pressed: false })
    signal.throwIfAborted()
    // 绘制期间窗口可能移动或被遮挡。只向原控件发一次动作，不在动作完成后重画旧位置。
    const current = await this.visible(windowId, point, signal, expected)
    signal.throwIfAborted()
    if (target.processId !== current.processId) throw stale()
    await indicator.point({ ...position, clip: unlocated ? null : current.clip, pressed: true })
    signal.throwIfAborted()
    return send()
  }

  private async visible(
    windowId: string,
    point: ComputerMoveResult,
    signal: AbortSignal,
    expected?: ComputerBounds
  ): Promise<{ processId: number; appName: string; clip: Nullable<ComputerBounds> }> {
    const windows: DriverWindow[] = await this.computer.windows(signal)
    const index = windows.findIndex((w) => w.id === windowId)
    const target = windows[index]
    if (!target || (expected && !sameBounds(target.bounds, expected))) throw stale()
    // Cua 提供窗口层级时按其裁切。未提供层级的窗口保守处理，排除透明提示层。
    const blockers = windows.filter((w) => {
      if (w.id === windowId) return false
      if (w.processId === process.pid && w.title === 'VelarOS Computer Overlay') return false
      if (isPresent(w.zIndex) && isPresent(target.zIndex)) return w.zIndex > target.zIndex
      return true
    })
    return {
      processId: target.processId,
      appName: target.appName ?? '',
      clip: visibleRect(target.bounds, point, blockers),
    }
  }
}

// 保留包含落点的矩形，整枚箭头、阴影和点击光圈都要裁切，不能只检查尖端。
function visibleRect(
  bounds: ComputerBounds,
  point: ComputerMoveResult,
  blockers: ComputerWindow[]
): Nullable<ComputerBounds> {
  if (!contains(bounds, point)) return null
  let { x, y } = bounds
  let right = x + bounds.width
  let bottom = y + bounds.height
  for (const { bounds: b } of blockers) {
    const r = b.x + b.width
    const end = b.y + b.height
    if (r <= x || end <= y || b.x >= right || b.y >= bottom) continue
    if (point.x < b.x) right = b.x
    else if (point.x >= r) x = r
    else if (point.y < b.y) bottom = b.y
    else if (point.y >= end) y = end
    else return null
  }
  return { x, y, width: right - x, height: bottom - y }
}

function keep<T>(map: Map<string, T>, key: string, value: T): void {
  map.set(key, value)
  if (map.size > MaxViews) map.delete(map.keys().next().value!)
}
function contains(rect: ComputerBounds, point: ComputerMoveResult): boolean {
  return (
    point.x >= rect.x &&
    point.y >= rect.y &&
    point.x < rect.x + rect.width &&
    point.y < rect.y + rect.height
  )
}
function sameBounds(a: ComputerBounds, b: ComputerBounds): boolean {
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height
}
function stale(): AppError {
  return new AppError(
    'CONFLICT',
    'Window or control binding unavailable. Query uiTree and screenshotWindow again.'
  )
}
