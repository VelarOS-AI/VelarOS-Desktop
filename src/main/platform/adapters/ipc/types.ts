import type { Result as ResultValue } from '@velaros-ai/core/result'
import type { IpcMainEvent, IpcMainInvokeEvent } from 'electron'
import type { IpcRequestArgs, IpcRequestChannel, IpcResponse } from '@velaros/ipc'
import type { z } from 'zod'

export type Awaitable<T> = T | Promise<T>
export type IpcRawHandler<C extends IpcRequestChannel> = (
  event: IpcMainInvokeEvent,
  ...args: IpcRequestArgs<C>
) => Awaitable<IpcResponse<C>>
export type IpcResultHandler<C extends IpcRequestChannel> = (
  event: IpcMainInvokeEvent,
  ...args: IpcRequestArgs<C>
) => Awaitable<IpcResultResponseValue<C>>
export type IpcSyncHandler<C extends IpcRequestChannel> = (
  event: IpcMainEvent,
  ...args: IpcRequestArgs<C>
) => IpcResponse<C>
export type IpcSyncResultHandler<C extends IpcRequestChannel> = (
  event: IpcMainEvent,
  ...args: IpcRequestArgs<C>
) => IpcResultResponseValue<C>
export type IpcResultResponseValue<C extends IpcRequestChannel> =
  IpcResponse<C> extends ResultValue<infer Value> ? Value : never

export interface IpcResultRoute<C extends IpcRequestChannel = IpcRequestChannel> {
  channel: C
  handler: IpcResultHandler<C>
}

export interface IpcSenderEventLike {
  senderFrame?: LooseOptional<IpcSenderFrameLike>
  sender?: LooseOptional<{
    getURL?: () => string
  }>
}

export interface IpcSenderFrameLike {
  url?: string
  top?: LooseOptional<{
    url?: string
  }>
}

export interface IpcSenderSecurityOptions {
  trustedOrigins?: readonly string[]
}

export interface RendererIpcAdmissionInput {
  permission: string
  url?: LooseOptional<string>
  requestingUrl?: LooseOptional<string>
  embeddingOrigin?: LooseOptional<string>
}

export interface RendererIpcAdmissionOptions {
  trustedOrigins?: readonly string[]
}

export type IpcRequestArgsSchema = z.ZodType<unknown[]>
