import type { RendererPreferences, SystemConfig } from '@velaros/ipc'

export type RendererPreferencesUpdater = (
  current: RendererPreferences
) => RendererPreferences

export type SystemConfigUpdater = (current: SystemConfig) => SystemConfig
