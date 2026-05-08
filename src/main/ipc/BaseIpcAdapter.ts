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
export abstract class BaseIpcAdapter implements IpcAdapter {
  private registered = false

  register(): void {
    if (this.registered) {
      return
    }

    this.registerHandlers()
    this.registered = true
  }

  protected abstract registerHandlers(): void

  protected handleResult<Args extends unknown[], Value>(
    channel: IpcChannel,
    handler: IpcHandler<Args, Value>
  ): void {
    ipcMain.handle(channel, (event, ...args: Args) =>
      Result.wrap(async (): Promise<Awaited<Value>> => await handler(event, ...args))
    )
  }

  protected handleResultRoutes(routes: readonly IpcResultRoute[]): void {
    for (const route of routes) {
      this.handleResult(route.channel, route.handler)
    }
  }

  protected handleRaw<Args extends unknown[], Value>(
    channel: IpcChannel,
    handler: IpcHandler<Args, Value>
  ): void {
    ipcMain.handle(channel, handler)
  }
}
