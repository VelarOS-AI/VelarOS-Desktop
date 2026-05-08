import type { RendererPreferences, SystemConfig } from '@shared/types'

export type RendererPreferencesUpdater = (
  current: RendererPreferences
) => RendererPreferences

export type SystemConfigUpdater = (current: SystemConfig) => SystemConfig
