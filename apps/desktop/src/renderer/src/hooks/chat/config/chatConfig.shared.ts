import { type AppError } from '@velaros-ai/core/error'
import type { AgentProviderRuntimeConfig } from '@velaros-ai/model-runtime/contracts'

import type { ChatConfig } from '@velaros/ipc'

import { resolveDesktopProviderModel } from '@shared/model/DesktopModelCatalog'

export type PersistStrategy = 'debounced' | 'immediate'

export interface ChatConfigSaveState {
  status: 'idle' | 'saving' | 'saved' | 'error'
  message: Nullable<string>
}

export interface UseChatConfigReturn {
  config: ChatConfig
  modelOptions: Array<{ value: string; label: string; description?: string }>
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
  updateModel: (model: string) => Promise<void>
  refresh: () => Promise<void>
}

export const SaveDebounceMs = 500

export function normalizeChatConfig(
  config: ChatConfig,
  providerRuntimeConfigs: AgentProviderRuntimeConfig[] = []
): ChatConfig {
  return {
    ...config,
    baseURL: config.baseURL.trim(),
    model: resolveDesktopProviderModel(config.provider, config.model, providerRuntimeConfigs),
    systemPromptAppend: config.systemPromptAppend ?? '',
  }
}

export function serializeChatConfig(config: ChatConfig): string {
  return JSON.stringify({
    provider: config.provider,
    apiKey: config.apiKey,
    baseURL: config.baseURL,
    model: config.model,
    systemPromptAppend: config.systemPromptAppend,
  })
}
