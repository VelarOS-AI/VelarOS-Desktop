import type { RendererPreferences, SystemConfig } from '@velaros-ai/core/types'

export type RendererPreferencesUpdater = (
  current: RendererPreferences
) => RendererPreferences

export type SystemConfigUpdater = (current: SystemConfig) => SystemConfig
