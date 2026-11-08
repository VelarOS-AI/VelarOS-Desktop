import type { ChatConfig } from '@velaros/ipc'

import { type AppError } from '@velaros-ai/velaros/core/error'
import type { AgentProviderRuntimeConfig } from '@velaros-ai/velaros/model/contracts'

import {
  listDesktopModelProviderPresets,
  resolveDesktopProviderModel,
} from '@shared/DesktopModelCatalog'

interface ChatConfigSaveState {
  status: 'idle' | 'saving' | 'saved'
  message: Nullable<string>
}

export interface UseChatConfigReturn {
  config: Nullable<ChatConfig>
  isSaving: boolean
  error: Nullable<AppError>
  saveState: ChatConfigSaveState
  replaceConfig: (nextConfig: ChatConfig) => Promise<void>
  refresh: () => Promise<void>
}

export function normalizeChatConfig(
  config: ChatConfig,
  providerRuntimeConfigs: AgentProviderRuntimeConfig[] = []
): ChatConfig {
  return {
    provider: config.provider,
    model: listDesktopModelProviderPresets(providerRuntimeConfigs).some(
      (preset) => preset.id === config.provider
    )
      ? resolveDesktopProviderModel(config.provider, config.model, providerRuntimeConfigs)
      : config.model,
  }
}

export function serializeChatConfig(config: ChatConfig): string {
  return JSON.stringify({
    provider: config.provider,
    model: config.model,
  })
}
