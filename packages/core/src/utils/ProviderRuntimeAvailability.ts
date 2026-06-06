import type { AgentProviderRuntimeConfig, ChatProviderId } from '../types'
import {
  ChatProviderPresets,
  getChatProviderApiKeyEnv,
  getDefaultProviderRuntimeConfig,
  getModelProviderManifest,
} from '../constants/chat'

export interface ProviderRuntimeAvailabilityOptions {
  env?: Record<string, string | undefined>
  supportsProvider?: (provider: ChatProviderId) => boolean
}

export interface ProviderRuntimeConfiguredInput extends ProviderRuntimeAvailabilityOptions {
  runtimeConfig: AgentProviderRuntimeConfig
  providerRuntimeConfigs?: readonly AgentProviderRuntimeConfig[]
  apiKeyOverride?: LooseOptional<string>
}

function hasText(value: LooseOptional<string>): boolean {
  return !(value?.trim() ?? '').isBlank
}

export function normalizeProviderRuntimeConfigs(
  providerRuntimeConfigs: readonly AgentProviderRuntimeConfig[]
): AgentProviderRuntimeConfig[] {
  const providerIds = new Set<ChatProviderId>(
    providerRuntimeConfigs.map((config) => config.provider)
  )
  const normalized = providerRuntimeConfigs.map((config) => ({
    ...getDefaultProviderRuntimeConfig(config.provider),
    ...config,
  }))

  ChatProviderPresets.forEach(({ id: provider }) => {
    if (!providerIds.has(provider)) {
      normalized.push(getDefaultProviderRuntimeConfig(provider))
    }
  })

  return normalized
}

export function findProviderRuntimeConfig(
  providerRuntimeConfigs: readonly AgentProviderRuntimeConfig[],
  provider: ChatProviderId
): Nullable<AgentProviderRuntimeConfig> {
  return toNullable(
    normalizeProviderRuntimeConfigs(providerRuntimeConfigs).find(
      (config) => config.provider === provider
    )
  )
}

export function isProviderRuntimeConfigured(input: ProviderRuntimeConfiguredInput): boolean {
  const { runtimeConfig, providerRuntimeConfigs = [], apiKeyOverride, env, supportsProvider } =
    input
  if (!runtimeConfig.enabled) return false
  if (supportsProvider && !supportsProvider(runtimeConfig.provider)) return false

  const providerConfig =
    findProviderRuntimeConfig(providerRuntimeConfigs, runtimeConfig.provider) ?? runtimeConfig
  const preset = getModelProviderManifest(runtimeConfig.provider)
  if (preset.adapterKind === 'custom-js') {
    return hasText(providerConfig.adapter?.source ?? runtimeConfig.adapter?.source)
  }

  if (preset.apiKeyOptional) return true
  if (hasText(apiKeyOverride)) return true
  if (hasText(runtimeConfig.apiKey)) return true
  if (hasText(providerConfig.apiKey)) return true

  const envName = getChatProviderApiKeyEnv(runtimeConfig.provider)
  return hasText(envName ? env?.[envName] : '')
}

export function getFirstConfiguredProviderRuntimeConfig(
  providerRuntimeConfigs: readonly AgentProviderRuntimeConfig[],
  options: ProviderRuntimeAvailabilityOptions = {}
): Nullable<AgentProviderRuntimeConfig> {
  return toNullable(
    normalizeProviderRuntimeConfigs(providerRuntimeConfigs).find((config) =>
      isProviderRuntimeConfigured({
        runtimeConfig: config,
        providerRuntimeConfigs,
        ...options,
      })
    )
  )
}
