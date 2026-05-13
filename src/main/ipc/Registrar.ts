import type { IpcMainInvokeEvent } from 'electron'
import type { IpcChannel } from '@shared/constants/ipc'

type RegisterIpcResult = <Args extends unknown[], Value>(
  channel: IpcChannel,
  handler: (event: IpcMainInvokeEvent, ...args: Args) => Value,
) => void

export type { RegisterIpcResult }
