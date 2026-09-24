import type {
  DesktopBrowserConfig,
  DesktopProjectConfig,
  ModSettingsValuesByMod,
  SystemConfig,
} from '@velaros/ipc'
import type { ChatConfig } from '@velaros/ipc'

import { type ConfigKey } from '@velaros/ipc'

import type { AppConfigMap, ConfigKeyValue } from '@velaros/ipc'
import type { z } from 'zod'
import type { PersistedConfigStoreSchema } from '../rules/ConfigSchema'
export type PersistedConfigStoreInput = z.infer<typeof PersistedConfigStoreSchema>
export type PersistedChatConfigInput = PersistedConfigStoreInput['chat']
export type PersistedSystemConfigInput = PersistedConfigStoreInput['system']
export type PersistedProjectConfigInput = PersistedConfigStoreInput['project']
export type PersistedProjectDiscoveryConfigInput =
  NonNullable<PersistedProjectConfigInput>['discovery']
export type PersistedGitConfigInput = NonNullable<PersistedProjectConfigInput>['git']
export type PersistedOpenRouterRoutingConfigInput =
  NonNullable<PersistedSystemConfigInput>['openRouter']
export type PersistedMemoryEmbeddingConfigInput =
  NonNullable<PersistedSystemConfigInput>['memoryEmbedding']
export type PersistedAuxiliaryModelConfigsInput =
  NonNullable<PersistedSystemConfigInput>['auxiliaryModels']
export type PersistedBrowserConfigInput = PersistedConfigStoreInput['browser']
export type PersistedAppResourcePluginConfigInput =
  NonNullable<PersistedSystemConfigInput>['appResourcePlugins']
export type PersistedMemoryConfigInput = NonNullable<PersistedSystemConfigInput>['memory']
export type PersistedAdvancedRuntimeConfigInput =
  NonNullable<PersistedSystemConfigInput>['advancedRuntime']
export type PersistedProviderRuntimeConfigInput = NonNullable<
  NonNullable<PersistedSystemConfigInput>['providerRuntimeConfigs']
>[number]
export type PersistedMcpServersConfigInput = NonNullable<PersistedSystemConfigInput>['mcpServers']

/** 主进程内部使用的完整配置形状。 */
export interface ConfigStoreShape {
  [ConfigKey.CHAT]: ChatConfig
  [ConfigKey.SYSTEM]: SystemConfig
  [ConfigKey.PROJECT]: DesktopProjectConfig
  [ConfigKey.BROWSER]: DesktopBrowserConfig
  /**
   * mod 设置值分片：`mods.<modId>.<key>`。
   *
   * **必须原样穿过归一化**：`normalizeStore` 的返回值就是写回磁盘的内容，这里少带一个键，
   * 停用 mod 的值就会在下一次隐性写回时被抹掉——那正是 §3.7「orphaned-but-preserved」
   * 明令禁止的事。值一律 `unknown`，归一化不碰内容，只保证容器存在。
   */
  mods: ModSettingsValuesByMod
}

export interface ConfigBinding {
  get: () => AppConfigMap[ConfigKeyValue]
  set: (value: unknown) => void
}
