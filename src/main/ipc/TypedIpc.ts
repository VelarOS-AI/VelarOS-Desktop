import { IpcEmitter, IpcListener } from '@electron-toolkit/typed-ipc/main'
import type { IpcMainEvent, IpcMainInvokeEvent, WebContents } from 'electron'

import type {
  IpcEventChannel,
  IpcEventPayload,
  IpcRequestArgs,
  IpcRequestChannel,
  IpcResponse,
  IpcToolkitMainEvents,
  IpcToolkitRendererEvents,
} from '@velaros/ipc'

type TypedMainHandle = <C extends IpcRequestChannel>(
  channel: C,
  listener: (
    event: IpcMainInvokeEvent,
    ...args: IpcRequestArgs<C>
  ) => IpcResponse<C> | Promise<IpcResponse<C>>
) => void

type TypedMainOn = <C extends IpcRequestChannel>(
  channel: C,
  listener: (event: IpcMainEvent, ...args: IpcRequestArgs<C>) => void | Promise<void>
) => void

type TypedRendererSend = <C extends IpcEventChannel>(
  sender: WebContents,
  channel: C,
  payload: IpcEventPayload<C>
) => void

const mainIpcListener = new IpcListener<IpcToolkitMainEvents>()
const rendererIpcEmitter = new IpcEmitter<IpcToolkitRendererEvents>()
const packageMainHandle = mainIpcListener.handle.bind(mainIpcListener) as (
  channel: string,
  listener: (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown
) => void
const packageMainOn = mainIpcListener.on.bind(mainIpcListener) as (
  channel: string,
  listener: (event: IpcMainEvent, ...args: unknown[]) => void | Promise<void>
) => void
const packageRendererSend = rendererIpcEmitter.send.bind(rendererIpcEmitter) as (
  sender: WebContents,
  channel: string,
  ...args: unknown[]
) => void

const typedIpc = {
  main: {
    handle: ((channel, listener) => {
      packageMainHandle(
        channel,
        listener as (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown
      )
    }) satisfies TypedMainHandle,
    on: ((channel, listener) => {
      packageMainOn(channel, listener as (event: IpcMainEvent, ...args: unknown[]) => void)
    }) satisfies TypedMainOn,
  },
  renderer: {
    send: ((sender, channel, payload) => {
      packageRendererSend(sender, channel, payload)
    }) satisfies TypedRendererSend,
  },
} as const

export { typedIpc }
