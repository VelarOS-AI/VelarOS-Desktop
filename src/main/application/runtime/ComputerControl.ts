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
interface ComputerUseApproval {
  approved: boolean
  message?: LooseOptional<string>
}

/** 虚拟光标无法完成动作时，通过 Platform 审批流程请求用户授权真实光标。 */
type AuthorizeComputerUse = (message: string, signal: AbortSignal) => Promise<ComputerUseApproval>

type ApprovalKind = 'module' | 'native'

function approvalMessage(kind: ApprovalKind, locale: AppLocale): string {
  const zh = locale.toLowerCase().startsWith('zh')
  if (kind === 'module')
    return zh
      ? '允许 VelarOS 使用「操作电脑」能力吗？\n\n整模块只需授权一次：之后优先用虚拟光标完成操作；虚拟光标做不到时，再单独请求使用真实鼠标和键盘。按 Esc 可随时暂停并交还控制权。'
      : 'Allow VelarOS to use Computer Use?\n\nYou approve the whole module once: operations prefer the virtual cursor, and actions it cannot perform ask separately to use your real mouse and keyboard. Press Esc to pause and take back control.'
  return zh
    ? '虚拟光标无法完成这个动作。允许 VelarOS 在本次使用中使用真实鼠标和键盘吗？鼠标指针可能被移动，按键和文字会发送到当前前台窗口。\n\n真实光标只需授权一次，不会按操作重复询问；按 Esc 可随时暂停并交还控制权。'
    : 'The virtual cursor cannot perform this action. Allow VelarOS to use your real mouse and keyboard? Your pointer may move, and keys or text go to the active window.\n\nThe real cursor is approved once, not per action; press Esc to pause and take back control.'
}

function deniedMessage(
  kind: ApprovalKind,
  locale: AppLocale,
  reason?: LooseOptional<string>
): string {
  const zh = locale.toLowerCase().startsWith('zh')
  const base =
    kind === 'module'
      ? zh
        ? '用户没有授权使用「操作电脑」能力'
        : 'The user did not authorize Computer Use'
      : zh
        ? '用户没有授权使用真实鼠标和键盘'
        : 'The user did not authorize real mouse and keyboard use'
  return reason ? `${base}：${reason}` : base
}

function handbackMessage(locale: AppLocale): string {
  return locale.toLowerCase().startsWith('zh')
    ? '用户按 Esc 暂停了电脑操控并收回控制权。请立即停止所有电脑操作，不要重试或改用其他方式继续；先用简短的话向用户说明当前进度，把控制权交还给用户并等待下一步指示。'
    : 'The user pressed Esc to pause computer control and took back control. Stop all computer operations now; do not retry or work around it. Briefly tell the user where things stand, hand control back and wait for their next instruction.'
}

/** helper 与退出快捷键全进程共享。首次输入才占用，跨模型回合保持到本次提交结束。 */
export class ComputerControl {
  private owner?: AbortSignal
  /** 整模块一次授权、真实光标一次授权；同一实例跨运行复用，不会按操作重复询问。 */
  private moduleApproved = false
  private nativeApproved = false

  public constructor(
    private readonly computer: ComputerSpacePort,
    private readonly show: ShowIndicator
  ) {}

  public open(
    signal: AbortSignal,
    locale: AppLocale = 'zh-CN',
    _cancel?: () => void,
    authorize?: AuthorizeComputerUse
  ): {
    port: ComputerSpacePort
    close(): Promise<void>
  } {
    const computer = this.computer
    const lifetime = new AbortController()
    let indicator: ControlIndicator | undefined
    const queue = createKeyedSerialQueue()
    // 始终优先虚拟光标；真实光标只在授权后用于虚拟光标做不到的动作。
    let usedNative = false
    let refusal: string | undefined
    let moduleApproval: Promise<void> | undefined
    let nativeApproval: Promise<void> | undefined
    let handback: string | undefined

    const close = async (): Promise<void> => {
      if (lifetime.signal.aborted) return
      signal.removeEventListener('abort', onAbort)
      lifetime.abort()
      if (this.owner === lifetime.signal) this.owner = undefined
      indicator?.close()
      if (usedNative) {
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
    // 按 Esc：立即停手并交还控制权；不中止整轮对话，模型收到消息后先暂停操作等待用户。
    const stop = (): void => {
      if (handback) return
      handback = handbackMessage(locale)
      void close()
    }
    // 整模块、真实光标各只授权一次（实例级）；走 Platform 审批，完全访问档自动放行。
    const ensureApproved = async (kind: ApprovalKind, active: AbortSignal): Promise<void> => {
      if (kind === 'module' ? this.moduleApproved : this.nativeApproved) return
      if (handback) throw new AppError('CANCELLED', handback)
      if (refusal) throw new AppError('PERMISSION', refusal)
      if (!authorize) {
        if (kind === 'module') this.moduleApproved = true
        else this.nativeApproved = true
        return
      }
      const request = authorize(approvalMessage(kind, locale), active).then((decision) => {
        active.throwIfAborted()
        if (decision.approved) {
          if (kind === 'module') this.moduleApproved = true
          else this.nativeApproved = true
          return
        }
        refusal = deniedMessage(kind, locale, decision.message)
        throw new AppError('PERMISSION', refusal)
      })
      if (kind === 'module') {
        moduleApproval ??= request.finally(() => {
          moduleApproval = undefined
        })
        await moduleApproval
      } else {
        nativeApproval ??= request.finally(() => {
          nativeApproval = undefined
        })
        await nativeApproval
      }
      active.throwIfAborted()
    }

    const dispatch = async <T>(
      send: (active: AbortSignal, indicator: ControlIndicator) => Promise<T>,
      call?: AbortSignal
    ): Promise<T> => {
      if (handback) throw new AppError('CANCELLED', handback)
      const active = AbortSignal.any([signal, lifetime.signal, ...(call ? [call] : [])])
      active.throwIfAborted()
      if (this.owner && this.owner !== lifetime.signal)
        throw new AppError('UNAVAILABLE', 'Another run is controlling the desktop.')
      if (authorize) {
        if (!this.moduleApproved) {
          try {
            await ensureApproved('module', active)
          } catch (error) {
            if (handback) throw new AppError('CANCELLED', handback)
            throw error
          }
        }
      } else {
        this.moduleApproved = true
      }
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
      return queue
        .run('pointer', async () => {
          if (handback) throw new AppError('CANCELLED', handback)
          active.throwIfAborted()
          return send(active, indicator!)
        })
        .catch((error) => {
          if (handback) throw new AppError('CANCELLED', handback)
          throw error
        })
    }

    // 只有绑定的控件可接收操作；虚拟光标不向模型暴露物理输入端口。
    const virtual = new BackgroundComputer(computer, dispatch).port

    // 始终优先虚拟光标；不支持的动作经一次真实光标授权后改用真实输入。
    const fallback = <T>(
      call: AbortSignal | undefined,
      supported: (call: AbortSignal | undefined) => Promise<T>,
      real: (active: AbortSignal) => Promise<T>
    ): Promise<T> =>
      supported(call).catch(async (error: unknown) => {
        if (handback) throw new AppError('CANCELLED', handback)
        if (!(error instanceof VirtualCursorUnavailable)) throw error
        if (!authorize) throw error
        const active = AbortSignal.any([signal, lifetime.signal, ...(call ? [call] : [])])
        active.throwIfAborted()
        try {
          await ensureApproved('module', active)
          await ensureApproved('native', active)
        } catch (approvalError) {
          if (handback) throw new AppError('CANCELLED', handback)
          throw approvalError
        }
        usedNative = true
        return dispatch((s) => real(s), call)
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
        usedNative
          ? dispatch((active) => computer.releaseInputs(active), call)
          : virtual.releaseInputs(call),
    }
    return { port, close }
  }
}
