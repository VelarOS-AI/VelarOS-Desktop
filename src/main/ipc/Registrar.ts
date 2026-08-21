import type { Result } from '@velaros-ai/core/result'
import type { IpcMainInvokeEvent } from 'electron'

import type { IpcRequestArgs, IpcRequestChannel, IpcResponse } from '@velaros/ipc'

type IpcResultResponseValue<C extends IpcRequestChannel> =
  IpcResponse<C> extends Result<infer Value> ? Value : never

type RegisterIpcResult = <C extends IpcRequestChannel>(
  channel: C,
  handler: (
    event: IpcMainInvokeEvent,
    ...args: IpcRequestArgs<C>
  ) => IpcResultResponseValue<C> | Promise<IpcResultResponseValue<C>>
) => void

// check:dead-export-ok 架构门直接核验这份 app-private IPC 注册契约，运行时不导入。
export type { RegisterIpcResult }
