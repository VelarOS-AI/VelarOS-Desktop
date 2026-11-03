import type { ChatConfig } from '@velaros/ipc'

import { type Result } from '@velaros-ai/velaros/core/result'
import type {
  AgentProviderRuntimeConfig,
  OpenRouterRoutingConfig,
} from '@velaros-ai/velaros/model/contracts'

import { type MessageKey } from '@/i18n/messages/index'

import type { PersistStrategy } from './chatConfig.shared'

export type Translate = (key: MessageKey, params?: Record<string, string | number>) => string

export interface UseChatConfigStateOptions {
  providerRuntimeConfigs: AgentProviderRuntimeConfig[]
  openRouter: OpenRouterRoutingConfig
  setOpenRouterConfig: (patch: Partial<OpenRouterRoutingConfig>) => Promise<Result<void>>
  t: Translate
}

export interface ChatConfigUpdateOptions {
  persist?: PersistStrategy
}

export interface ChatConfigPersistOptions {
  silent?: boolean
}

export function buildLoadedChatConfig(data: ChatConfig): ChatConfig {
  return {
    provider: data.provider,
    apiKey: data.apiKey,
    baseURL: data.baseURL,
    model: data.model,
  }
}
