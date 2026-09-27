import { useEffect, useMemo, useState } from 'react'
import type { ChatConfig } from '@velaros/ipc'

import { isBlank, isEmpty, Log } from '@velaros-ai/core'
import type {
  AgentProviderRuntimeConfig,
  ChatProviderId,
  ListProviderModelsRequest,
  ProviderModelCatalog,
} from '@velaros-ai/model/contracts'

import {
  getDesktopDefaultProviderRuntimeConfig,
  getDesktopModelProviderPreset,
} from '@shared/model/DesktopModelCatalog'
import { rendererIpc } from '@/ipc'

interface CatalogState {
  signature: string
  catalog: Nullable<ProviderModelCatalog>
}

const catalogCache = new Map<string, ProviderModelCatalog>()
const log = Log.tag('chat-model-catalog')

function buildCatalogRequest(
  provider: ChatProviderId,
  config: ChatConfig,
  providerRuntimeConfigs: AgentProviderRuntimeConfig[]
): Nullable<ListProviderModelsRequest> {
  const preset = getDesktopModelProviderPreset(provider, providerRuntimeConfigs)
  if (preset.managedByCloud) return null

  const runtimeConfig =
    providerRuntimeConfigs.find((entry) => entry.provider === provider) ??
    getDesktopDefaultProviderRuntimeConfig(provider, providerRuntimeConfigs)
  if (!runtimeConfig.enabled && provider !== config.provider) return null

  const isCurrentProvider = provider === config.provider
  const apiKey = isCurrentProvider ? config.apiKey || runtimeConfig.apiKey : runtimeConfig.apiKey
  const baseURL = isCurrentProvider
    ? config.baseURL || runtimeConfig.baseURL || preset.defaultBaseURL
    : runtimeConfig.baseURL || preset.defaultBaseURL
  if (!preset.apiKeyOptional && isBlank(apiKey)) return null
  if (isBlank(baseURL)) return null

  return {
    provider,
    apiKey,
    baseURL,
    defaultModel: isCurrentProvider ? config.model : runtimeConfig.defaultModel,
    purpose: 'chat',
    adapter: runtimeConfig.adapter,
  }
}

function createCatalogSignature(request: ListProviderModelsRequest): string {
  let apiKeyHash = 2166136261
  for (const character of request.apiKey.trim()) {
    apiKeyHash ^= character.charCodeAt(0)
    apiKeyHash = Math.imul(apiKeyHash, 16777619)
  }
  return JSON.stringify({
    provider: request.provider,
    apiKeyHash: (apiKeyHash >>> 0).toString(16),
    baseURL: request.baseURL,
  })
}

/** Loads the concrete provider catalog from the chat surface instead of Settings. */
export function useChatProviderModelCatalog({
  config,
  provider,
  providerRuntimeConfigs,
}: {
  config: ChatConfig
  provider: ChatProviderId
  providerRuntimeConfigs: AgentProviderRuntimeConfig[]
}): Nullable<ProviderModelCatalog> {
  const request = useMemo(
    () => buildCatalogRequest(provider, config, providerRuntimeConfigs),
    [config, provider, providerRuntimeConfigs]
  )
  const signature = request ? createCatalogSignature(request) : ''
  const [state, setState] = useState<CatalogState>({ signature: '', catalog: null })

  useEffect(() => {
    if (!request || !signature) {
      setState({ signature: '', catalog: null })
      return
    }

    const cached = catalogCache.get(signature)
    if (cached) {
      setState({ signature, catalog: cached })
      return
    }

    let active = true
    void rendererIpc.settings
      .listProviderModels(request)
      .then((result) => {
        if (!active || !result.ok) return
        if (!isEmpty(result.data.models)) catalogCache.set(signature, result.data)
        setState({ signature, catalog: result.data })
      })
      .catch((error) => {
        log.warn('Failed to load provider models from the chat composer', error)
        if (active) setState({ signature, catalog: null })
      })

    return () => {
      active = false
    }
  }, [request, signature])

  return state.signature === signature ? state.catalog : null
}
