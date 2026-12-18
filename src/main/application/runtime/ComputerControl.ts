import type { AppLocale } from '@velaros/ipc/protocol'

import { Log } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import { createKeyedSerialQueue } from '@velaros-ai/velaros/core/utils/KeyedSerialQueue'

import type { CuaDriver, CuaPort, PointerFeedback } from '../../domain/types/CuaTypes'
import { CuaSession } from './CuaSession'

interface ControlIndicator {
  point(feedback: Nullable<PointerFeedback>, apps: readonly string[]): Promise<void>
  ready: Promise<void>
  close(): void
}

interface ControlOwner {
  stop(): void
  processes: Map<number, Nullable<string>>
  current: Nullable<string>
  desktop: boolean
}

type ShowIndicator = (
  locale: AppLocale,
  stop: () => void,
  pause: (paused: boolean) => void
) => ControlIndicator

/** 只有确认卡上的明确同意才能跨轮复用。 */
interface ComputerUseApproval {
  approved: boolean
  userConfirmed: boolean
  message?: LooseOptional<string>
}

/** 观察与输入共用本会话的一次授权。 */
type AuthorizeComputerUse = (message: string, signal: AbortSignal) => Promise<ComputerUseApproval>

function approvalMessage(locale: AppLocale): string {
  return locale.toLowerCase().startsWith('zh')
    ? '允许 VelarOS 在本会话中操作电脑吗？\n\nVelarOS 可以查看窗口和屏幕截图，会优先在目标窗口内使用虚拟光标。需要时也可使用真实鼠标和键盘，输入会发往当前前台窗口。本会话后续操作不再询问。可在状态条暂停或继续，按 Esc 可停止操控。'
    : 'Allow VelarOS to use your computer in this conversation?\n\nVelarOS can inspect windows and capture your screen. It prefers a virtual cursor inside the target window and can also use your real mouse and keyboard. Physical input goes to the active window. This approval covers later turns in this conversation. Pause or resume from the status bar. Press Esc to stop.'
}

function deniedMessage(locale: AppLocale, reason?: LooseOptional<string>): string {
  const zh = locale.toLowerCase().startsWith('zh')
  const base = zh ? '用户没有授权使用「操作电脑」能力' : 'The user did not authorize Computer Use'
  return reason ? base + (zh ? '：' : ': ') + reason : base
}

function handbackMessage(locale: AppLocale): string {
  return locale.toLowerCase().startsWith('zh')
    ? '用户按 Esc 停止了本轮电脑操控并收回控制权。请立即停止所有电脑操作，不要重试或改用其他方式继续。向用户简报进度并等待下一步指示。'
    : 'The user pressed Esc to stop computer control and took back control. Stop all computer operations now. Do not retry or work around it. Briefly tell the user where things stand, hand control back and wait for their next instruction.'
}

/** 锁和退出快捷键全进程共享。首次输入才占用，跨模型回合保持到本次提交结束。 */
export class ComputerControl {
  private readonly owners = new Set<ControlOwner>()
  private indicator?: ControlIndicator
  private paused = false
  private readonly waiting = new Set<() => void>()
  private readonly painting = createKeyedSerialQueue()
  private readonly confirmed = new Set<string>()

  public constructor(
    private readonly createDriver: () => CuaDriver,
    private readonly show: ShowIndicator
  ) {}

  public forgetSession(sessionId: string): void {
    this.confirmed.delete(sessionId)
  }

  public open(
    sessionId: string,
    signal: AbortSignal,
    locale: AppLocale = 'zh-CN',
    authorize: AuthorizeComputerUse
  ): {
    port: CuaPort
    close(): Promise<void>
  } {
    let driver: CuaDriver | undefined
    let session: CuaSession | undefined
    const lifetime = new AbortController()
    const queue = createKeyedSerialQueue()
    let approval: Promise<void> | undefined
    let handback: string | undefined

    let closing: Promise<void> | undefined
    const close = (): Promise<void> => {
      if (closing) return closing
      signal.removeEventListener('abort', onAbort)
      lifetime.abort()
      // 驱动退出后才解锁，禁止两个任务同时下发真实输入。
      closing = queue.run('pointer', async () => {
        try {
          await driver?.close()
        } catch (error) {
          Log.tag('ComputerControl').caught('关闭 Cua Driver 失败', error)
        }
        if (!this.owners.delete(owner)) return
        if (this.owners.size) await this.paint(null)
        else {
          this.indicator?.close()
          this.indicator = undefined
          this.setPaused(false)
        }
      })
      return closing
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
    const owner: ControlOwner = { stop, processes: new Map(), desktop: false, current: null }
    // 同一会话只有一个活动运行。并发操作共享确认卡，拒绝只在这一轮生效。
    const authorizeRun = async (active: AbortSignal): Promise<void> => {
      const decision = await authorize(approvalMessage(locale), active)
      active.throwIfAborted()
      if (!decision.approved)
        throw new AppError('PERMISSION', deniedMessage(locale, decision.message))
      if (decision.userConfirmed) this.confirmed.add(sessionId)
    }

    const approvedSignal = async (call?: AbortSignal): Promise<AbortSignal> => {
      if (handback) throw new AppError('CANCELLED', handback)
      const active = AbortSignal.any([signal, lifetime.signal, ...(call ? [call] : [])])
      active.throwIfAborted()
      if (!this.confirmed.has(sessionId)) {
        approval ??= authorizeRun(active)
        await approval
        active.throwIfAborted()
      }
      if (this.paused && !this.owners.has(owner))
        throw new AppError('UNAVAILABLE', 'Computer control is paused.')
      try {
        await this.waitForResume(active)
      } catch (error) {
        if (handback) throw new AppError('CANCELLED', handback)
        throw error
      }
      active.throwIfAborted()
      return active
    }

    const point = async (
      feedback: Nullable<PointerFeedback>,
      active: AbortSignal
    ): Promise<void> => {
      const pid = feedback?.processId ?? null
      const name = feedback?.appName || null
      active.throwIfAborted()
      this.acquire(owner, pid, name)
      try {
        if (!this.indicator)
          this.indicator = this.show(
            locale,
            () => {
              for (const controller of this.owners) controller.stop()
            },
            (paused) => this.setPaused(paused)
          )
        await this.indicator.ready
        active.throwIfAborted()
        await this.paint(feedback)
        await this.waitForResume(active)
      } catch (error) {
        // 关闭会等队尾，不能在当前操作中等待自身。
        if (!active.aborted) void close()
        throw error
      }
    }

    const port: CuaPort = {
      call: async (name, input, call) => {
        const active = await approvedSignal(call)
        active.throwIfAborted()
        signal.addEventListener('abort', onAbort, { once: true })
        return queue
          .run('pointer', async () => {
            await this.waitForResume(active)
            active.throwIfAborted()
            driver ??= this.createDriver()
            session ??= new CuaSession(driver)
            const result = await session.call(name, input, active, (feedback) =>
              point(feedback, active)
            )
            active.throwIfAborted()
            return result
          })
          .catch((error) => {
            if (handback) throw new AppError('CANCELLED', handback)
            throw error
          })
      },
    }
    return { port, close }
  }

  private setPaused(paused: boolean): void {
    if (this.paused === paused) return
    this.paused = paused
    if (!paused) {
      for (const resume of this.waiting) resume()
    }
  }

  private async waitForResume(signal: AbortSignal): Promise<void> {
    while (this.paused) {
      signal.throwIfAborted()
      await new Promise<void>((resolve) => {
        const wake = (): void => {
          signal.removeEventListener('abort', wake)
          this.waiting.delete(wake)
          resolve()
        }
        this.waiting.add(wake)
        signal.addEventListener('abort', wake, { once: true })
      })
      signal.throwIfAborted()
    }
  }

  // 检查与登记之间没有异步间隙。同一进程的所有窗口、同一应用的不同进程均互斥。
  private acquire(owner: ControlOwner, pid: Nullable<number>, name: Nullable<string>): void {
    const desktop = pid === null || pid <= 0
    for (const other of this.owners) {
      if (owner === other) continue
      if (other.desktop || desktop)
        throw new AppError('UNAVAILABLE', 'Another conversation is controlling the computer.')
      if (
        (pid !== null && other.processes.has(pid)) ||
        (name && [...other.processes.values()].includes(name))
      )
        throw new AppError('UNAVAILABLE', 'Another conversation is controlling this application.')
    }
    if (pid !== null) owner.processes.set(pid, name)
    owner.desktop ||= desktop
    owner.current = pid === null ? null : (name ?? '')
    this.owners.add(owner)
  }

  private paint(feedback: Nullable<PointerFeedback>): Promise<void> {
    return this.painting.run('status', async () => {
      const apps: string[] = []
      for (const owner of this.owners) {
        if (owner.current !== null) apps.push(owner.current)
      }
      await this.indicator?.point(feedback, apps)
    })
  }
}
