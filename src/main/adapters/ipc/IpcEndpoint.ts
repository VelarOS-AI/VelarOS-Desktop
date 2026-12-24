import type { IpcRequestArgs, IpcRequestChannel, IpcResponse } from '@velaros/ipc'
import type { IpcMainInvokeEvent } from 'electron'

import { isEmpty } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import { logRuntime } from '@velaros-ai/velaros/core/logger'
import { Result } from '@velaros-ai/velaros/core/result'

import { typedIpc } from './IpcTransport'
import { resolveTrustedRendererIpcOrigins } from './rendererPolicy'
import { validateIpcRequestArgs } from './requestSchemas'
import { assertTrustedIpcSender } from './senderPolicy'
import type {
  IpcRawHandler,
  IpcResultHandler,
  IpcResultResponseValue,
  IpcSyncHandler,
  IpcSyncResultHandler,
} from './types'

/** 主进程 IPC adapter 的最小契约，供 bootstrap 层配置表统一注册。 */
export interface IpcAdapter {
  register(): () => void
}

/**
 * IPC adapter 基类。
 *
 * Adapter 只声明通道和 service 调用；基类统一处理重复注册保护、Result 包装和
 * 少数 raw IPC 通道注册，避免每个 adapter 重复写 registered / Result.wrap 样板。
 */
abstract class IpcEndpoint implements IpcAdapter {
  private readonly trustedOrigins = resolveTrustedRendererIpcOrigins(process.env)
  private readonly endpointLog = logRuntime.tag('IpcEndpoint')
  private release?: () => void
  private readonly registrations: Array<() => void> = []

  public register(): () => void {
    if (this.release) return this.release
    const release = (): void => {
      if (this.release !== release) return
      this.release = undefined
      const failures: unknown[] = []
      for (const dispose of this.registrations.splice(0).reverse()) {
        try {
          dispose()
          // @arch-guard:suspend code-style/require-error-logging 理由：单个释放失败不中断其余释放，错误收进 failures，循环后以 AggregateError 抛给调用方。
        } catch (error) {
          failures.push(error)
        }
      }
      if (!isEmpty(failures)) throw new AggregateError(failures, 'IPC endpoint cleanup failed.')
    }
    this.release = release
    try {
      this.registerHandlers()
    } catch (error) {
      try {
        release()
      } catch (cleanupError) {
        throw new AggregateError([error, cleanupError], 'IPC endpoint registration failed.')
      }
      throw error
    }
    return release
  }

  protected abstract registerHandlers(): void

  /** 将领域事件订阅与本次 IPC 注册一起回收；注册失败时也会释放。 */
  protected onRelease(dispose: () => void): void {
    this.registrations.push(dispose)
  }

  /**
   * 注册返回值经 Result 包装的 IPC handler。
   *
   * handler 抛出的错误会被 Result.wrap 转换成 `{ ok: false, error }`；
   * 适用于查询/命令式接口，让 renderer 用统一的 ok/error 形态消费。
   */
  protected handleResult<C extends IpcRequestChannel>(
    channel: C,
    handler: IpcResultHandler<C>
  ): void {
    this.registrations.push(
      typedIpc.main.handle(
        channel,
        (event, ...args: IpcRequestArgs<C>) =>
          Result.wrap(async (): Promise<Awaited<IpcResultResponseValue<C>>> => {
            assertTrustedIpcSender(channel, event, { trustedOrigins: this.trustedOrigins })
            const validatedArgs = validateIpcRequestArgs(channel, args)

            return handler(event, ...validatedArgs) as Promise<Awaited<IpcResultResponseValue<C>>>
          }) as Promise<IpcResponse<C>>
      )
    )
  }

  /** 将长操作绑定到发起页面和通道的生命周期。 */
  protected handleCancellableResult<C extends IpcRequestChannel>(
    channel: C,
    handler: (
      event: IpcMainInvokeEvent,
      signal: AbortSignal,
      ...args: IpcRequestArgs<C>
    ) => Promise<IpcResultResponseValue<C>>
  ): void {
    const lifetime = new AbortController()
    this.onRelease(() => lifetime.abort(new AppError('CANCELLED', 'IPC channel closed')))
    this.handleResult(channel, async (event, ...args) => {
      const sender = event.sender
      const caller = new AbortController()
      const cancel = (): void => caller.abort(new AppError('CANCELLED', 'IPC caller closed'))
      const navigate = (
        details: Electron.Event<Electron.WebContentsDidStartNavigationEventParams>
      ): void => {
        if (details.isMainFrame && !details.isSameDocument) cancel()
      }
      sender.once('destroyed', cancel)
      sender.once('render-process-gone', cancel)
      sender.on('did-start-navigation', navigate)
      try {
        const signal = AbortSignal.any([caller.signal, lifetime.signal])
        signal.throwIfAborted()
        return await handler(event, signal, ...args)
      } finally {
        sender.removeListener('destroyed', cancel)
        sender.removeListener('render-process-gone', cancel)
        sender.removeListener('did-start-navigation', navigate)
      }
    })
  }

  /**
   * 注册不做 Result 包装的原始 handler。
   *
   * 适用于流式/事件型通道（如 Chat_Send），错误以 IPC 原生 reject 形式返回；
   * 普通查询请优先使用 handleResult 以保持错误形态一致。
   */
  protected handleRaw<C extends IpcRequestChannel>(channel: C, handler: IpcRawHandler<C>): void {
    this.registrations.push(
      typedIpc.main.handle(channel, (event, ...args: IpcRequestArgs<C>) => {
        assertTrustedIpcSender(channel, event, { trustedOrigins: this.trustedOrigins })
        const validatedArgs = validateIpcRequestArgs(channel, args)

        return handler(event, ...validatedArgs)
      })
    )
  }

  /** 单向事件校验后交付；拒绝时记录错误，不影响后续请求。 */
  protected handleEvent<C extends IpcRequestChannel>(
    channel: C,
    handler: (event: Electron.IpcMainEvent, ...args: IpcRequestArgs<C>) => void
  ): void {
    this.registrations.push(
      typedIpc.main.on(channel, (event, ...args: IpcRequestArgs<C>) => {
        try {
          assertTrustedIpcSender(channel, event, { trustedOrigins: this.trustedOrigins })
          handler(event, ...validateIpcRequestArgs(channel, args))
        } catch (error) {
          this.endpointLog.caught('IPC event rejected', error, { channel })
        }
      })
    )
  }

  /**
   * 注册同步 sendSync handler，返回值不额外包 Result。
   *
   * `sendSync` 会**阻塞 renderer** 直到 `event.returnValue` 被赋值，因此这里的每一条
   * 控制流都必须落到赋值上：来源校验或参数校验抛出时若不回填返回值，渲染进程会卡在
   * `beforeunload` 的同步落盘调用上（这几条通道恰恰全在退出前落盘路径上），
   * 最坏情况是窗口关不掉。失败按「不落盘」处理并打 error 日志，但绝不静默挂起。
   */
  protected handleSync<C extends IpcRequestChannel>(channel: C, handler: IpcSyncHandler<C>): void {
    this.registrations.push(
      typedIpc.main.on(channel, (event, ...args: IpcRequestArgs<C>) => {
        try {
          assertTrustedIpcSender(channel, event, { trustedOrigins: this.trustedOrigins })
          const validatedArgs = validateIpcRequestArgs(channel, args)
          event.returnValue = handler(event, ...validatedArgs)
        } catch (error) {
          event.returnValue = undefined
          this.endpointLog.caught(
            '同步 IPC handler 失败，已回填 returnValue 解除 renderer 阻塞',
            error,
            {
              channel,
            }
          )
        }
      })
    )
  }

  /** 注册同步 sendSync handler，并将返回值包成 Result。 */
  protected handleSyncResult<C extends IpcRequestChannel>(
    channel: C,
    handler: IpcSyncResultHandler<C>
  ): void {
    this.registrations.push(
      typedIpc.main.on(channel, (event, ...args: IpcRequestArgs<C>) => {
        event.returnValue = Result.wrapSync(() => {
          assertTrustedIpcSender(channel, event, { trustedOrigins: this.trustedOrigins })
          const validatedArgs = validateIpcRequestArgs(channel, args)

          return handler(event, ...validatedArgs)
        })
      })
    )
  }
}

export { IpcEndpoint }
