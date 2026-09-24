export { IpcEndpoint } from './IpcEndpoint'
export type { IpcAdapter } from './IpcEndpoint'
export { typedIpc } from './IpcTransport'
export type { IpcTransportApi } from './IpcTransport'
export { createIpcRegistry } from './IpcRegistry'
export type { IpcRegistryApi, IpcRegistryOptions } from './IpcRegistry'
export type {
  IpcSenderEventLike,
  IpcSenderSecurityOptions,
  RendererIpcAdmissionInput,
  RendererIpcAdmissionOptions,
} from './types'
export {
  HighRiskRendererIpcChannels,
  SenderTrustExemptRendererIpcChannels,
} from './senderPolicy'
export { validateIpcRequestArgs } from './requestSchemas'
export { assertTrustedIpcSender, isHighRiskRendererIpcChannel } from './senderPolicy'
export {
  resolveTrustedRendererIpcOrigins,
  shouldAdmitRendererIpcPermission,
  isTrustedRendererIpcSource,
} from './rendererPolicy'
