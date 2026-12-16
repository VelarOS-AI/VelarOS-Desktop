import type { AppLocale } from '@velaros/ipc/protocol'

import type { ComputerSpacePort } from '@velaros-ai/capabilities/computer'
import { AppError } from '@velaros-ai/velaros/core/error'
import { createKeyedSerialQueue } from '@velaros-ai/velaros/core/utils/KeyedSerialQueue'

import { BackgroundComputer, type PointerFeedback } from './BackgroundComputer'

interface ControlIndicator {
  point(feedback: PointerFeedback): Promise<void>
  ready: Promise<void>
  close(): void
}

type ShowIndicator = (locale: AppLocale, stop: () => void) => ControlIndicator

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
    cancel: () => void
  ): {
    port: ComputerSpacePort
    close(): Promise<void>
  } {
    const computer = this.computer
    const lifetime = new AbortController()
    let indicator: ControlIndicator | undefined
    const queue = createKeyedSerialQueue()

    const close = async (): Promise<void> => {
      if (lifetime.signal.aborted) return
      signal.removeEventListener('abort', onAbort)
      lifetime.abort()
      if (this.owner === lifetime.signal) this.owner = undefined
      indicator?.close()
    }
    const onAbort = (): void => {
      void close()
    }
    const stop = (): void => {
      if (lifetime.signal.aborted) return
      void close()
      cancel()
    }
    // 只有绑定的控件可接收操作；三端均不向模型暴露物理输入端口。
    const background = new BackgroundComputer(computer, async (send, call) => {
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
    })
    return { port: background.port, close }
  }
}
