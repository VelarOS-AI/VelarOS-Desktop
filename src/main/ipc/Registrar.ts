import type { IpcMainInvokeEvent } from 'electron'

import type { Result } from '@velaros/core/result'

import type { IpcRequestArgs, IpcRequestChannel, IpcResponse } from '@shared/ipc-contracts'

type IpcResultResponseValue<C extends IpcRequestChannel> =
  IpcResponse<C> extends Result<infer Value> ? Value : never

type RegisterIpcResult = <C extends IpcRequestChannel>(
  channel: C,
  handler: (
    event: IpcMainInvokeEvent,
    ...args: IpcRequestArgs<C>
  ) => IpcResultResponseValue<C> | Promise<IpcResultResponseValue<C>>
) => void

export type { RegisterIpcResult }
