import type { DesktopBrowserConfig, DesktopProjectConfig, SystemConfig } from '@velaros/ipc'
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
export type PersistedAuxiliaryModelConfigsInput =
  NonNullable<PersistedSystemConfigInput>['auxiliaryModels']
export type PersistedBrowserConfigInput = PersistedConfigStoreInput['browser']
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
}

export interface ConfigBinding {
  get: () => AppConfigMap[ConfigKeyValue]
  set: (value: unknown) => void
}
