import type {
  IpcEventChannel,
  IpcEventPayload,
  IpcRequestArgs,
  IpcRequestChannel,
  IpcResponse,
  RendererIpcBridge,
} from '@velaros/ipc'
import { isKnownIpcChannel } from '@velaros/ipc'
import { type IpcRendererEvent, webUtils } from 'electron'

import { AppError } from '@velaros-ai/velaros/core/error'

type RawIpcRendererListener = (event: IpcRendererEvent, ...args: unknown[]) => void

interface NarrowIpcRenderer {
  invoke(channel: string, ...args: unknown[]): Promise<unknown>
  send(channel: string, ...args: unknown[]): void
  sendSync(channel: string, ...args: unknown[]): unknown
  on(channel: string, listener: RawIpcRendererListener): unknown
  removeListener(channel: string, listener: RawIpcRendererListener): void
}

function assertKnownRendererIpcChannel(channel: string): void {
  if (isKnownIpcChannel(channel)) return

  throw new AppError('IPC', `未知 IPC channel: ${channel}`, undefined, { channel })
}

export function createRendererIpcBridge(ipcRenderer: NarrowIpcRenderer): RendererIpcBridge {
  return {
    getPathForFile: (file: File): string => webUtils.getPathForFile(file),
    invoke: async <C extends IpcRequestChannel>(
      channel: C,
      ...args: IpcRequestArgs<C>
    ): Promise<IpcResponse<C>> => {
      assertKnownRendererIpcChannel(channel)

      return (await ipcRenderer.invoke(channel, ...args)) as IpcResponse<C>
    },
    send: <C extends IpcRequestChannel>(channel: C, ...args: IpcRequestArgs<C>): void => {
      assertKnownRendererIpcChannel(channel)
      ipcRenderer.send(channel, ...args)
    },
    sendSync: <C extends IpcRequestChannel>(
      channel: C,
      ...args: IpcRequestArgs<C>
    ): IpcResponse<C> => {
      assertKnownRendererIpcChannel(channel)

      return ipcRenderer.sendSync(channel, ...args) as IpcResponse<C>
    },
    on: <C extends IpcEventChannel>(
      channel: C,
      listener: (payload: IpcEventPayload<C>) => void
    ): (() => void) => {
      assertKnownRendererIpcChannel(channel)

      const subscription: RawIpcRendererListener = (_event, payload) =>
        listener(payload as IpcEventPayload<C>)

      ipcRenderer.on(channel, subscription)

      return () => ipcRenderer.removeListener(channel, subscription)
    },
  }
}
