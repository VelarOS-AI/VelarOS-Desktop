import type {
  DesktopBrowserConfig,
  DesktopProjectConfig,
  RendererPreferences,
  SystemConfig,
} from '@velaros/ipc'

export type RendererPreferencesUpdater = (current: RendererPreferences) => RendererPreferences

export type SystemConfigUpdater = (current: SystemConfig) => SystemConfig
export type ProjectConfigUpdater = (current: DesktopProjectConfig) => DesktopProjectConfig
export type BrowserConfigUpdater = (current: DesktopBrowserConfig) => DesktopBrowserConfig
