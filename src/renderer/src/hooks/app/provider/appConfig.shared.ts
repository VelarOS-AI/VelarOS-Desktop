import type { DesktopBrowserConfig, RendererPreferences, SystemConfig } from '@velaros/ipc'

export type RendererPreferencesUpdater = (current: RendererPreferences) => RendererPreferences

export type SystemConfigUpdater = (current: SystemConfig) => SystemConfig
export type BrowserConfigUpdater = (current: DesktopBrowserConfig) => DesktopBrowserConfig
