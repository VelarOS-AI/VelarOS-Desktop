import type { ChatConfig, SystemConfig } from './desktopConfigContracts'

/** Desktop 配置 IPC 的两块持久化载荷。默认值与归一化策略由 Desktop 宿主持有。 */
export interface AppConfigMap {
  chat: ChatConfig
  system: SystemConfig
}

export const ConfigKey = {
  CHAT: 'chat',
  SYSTEM: 'system',
} as const

export type ConfigKeyValue = keyof AppConfigMap
