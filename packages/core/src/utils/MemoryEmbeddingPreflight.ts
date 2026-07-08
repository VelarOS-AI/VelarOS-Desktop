import { getModelProviderManifest } from '../constants/chat'
import type {
  AgentProviderRuntimeConfig,
  ChatProviderId,
  EmbeddingProviderTarget,
  MemoryEmbeddingConfig,
} from '../types'

import {
  findProviderRuntimeConfig,
  isProviderRuntimeConfigured,
} from './ProviderRuntimeAvailability'

const AirJellyProviderId = 'airjelly' satisfies ChatProviderId

const EmbeddingAdapterKinds = new Set([
  'openai-sdk',
  'openai-compatible',
  'provider-script',
  'custom-js',
])

export type MemoryEmbeddingPreflightReason =
  | 'auto-provider'
  | 'missing-model'
  | 'unconfigured-provider'
  | 'unsupported-provider'

interface MemoryEmbeddingPreflightInput {
  autoMemoryEnabled: boolean
  chatProvider: ChatProviderId
  memoryEmbedding: MemoryEmbeddingConfig
  providerRuntimeConfigs: readonly AgentProviderRuntimeConfig[]
  sessionProvider?: LooseOptional<ChatProviderId>
}

interface MemoryEmbeddingPreflightOk {
  ok: true
  provider?: ChatProviderId
  model?: string
}

interface MemoryEmbeddingPreflightFailure {
  ok: false
  provider: ChatProviderId
  reason: MemoryEmbeddingPreflightReason
}

export type MemoryEmbeddingPreflightResult =
  | MemoryEmbeddingPreflightOk
  | MemoryEmbeddingPreflightFailure

export function isAirJellyEmbeddingProvider(provider: ChatProviderId): boolean {
  return provider === AirJellyProviderId
}

function isAutomaticEmbeddingProviderTarget(
  target: EmbeddingProviderTarget
): target is 'auto' | 'chat-config' {
  return target === 'auto' || target === 'chat-config'
}

function resolveEmbeddingProviderTarget(
  target: EmbeddingProviderTarget,
  chatProvider: ChatProviderId,
  sessionProvider: Nullable<ChatProviderId>
): ChatProviderId {
  if (isAutomaticEmbeddingProviderTarget(target)) return sessionProvider ?? chatProvider

  return target
}

function isProviderEmbeddingCapable(provider: ChatProviderId): boolean {
  return EmbeddingAdapterKinds.has(getModelProviderManifest(provider).adapterKind)
}

export function resolveMemoryEmbeddingPreflight(
  input: MemoryEmbeddingPreflightInput
): MemoryEmbeddingPreflightResult {
  if (!input.autoMemoryEnabled) return { ok: true }

  const provider = resolveEmbeddingProviderTarget(
    input.memoryEmbedding.provider,
    input.chatProvider,
    toNullable(input.sessionProvider)
  )

  if (
    isAutomaticEmbeddingProviderTarget(input.memoryEmbedding.provider) &&
    !isAirJellyEmbeddingProvider(provider)
  )
    return { ok: false, provider, reason: 'auto-provider' }

  if (!isProviderEmbeddingCapable(provider))
    return { ok: false, provider, reason: 'unsupported-provider' }

  const runtimeConfig = findProviderRuntimeConfig(input.providerRuntimeConfigs, provider)
  if (
    !runtimeConfig ||
    !isProviderRuntimeConfigured({
      runtimeConfig,
      providerRuntimeConfigs: input.providerRuntimeConfigs,
    })
  )
    return { ok: false, provider, reason: 'unconfigured-provider' }

  const model = input.memoryEmbedding.model.trim()
  if (!isAirJellyEmbeddingProvider(provider) && model.isBlank)
    return { ok: false, provider, reason: 'missing-model' }

  return {
    ok: true,
    provider,
    model: isAirJellyEmbeddingProvider(provider) ? '' : model,
  }
}
