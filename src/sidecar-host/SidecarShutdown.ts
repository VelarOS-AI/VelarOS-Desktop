import { createMainServiceShutdown } from '../main/bootstrap/MainServiceShutdown'

/** 准入即时关闭；终态与恢复日志收束后才摘推送出口和断开连接。 */
export function createSidecarShutdown(ports: {
  transport: { stopAccepting(): void; close(): Promise<void> }
  domains: { shutdown(): Promise<void> }
  detachPushSink(): void
}): () => Promise<void> {
  const shutdown = createMainServiceShutdown([
    { name: 'sidecar-domains', dispose: () => ports.domains.shutdown() },
    { name: 'sidecar-push', dispose: () => ports.detachPushSink() },
    { name: 'sidecar-transport', dispose: () => ports.transport.close() },
  ])
  return () => {
    ports.transport.stopAccepting()
    return shutdown()
  }
}
