import type {
  ChatConfig,
  DesktopBrowserConfig,
  DesktopProjectConfig,
  SystemConfig,
} from './desktopConfigContracts'

/** Desktop 配置按责任域持久化；默认值与归一化策略由 Desktop 宿主持有。 */
export interface AppConfigMap {
  chat: ChatConfig
  system: SystemConfig
  project: DesktopProjectConfig
  browser: DesktopBrowserConfig
}

export const ConfigKey = {
  CHAT: 'chat',
  SYSTEM: 'system',
  PROJECT: 'project',
  BROWSER: 'browser',
} as const

export type ConfigKeyValue = keyof AppConfigMap
