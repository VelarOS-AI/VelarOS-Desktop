import type { ChatConfig } from '@velaros/ipc'

import { type AppError } from '@velaros-ai/velaros/core/error'
import type { AgentProviderRuntimeConfig } from '@velaros-ai/velaros/model/contracts'

import {
  resolveDesktopProviderModel,
  resolveDesktopProviderRuntimeConfig,
} from '@shared/DesktopModelCatalog'

export type PersistStrategy = 'debounced' | 'immediate'

export interface ChatConfigSaveState {
  status: 'idle' | 'saving' | 'saved' | 'error'
  message: Nullable<string>
}

export interface UseChatConfigReturn {
  config: ChatConfig
  isReady: boolean
  isLoading: boolean
  isSaving: boolean
  error: Nullable<AppError>
  saveState: ChatConfigSaveState
  updateConfig: (
    patch: Partial<ChatConfig>,
    options?: { persist?: PersistStrategy }
  ) => Promise<void>
  replaceConfig: (nextConfig: ChatConfig, options?: { persist?: PersistStrategy }) => Promise<void>
  refresh: () => Promise<void>
}

export const SaveDebounceMs = 500

export function normalizeChatConfig(
  config: ChatConfig,
  providerRuntimeConfigs: AgentProviderRuntimeConfig[] = []
): ChatConfig {
  const runtime = resolveDesktopProviderRuntimeConfig(
    config.provider,
    config,
    providerRuntimeConfigs
  )
  return {
    ...config,
    apiKey: runtime.apiKey,
    baseURL: runtime.baseURL.trim(),
    model: resolveDesktopProviderModel(config.provider, config.model, providerRuntimeConfigs),
  }
}

export function serializeChatConfig(config: ChatConfig): string {
  return JSON.stringify({
    provider: config.provider,
    apiKey: config.apiKey,
    baseURL: config.baseURL,
    model: config.model,
  })
}
