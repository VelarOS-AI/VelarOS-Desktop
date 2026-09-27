export type { IpcAdapter } from './IpcEndpoint'
export { IpcEndpoint } from './IpcEndpoint'
export type { IpcRegistryApi, IpcRegistryOptions } from './IpcRegistry'
export { createIpcRegistry } from './IpcRegistry'
export type { IpcTransportApi } from './IpcTransport'
export { typedIpc } from './IpcTransport'
export {
  isTrustedRendererIpcSource,
  resolveTrustedRendererIpcOrigins,
  shouldAdmitRendererIpcPermission,
} from './rendererPolicy'
export { validateIpcRequestArgs } from './requestSchemas'
export {
  HighRiskRendererIpcChannels,
  SenderTrustExemptRendererIpcChannels,
} from './senderPolicy'
export { assertTrustedIpcSender, isHighRiskRendererIpcChannel } from './senderPolicy'
export type {
  IpcSenderEventLike,
  IpcSenderSecurityOptions,
  RendererIpcAdmissionInput,
  RendererIpcAdmissionOptions,
} from './types'
