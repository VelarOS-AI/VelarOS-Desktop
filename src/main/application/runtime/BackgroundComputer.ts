import type {
  ComputerBounds,
  ComputerElementInput,
  ComputerMoveOptions,
  ComputerMoveResult,
  ComputerScreenshot,
  ComputerSpacePort,
  ComputerTree,
} from '@velaros-ai/capabilities/computer'
import { AppError } from '@velaros-ai/velaros/core/error'

export interface PointerFeedback {
  x: number
  y: number
  covered: boolean
  pressed: boolean
}

interface Indicator {
  point(feedback: PointerFeedback): Promise<void>
}

type Dispatch = <T>(
  send: (signal: AbortSignal, indicator: Indicator) => Promise<T>,
  call?: AbortSignal
) => Promise<T>

interface View {
  bounds: ComputerBounds
  displayId: number
  windowId?: string
  tree?: ComputerTree
}

const MaxViews = 8
const BackgroundLimit =
  'Background control: use windows → uiTree → invokeElement or setElementValue. A single left click is bound to a unique accessible button in an isolated window capture; for visible-region captures use element IDs. Move only animates the virtual pointer. Other clicks, focus, keyboard, wheel and drag need the real cursor: call them normally and the app asks the user for approval (full-access mode uses it directly).'
/** 虚拟光标不支持的动作；ComputerControl 据此经 Platform 审批后改用真实光标。 */
export class VirtualCursorUnavailable extends AppError {
  public constructor() {
    super('UNAVAILABLE', BackgroundLimit)
  }
}

const ButtonRoles = new Set([
  'AXButton',
  'AXCheckBox',
  'AXRadioButton',
  'AXLink',
  'AXMenuButton',
  'AXPopUpButton',
])

/** 每轮只保存窗口及控件身份，不保存截图字节。坐标只用于展示和选择已观察的控件，绝不用于原生输入。 */
export class BackgroundComputer {
  private isolatedCapture?: boolean
  private readonly views = new Map<string, View>()
  private readonly trees = new Map<string, ComputerTree>()
  public readonly port: ComputerSpacePort

  public constructor(
    private readonly computer: ComputerSpacePort,
    dispatch: Dispatch
  ) {
    const unsupported = async (): Promise<never> => {
      throw new VirtualCursorUnavailable()
    }
    this.port = {
      ensureAvailable: () => computer.ensureAvailable(),
      capabilities: async (s) => {
        const result = await computer.capabilities(s)
        this.isolatedCapture = result.captureMode === 'window'
        return { ...result, limitations: [...result.limitations, BackgroundLimit] }
      },
      windows: (s) => computer.windows(s),
      record: (v, s) => computer.record(v, s),
      screenshot: async (s) => this.remember(await computer.screenshot(s)),
      screenshotWindow: async (v, s) => {
        if (this.isolatedCapture === undefined) await this.port.capabilities(s)
        const image = await computer.screenshotWindow(v, s)
        if (image.windowId !== v.windowId) throw stale()
        return this.remember(image)
      },
      uiTree: async (v, s) => {
        const tree = await computer.uiTree(v, s)
        if (tree.windowId !== v.windowId) throw stale()
        keep(this.trees, tree.treeId, tree)
        return tree
      },
      mouseMove: (x, y, options, s) =>
        dispatch(async (signal, indicator) => {
          const { point, view } = this.target(x, y, options)
          const covered = view?.windowId
            ? await this.covered(view.windowId, point, signal, view.bounds)
            : false
          signal.throwIfAborted()
          await indicator.point({ x: point.x, y: point.y, covered, pressed: false })
          return point
        }, s),
      click: async (x, y, options, s) => {
        if (
          options?.coordinateSpace !== 'window' ||
          (options.button ?? 'left') !== 'left' ||
          (options.count ?? 1) !== 1
        )
          return unsupported()
        const { point, view } = this.target(x, y, options)
        // 只使用截图之前已观察到的树，不在点击时重新命中前台或替换控件。
        const tree = view?.tree
        if (!view || !tree || tree.truncated || tree.warnings.length) return unsupported()
        const matches = tree.nodes.filter(
          (n) => ButtonRoles.has(n.role) && contains(n.bounds, point)
        )
        const node = matches[0]
        if (matches.length !== 1 || !node?.enabled) return unsupported()
        await dispatch(async (signal, indicator) => {
          await this.perform(
            tree.windowId,
            point,
            signal,
            indicator,
            () => computer.invokeElement({ treeId: tree.treeId, elementId: node.id }, signal),
            view.bounds
          )
        }, s)
        return { ...point, count: 1, button: 'left' }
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
      focusWindow: unsupported,
      typeText: unsupported,
      key: unsupported,
      keyDown: unsupported,
      keyUp: unsupported,
      mouseDown: unsupported,
      mouseUp: unsupported,
      drag: unsupported,
      scroll: unsupported,
      releaseInputs: async () => ({ held: [], released: [], leaseMs: 0 }),
    }
  }

  private remember(image: ComputerScreenshot): ComputerScreenshot {
    const { originX: x, originY: y, width, height, displayId, windowId } = image
    // Windows/X11 的截图含遮挡窗口像素，不能把可见像素解释为背后窗口的点击意图。
    const tree =
      windowId && this.isolatedCapture
        ? [...this.trees.values()].reverse().find((item) => item.windowId === windowId)
        : undefined
    const bounds = { x, y, width, height }
    keep(this.views, image.snapshotId, {
      bounds,
      displayId,
      windowId,
      tree: tree && sameBounds(tree.nodes[0]?.bounds, bounds) ? tree : undefined,
    })
    return image
  }

  private target(
    x: number,
    y: number,
    options?: ComputerMoveOptions
  ): { point: ComputerMoveResult; view?: View } {
    if (!options || !options.coordinateSpace || options.coordinateSpace === 'global')
      return { point: { x, y, coordinateSpace: 'global' } }
    const { snapshotId, coordinateSpace } = options
    if (!snapshotId) throw stale()
    const view = this.views.get(snapshotId)
    if (!view || Boolean(view.windowId) !== (coordinateSpace === 'window')) throw stale()
    const point = {
      x: view.bounds.x + x,
      y: view.bounds.y + y,
      coordinateSpace,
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
    const covered = (await this.covered(windowId, point, signal, expected)) || unlocated
    signal.throwIfAborted()
    const position = { x: point.x, y: point.y, covered }
    await indicator.point({ ...position, pressed: false })
    signal.throwIfAborted()
    // 移动期间可能切换前台、关闭窗口或按下 Esc。只对原控件执行，拒绝改投新目标。
    const nowCovered = (await this.covered(windowId, point, signal, expected)) || unlocated
    signal.throwIfAborted()
    const result = await send()
    if (!signal.aborted) await indicator.point({ ...position, covered: nowCovered, pressed: true })
    return result
  }

  // 遮挡只影响反馈位置，不改变动作接收者。
  private async covered(
    windowId: string,
    point: ComputerMoveResult,
    signal: AbortSignal,
    expected?: ComputerBounds
  ): Promise<boolean> {
    const windows = await this.computer.windows(signal)
    const target = windows.find((w) => w.id === windowId)
    if (!target || (expected && !sameBounds(target.bounds, expected))) throw stale()
    // Windows UIA 不保证枚举顺序；在可能有重叠时保守地将光标停靠到状态条。
    if (!this.isolatedCapture)
      return (
        !contains(target.bounds, point) ||
        windows.some(
          (w) => w.id !== windowId && contains(w.bounds, point) && w.processId !== process.pid
        )
      )
    return windows.find((w) => contains(w.bounds, point))?.id !== windowId
  }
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
function sameBounds(a: ComputerBounds | undefined, b: ComputerBounds): boolean {
  return !!a && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height
}
function stale(): AppError {
  return new AppError(
    'CONFLICT',
    'Window or control binding unavailable. Query uiTree and screenshotWindow again.'
  )
}
