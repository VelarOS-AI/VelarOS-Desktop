import { getResolvedProviderModel } from '@velaros-ai/core/constants/chat'
import { type AppError } from '@velaros-ai/core/error'
import type { ChatConfig } from '@velaros-ai/core/types'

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

export function normalizeChatConfig(config: ChatConfig): ChatConfig {
  return {
    ...config,
    baseURL: config.baseURL.trim(),
    model: getResolvedProviderModel(config.provider, config.model),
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
