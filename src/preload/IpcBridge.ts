import type {
  IpcEventChannel,
  IpcEventPayload,
  IpcRequestArgs,
  IpcRequestChannel,
  IpcResponse,
} from '@velaros/ipc'
import { isKnownIpcChannel } from '@velaros/ipc'
import { type IpcRendererEvent, webUtils } from 'electron'

import { AppError } from '@velaros-ai/velaros/core/error'

type RendererIpcListener<C extends IpcEventChannel> = (
  event: IpcRendererEvent,
  payload: IpcEventPayload<C>
) => void

type RawIpcRendererListener = (event: IpcRendererEvent, ...args: unknown[]) => void

interface NarrowIpcRenderer {
  invoke(channel: string, ...args: unknown[]): Promise<unknown>
  send(channel: string, ...args: unknown[]): void
  sendSync(channel: string, ...args: unknown[]): unknown
  on(channel: string, listener: RawIpcRendererListener): unknown
  once(channel: string, listener: RawIpcRendererListener): unknown
  removeListener(channel: string, listener: RawIpcRendererListener): void
}

export interface RendererIpcBridge {
  /** Electron 32+ 的安全 File→本地路径桥；仅用于用户拖拽导入的文件。 */
  getPathForFile(file: File): string
  invoke<C extends IpcRequestChannel>(
    channel: C,
    ...args: IpcRequestArgs<C>
  ): Promise<IpcResponse<C>>
  send<C extends IpcRequestChannel>(channel: C, ...args: IpcRequestArgs<C>): void
  sendSync<C extends IpcRequestChannel>(channel: C, ...args: IpcRequestArgs<C>): IpcResponse<C>
  on<C extends IpcEventChannel>(channel: C, listener: RendererIpcListener<C>): () => void
  once<C extends IpcEventChannel>(channel: C, listener: RendererIpcListener<C>): () => void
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
    on: <C extends IpcEventChannel>(channel: C, listener: RendererIpcListener<C>): (() => void) => {
      assertKnownRendererIpcChannel(channel)

      const subscription: RawIpcRendererListener = (event, payload) =>
        listener(event, payload as IpcEventPayload<C>)

      ipcRenderer.on(channel, subscription)

      return () => ipcRenderer.removeListener(channel, subscription)
    },
    once: <C extends IpcEventChannel>(
      channel: C,
      listener: RendererIpcListener<C>
    ): (() => void) => {
      assertKnownRendererIpcChannel(channel)

      const subscription: RawIpcRendererListener = (event, payload) =>
        listener(event, payload as IpcEventPayload<C>)

      ipcRenderer.once(channel, subscription)

      return () => ipcRenderer.removeListener(channel, subscription)
    },
  }
}
