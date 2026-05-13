import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import type { IpcChannel } from '@shared/constants/ipc'
import { Result } from '@shared/result'

type IpcHandler<Args extends unknown[], Value> = (event: IpcMainInvokeEvent, ...args: Args) => Value

export interface IpcResultRoute<Args extends unknown[] = unknown[], Value = unknown> {
  channel: IpcChannel
  handler: IpcHandler<Args, Value>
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

  register(): void {
    if (this.registered) {
      return
    }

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
  protected handleResult<Args extends unknown[], Value>(
    channel: IpcChannel,
    handler: IpcHandler<Args, Value>
  ): void {
    ipcMain.handle(channel, (event, ...args: Args) =>
      Result.wrap(async (): Promise<Awaited<Value>> => await handler(event, ...args))
    )
  }

  /** 批量注册一组 Result 风格 handler。 */
  protected handleResultRoutes(routes: readonly IpcResultRoute[]): void {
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
  protected handleRaw<Args extends unknown[], Value>(
    channel: IpcChannel,
    handler: IpcHandler<Args, Value>
  ): void {
    ipcMain.handle(channel, handler)
  }
}

export { IpcEndpoint, IpcEndpoint as BaseIpcAdapter }
