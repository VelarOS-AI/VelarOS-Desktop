import { isNonBlankString, Log } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { RemoteHostService } from '@velaros-ai/remote-host/composition'
import type { RemoteHostDefinition } from '@velaros-ai/remote-host/contracts'
import { app } from 'electron'

import type { SystemRemoteHostConfig } from '@velaros/ipc'

import { RemoteHostToolProvider } from '../../remote'
import { RemoteHostCredentialStore } from '../../storage/remote/RemoteHostCredentialStore'
import type { ToolRegistry } from '../../tools/ToolRegistry'

const log = Log.tag('RemoteHosts')

/** 当前原生配置只持有一台主机；多主机需要升级配置契约与设置界面。 */
const SingleHostId = 'host'

function readDefinition(config: SystemRemoteHostConfig): Nullable<RemoteHostDefinition> {
  if (!isNonBlankString(config.url)) return null
  return {
    id: SingleHostId,
    label: isNonBlankString(config.label) ? config.label.trim() : SingleHostId,
    url: config.url.trim(),
    enabled: config.enabled,
  }
}

/**
 * 远程能力节点装配（薄壳侧）。
 *
 * 本文件只许有三类东西（宪章 §16.2 薄壳可拆铁律②）：**端口适配**（safeStorage 凭据、工具面
 * sink）、**注册行**、以及配置驱动的连接门控。连接生命周期、命名空间化与清单投影全在
 * `@velaros-ai/remote-host/composition` 里——领域判断散到这里，能力就焊死在 Desktop 上了。
 *
 * Remote Host 是 Desktop 原生共享能力，不再经过 Mod 装载、启停或空间配方。连接配置归宿主，
 * 领域包仍只持连接生命周期与工具投影。
 */
export function assembleRemoteHosts(deps: {
  toolRegistry: ToolRegistry
  readConfig: () => SystemRemoteHostConfig
  subscribeConfig: (listener: (config: SystemRemoteHostConfig) => void) => () => void
}) {
  const provider = new RemoteHostToolProvider()
  const service = new RemoteHostService({
    publishTools: (entries) => {
      provider.setTools(entries)
      if (provider.size > 0) deps.toolRegistry.registerProvider(provider)
      else deps.toolRegistry.unregisterProvider(provider.id)
    },
    createCredentialStore: (hostId) => new RemoteHostCredentialStore(hostId),
    clientName: `VelarOS Desktop · ${app.getName()}`,
  })

  /** 连接不阻塞启动——远端离线是常态，不该为一台可能关机的机器等在这里。 */
  const connectConfiguredHost = (config: SystemRemoteHostConfig): void => {
    const definition = readDefinition(config)
    if (!definition?.enabled) return
    const pairingCode = config.pairingCode
    const connect = isNonBlankString(pairingCode)
      ? service.pair(definition, pairingCode.trim())
      : service.start([definition])
    void connect.catch((error: unknown) => {
      log.warn('remote_host.bootstrap_failed', { error: AppError.getMessage(error) })
    })
  }

  /** 断开全部连接并清空动态工具目录。 */
  const disconnect = (): void => {
    service.dispose()
    provider.setTools([])
    deps.toolRegistry.unregisterProvider(provider.id)
  }

  let unsubscribe: Nullable<() => void> = null
  let activeConfig: Nullable<SystemRemoteHostConfig> = null
  const reconcile = (config: SystemRemoteHostConfig): void => {
    if (activeConfig && isSameRemoteHostConfig(activeConfig, config)) return
    activeConfig = { ...config }
    disconnect()
    connectConfiguredHost(config)
  }

  return {
    start: (): void => {
      if (unsubscribe) return
      unsubscribe = deps.subscribeConfig(reconcile)
      reconcile(deps.readConfig())
    },
    dispose: (): void => {
      unsubscribe?.()
      unsubscribe = null
      activeConfig = null
      disconnect()
    },
  }
}

function isSameRemoteHostConfig(
  left: SystemRemoteHostConfig,
  right: SystemRemoteHostConfig
): boolean {
  return (
    left.enabled === right.enabled &&
    left.label === right.label &&
    left.url === right.url &&
    left.pairingCode === right.pairingCode
  )
}
