import { logRuntime } from '@velaros-ai/core/logger'
import { Result, type Result as ResultValue } from '@velaros-ai/core/result'
import type { IpcMainEvent, IpcMainInvokeEvent } from 'electron'

import type { IpcRequestArgs, IpcRequestChannel, IpcResponse } from '@velaros/ipc'

import { validateIpcRequestArgs } from './RequestValidation'
import { assertTrustedIpcSender } from './SenderSecurity'
import { typedIpc } from './TypedIpc'

const log = logRuntime.tag('IpcEndpoint')

type Awaitable<T> = T | Promise<T>
type IpcRawHandler<C extends IpcRequestChannel> = (
  event: IpcMainInvokeEvent,
  ...args: IpcRequestArgs<C>
) => Awaitable<IpcResponse<C>>
type IpcResultHandler<C extends IpcRequestChannel> = (
  event: IpcMainInvokeEvent,
  ...args: IpcRequestArgs<C>
) => Awaitable<IpcResultResponseValue<C>>
type IpcSyncHandler<C extends IpcRequestChannel> = (
  event: IpcMainEvent,
  ...args: IpcRequestArgs<C>
) => IpcResponse<C>
type IpcSyncResultHandler<C extends IpcRequestChannel> = (
  event: IpcMainEvent,
  ...args: IpcRequestArgs<C>
) => IpcResultResponseValue<C>
type IpcResultResponseValue<C extends IpcRequestChannel> =
  IpcResponse<C> extends ResultValue<infer Value> ? Value : never

interface IpcResultRoute<C extends IpcRequestChannel = IpcRequestChannel> {
  channel: C
  handler: IpcResultHandler<C>
}

/** 主进程 IPC adapter 的最小契约，供 bootstrap 层配置表统一注册。 */
export interface IpcAdapter {
  register(): void
}

/**
 * IPC adapter 基类。
 *
 * Adapter 只声明通道和 service 调用；基类统一处理重复注册保护、Result 包装和
 * 少数 raw IPC 通道注册，避免每个 adapter 重复写 registered / Result.wrap 样板。
 */
abstract class IpcEndpoint implements IpcAdapter {
  private registered = false

  public register(): void {
    if (this.registered) return

    this.registerHandlers()
    this.registered = true
  }

  protected abstract registerHandlers(): void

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
    typedIpc.main.handle(
      channel,
      (event, ...args: IpcRequestArgs<C>) =>
        Result.wrap(async (): Promise<Awaited<IpcResultResponseValue<C>>> => {
          assertTrustedIpcSender(channel, event)
          const validatedArgs = validateIpcRequestArgs(channel, args)

          return handler(event, ...validatedArgs) as Promise<Awaited<IpcResultResponseValue<C>>>
        }) as Promise<IpcResponse<C>>
    )
  }

  /** 批量注册一组 Result 风格 handler。 */
  protected handleResultRoutes<const Routes extends readonly IpcResultRoute[]>(
    routes: Routes
  ): void {
    for (const route of routes) {
      this.handleResult(route.channel, route.handler)
    }
  }

  /**
   * 注册不做 Result 包装的原始 handler。
   *
   * 适用于流式/事件型通道（如 Chat_Send），错误以 IPC 原生 reject 形式返回；
   * 普通查询请优先使用 handleResult 以保持错误形态一致。
   */
  protected handleRaw<C extends IpcRequestChannel>(channel: C, handler: IpcRawHandler<C>): void {
    typedIpc.main.handle(channel, (event, ...args: IpcRequestArgs<C>) => {
      assertTrustedIpcSender(channel, event)
      const validatedArgs = validateIpcRequestArgs(channel, args)

      return handler(event, ...validatedArgs)
    })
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
    typedIpc.main.on(channel, (event, ...args: IpcRequestArgs<C>) => {
      try {
        assertTrustedIpcSender(channel, event)
        const validatedArgs = validateIpcRequestArgs(channel, args)
        event.returnValue = handler(event, ...validatedArgs)
      } catch (error) {
        event.returnValue = undefined
        log.caught('同步 IPC handler 失败，已回填 returnValue 解除 renderer 阻塞', error, {
          channel,
        })
      }
    })
  }

  /** 注册同步 sendSync handler，并将返回值包成 Result。 */
  protected handleSyncResult<C extends IpcRequestChannel>(
    channel: C,
    handler: IpcSyncResultHandler<C>
  ): void {
    typedIpc.main.on(channel, (event, ...args: IpcRequestArgs<C>) => {
      event.returnValue = Result.wrapSync(() => {
        assertTrustedIpcSender(channel, event)
        const validatedArgs = validateIpcRequestArgs(channel, args)

        return handler(event, ...validatedArgs)
      })
    })
  }
}

export { IpcEndpoint }
