import { isPlainObject } from '@velaros-ai/core'

import type { ConfigMigration } from './MigrationTypes'

const LegacyRemoteHostModId = 'velaros.remote-host'

/**
 * 004 —— Remote Host 退出 Mod，配置归回 Desktop 宿主。
 *
 * 旧分片里的四个标量逐格搬进 `system.remoteHost`；新位置已经有值时新位置优先，避免回滚后旧
 * 客户端写回分片再覆盖用户的新选择。搬完删除的只是已成功转存的旧副本，不丢数据；其它 mod
 * 分片一字不动。凭据文件按固定 host id 单独存储，不参与这次迁移，也无需重新配对。
 */
export const RemoteHostOwnershipConfigMigration: ConfigMigration = {
  version: 4,
  name: 'remote_host_ownership',
  migrate: (store) => {
    const legacy = store.mods?.[LegacyRemoteHostModId]
    if (!isPlainObject(legacy)) return store

    const current = store.system?.remoteHost
    const mods = Object.fromEntries(
      Object.entries(store.mods ?? {}).filter(([modId]) => modId !== LegacyRemoteHostModId)
    )
    return {
      ...store,
      system: {
        ...store.system,
        remoteHost: {
          enabled:
            current?.enabled ??
            (typeof legacy['host.enabled'] === 'boolean' ? legacy['host.enabled'] : false),
          label:
            current?.label ??
            (typeof legacy['host.label'] === 'string' ? legacy['host.label'] : 'remote-host'),
          url: current?.url ?? (typeof legacy['host.url'] === 'string' ? legacy['host.url'] : ''),
          pairingCode:
            current?.pairingCode ??
            (typeof legacy['host.pairingCode'] === 'string' ? legacy['host.pairingCode'] : ''),
        },
      },
      mods,
    }
  },
}
