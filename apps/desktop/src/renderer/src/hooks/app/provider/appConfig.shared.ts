import type { RendererPreferences, SystemConfig } from '@velaros/core/types'

export type RendererPreferencesUpdater = (
  current: RendererPreferences
) => RendererPreferences

export type SystemConfigUpdater = (current: SystemConfig) => SystemConfig
