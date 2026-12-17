import type { AppLocale } from '@velaros/ipc/protocol'

import type { ComputerSpacePort } from '@velaros-ai/capabilities/computer'
import { Log } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import { createKeyedSerialQueue } from '@velaros-ai/velaros/core/utils/KeyedSerialQueue'

import {
  BackgroundComputer,
  VirtualCursorUnavailable,
  type PointerFeedback,
} from './BackgroundComputer'

interface ControlIndicator {
  point(feedback: PointerFeedback): Promise<void>
  ready: Promise<void>
  close(): void
}

type ShowIndicator = (locale: AppLocale, stop: () => void) => ControlIndicator

/** Platform 审批流程对「本次任务改用真实鼠标键盘」的回答。 */
interface NativeCursorApproval {
  approved: boolean
  message?: LooseOptional<string>
}

/** 虚拟光标无法完成动作时，通过 Platform 审批流程请求用户授权真实光标。 */
type AuthorizeNativeCursor = (message: string, signal: AbortSignal) => Promise<NativeCursorApproval>

function approvalMessage(locale: AppLocale): string {
  return locale.toLowerCase().startsWith('zh')
    ? '这个动作需要移动真实的鼠标或键盘，虚拟光标无法完成。\n\n允许 VelarOS 在本次任务中使用真实鼠标和键盘吗？允许后，鼠标指针可能被移动，按键和文字会发送到当前前台窗口；按 Esc 可随时停止。'
    : 'This action needs the real mouse or keyboard; the virtual cursor cannot perform it.\n\nAllow VelarOS to use your real mouse and keyboard for this task? Your pointer may move, and keys or text will go to the active window. Press Esc to stop at any time.'
}

function deniedMessage(locale: AppLocale, reason?: LooseOptional<string>): string {
  const base = locale.toLowerCase().startsWith('zh')
    ? '用户没有授权在本次任务中使用真实鼠标和键盘'
    : 'The user did not authorize real mouse and keyboard use for this task'
  return reason ? `${base}：${reason}` : base
}

/** helper 与退出快捷键全进程共享。首次输入才占用，跨模型回合保持到本次提交结束。 */
export class ComputerControl {
  private owner?: AbortSignal

  public constructor(
    private readonly computer: ComputerSpacePort,
    private readonly show: ShowIndicator
  ) {}

  public open(
    signal: AbortSignal,
    locale: AppLocale = 'zh-CN',
    cancel: () => void,
    authorize?: AuthorizeNativeCursor
  ): {
    port: ComputerSpacePort
    close(): Promise<void>
  } {
    const computer = this.computer
    const lifetime = new AbortController()
    let indicator: ControlIndicator | undefined
    const queue = createKeyedSerialQueue()
    // 每轮从虚拟光标开始；只有 Platform 审批（或完全访问自动放行）后才切到真实光标。
    let native = false
    let refusal: string | undefined
    let approval: Promise<void> | undefined

    const close = async (): Promise<void> => {
      if (lifetime.signal.aborted) return
      signal.removeEventListener('abort', onAbort)
      lifetime.abort()
      if (this.owner === lifetime.signal) this.owner = undefined
      indicator?.close()
      if (native) {
        try {
          await computer.releaseInputs()
        } catch (error) {
          Log.tag('ComputerControl').caught('释放真实鼠标和键盘失败', error)
        }
      }
    }
    const onAbort = (): void => {
      void close()
    }
    const stop = (): void => {
      if (lifetime.signal.aborted) return
      void close()
      cancel()
    }
    const dispatch = async <T>(
      send: (active: AbortSignal, indicator: ControlIndicator) => Promise<T>,
      call?: AbortSignal
    ): Promise<T> => {
      const active = AbortSignal.any([signal, lifetime.signal, ...(call ? [call] : [])])
      active.throwIfAborted()
      if (this.owner && this.owner !== lifetime.signal)
        throw new AppError('UNAVAILABLE', 'Another run is controlling the desktop.')
      try {
        if (!indicator) {
          this.owner = lifetime.signal
          signal.addEventListener('abort', onAbort, { once: true })
          indicator = this.show(locale, stop)
        }
        await indicator.ready
      } catch (error) {
        await close()
        throw error
      }
      return queue.run('pointer', async () => {
        active.throwIfAborted()
        return send(active, indicator!)
      })
    }

    // 只有绑定的控件可接收操作；虚拟光标不向模型暴露物理输入端口。
    const virtual = new BackgroundComputer(computer, dispatch).port

    const useRealCursor = async (
      unavailable: unknown,
      call: AbortSignal | undefined
    ): Promise<void> => {
      const active = AbortSignal.any([signal, lifetime.signal, ...(call ? [call] : [])])
      active.throwIfAborted()
      if (!authorize) throw unavailable
      if (native) return
      if (refusal) throw new AppError('PERMISSION', refusal)
      approval ??= authorize(approvalMessage(locale), active)
        .then((decision) => {
          active.throwIfAborted()
          if (decision.approved) {
            native = true
            return
          }
          refusal = deniedMessage(locale, decision.message)
          throw new AppError('PERMISSION', refusal)
        })
        .finally(() => {
          approval = undefined
        })
      await approval
      active.throwIfAborted()
    }

    // 虚拟光标不支持的动作先经 Platform 审批，再交给真实光标执行；被拒绝或没有审批入口时失败。
    const fallback = <T>(
      call: AbortSignal | undefined,
      supported: (call: AbortSignal | undefined) => Promise<T>,
      real: (active: AbortSignal) => Promise<T>
    ): Promise<T> =>
      supported(call).catch(async (error: unknown) => {
        if (!(error instanceof VirtualCursorUnavailable)) throw error
        await useRealCursor(error, call)
        return dispatch((active) => real(active), call)
      })

    const port: ComputerSpacePort = {
      ...virtual,
      click: (x, y, options, call) =>
        fallback(
          call,
          (s) => virtual.click(x, y, options, s),
          (s) => computer.click(x, y, options, s)
        ),
      focusWindow: (v, call) =>
        fallback(
          call,
          (s) => virtual.focusWindow(v, s),
          (s) => computer.focusWindow(v, s)
        ),
      typeText: (text, call) =>
        fallback(
          call,
          (s) => virtual.typeText(text, s),
          (s) => computer.typeText(text, s)
        ),
      key: (keys, call) =>
        fallback(
          call,
          (s) => virtual.key(keys, s),
          (s) => computer.key(keys, s)
        ),
      keyDown: (v, call) =>
        fallback(
          call,
          (s) => virtual.keyDown(v, s),
          (s) => computer.keyDown(v, s)
        ),
      keyUp: (v, call) =>
        fallback(
          call,
          (s) => virtual.keyUp(v, s),
          (s) => computer.keyUp(v, s)
        ),
      mouseDown: (v, call) =>
        fallback(
          call,
          (s) => virtual.mouseDown(v, s),
          (s) => computer.mouseDown(v, s)
        ),
      mouseUp: (v, call) =>
        fallback(
          call,
          (s) => virtual.mouseUp(v, s),
          (s) => computer.mouseUp(v, s)
        ),
      drag: (v, call) =>
        fallback(
          call,
          (s) => virtual.drag(v, s),
          (s) => computer.drag(v, s)
        ),
      scroll: (v, call) =>
        fallback(
          call,
          (s) => virtual.scroll(v, s),
          (s) => computer.scroll(v, s)
        ),
      releaseInputs: (call) =>
        native
          ? dispatch((active) => computer.releaseInputs(active), call)
          : virtual.releaseInputs(call),
    }
    return { port, close }
  }
}
