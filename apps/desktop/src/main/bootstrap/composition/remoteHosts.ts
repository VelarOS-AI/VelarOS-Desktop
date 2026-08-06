import { isNonBlankString, Log } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { RemoteHostService } from '@velaros-ai/remote-host/composition'
import type { RemoteHostDefinition } from '@velaros-ai/remote-host/contracts'
import { app } from 'electron'

import { RemoteHostToolProvider } from '../../remote'
import { RemoteHostCredentialStore } from '../../storage/remote/RemoteHostCredentialStore'
import type { ToolRegistry } from '../../tools/ToolRegistry'

const log = Log.tag('RemoteHosts')

/** 设置页四型字段的全部表达力就是标量，所以第一版只支持一台主机（多台要 T3 侧栏）。 */
const SingleHostId = 'host'

function readDefinition(
  settings: Readonly<Record<string, unknown>>
): Nullable<RemoteHostDefinition> {
  const url = settings['host.url']
  if (!isNonBlankString(url)) return null
  const label = settings['host.label']
  return {
    id: SingleHostId,
    label: isNonBlankString(label) ? label.trim() : SingleHostId,
    url: url.trim(),
    enabled: settings['host.enabled'] === true,
  }
}

/**
 * 远程能力节点装配（薄壳侧）。
 *
 * 本文件只许有三类东西（宪章 §16.2 薄壳可拆铁律②）：**端口适配**（safeStorage 凭据、工具面
 * sink）、**注册行**、以及启停门控。连接生命周期、命名空间化与清单投影全在
 * `@velaros-ai/remote-host/composition` 里——领域判断散到这里，mod 就焊死在 Desktop 上了。
 *
 * 配置读 mod 自己的设置分片而不是独立配置文件：停用后设置值按 mod 体系孤儿保全，
 * 重新启用原样复活，用户面零痕迹（§16.3）。
 */
export function assembleRemoteHosts(deps: {
  toolRegistry: ToolRegistry
  isModEnabled: () => boolean
  readModSettings: () => Readonly<Record<string, unknown>>
}) {
  const provider = new RemoteHostToolProvider()
  const service = new RemoteHostService({
    publishTools: (entries) => {
      provider.setTools(entries)
      deps.toolRegistry.registerProvider(provider)
    },
    createCredentialStore: (hostId) => new RemoteHostCredentialStore(hostId),
    clientName: `VelarOS Desktop · ${app.getName()}`,
  })

  /** 启用后拉起；不阻塞启动——远端离线是常态，不该为一台可能关机的机器等在这里。 */
  const start = (): void => {
    if (!deps.isModEnabled()) return
    const settings = deps.readModSettings()
    const definition = readDefinition(settings)
    if (!definition?.enabled) return
    const pairingCode = settings['host.pairingCode']
    const connect = isNonBlankString(pairingCode)
      ? service.pair(definition, pairingCode.trim())
      : service.start([definition])
    void connect.catch((error: unknown) => {
      log.warn('remote_host.bootstrap_failed', { error: AppError.getMessage(error) })
    })
  }

  /** 停用：断开全部连接并清空工具面。provider 留着但为空，下次启用原地复用。 */
  const stop = (): void => {
    service.dispose()
    provider.setTools([])
    deps.toolRegistry.registerProvider(provider)
  }

  return { remoteHostService: service, startRemoteHosts: start, stopRemoteHosts: stop }
}
