import { useCallback, useEffect, useMemo, useState } from 'react'
import { MemoryVectorBackendId } from '@velaros-ai/memory/vector'
import type {
  AgentProviderRuntimeConfig,
  ChatProviderId,
  ListProviderModelsRequest,
} from '@velaros-ai/model'

import type { EmbeddingProviderTarget } from '@velaros/ipc'

import {
  getDesktopModelProviderPreset,
  listDesktopModelProviderPresets,
} from '@shared/model/DesktopModelCatalog'
import { useAppConfig } from '@hooks/app/provider/AppConfigProvider'
import { useChatConfig } from '@hooks/chat/config/useChatConfig'
import { rendererIpc } from '@/ipc'

const BuiltInEmbeddingProviderIds = new Set<ChatProviderId>([
  'velar',
  'openai',
  'openrouter',
  'qwen',
  'zhipu',
  'mistral',
  'ollama',
  'openai-compatible-gateway',
])

type ProviderDrafts = Partial<Record<ChatProviderId, string>>

function readProviderDraft(
  drafts: ProviderDrafts,
  provider: ChatProviderId,
  fallback: string
): string {
  return Object.hasOwn(drafts, provider) ? (drafts[provider] ?? '') : fallback
}

export function createEmbeddingModelCatalogRequest(input: {
  provider: ChatProviderId
  apiKey: string
  baseURL: string
  defaultModel: string
}): ListProviderModelsRequest {
  return { ...input, purpose: 'embedding' }
}

/** LanceDB 插件为记忆与知识注册的 embedding 配置。 */
export function useEmbeddingSettings() {
  const appConfig = useAppConfig()
  const { config: chatConfig } = useChatConfig()
  const { config: memoryConfig, setConfig: setMemoryConfig } = appConfig.memory
  const {
    knowledgeEmbedding,
    providerRuntimeConfigs,
    setKnowledgeEmbeddingConfig,
    setProviderRuntimeConfig,
  } = appConfig.modelProvider
  const [modelDraft, setModelDraft] = useState(knowledgeEmbedding.model)
  const [apiKeyDrafts, setApiKeyDrafts] = useState<ProviderDrafts>({})
  const [baseURLDrafts, setBaseURLDrafts] = useState<ProviderDrafts>({})
  const [catalogProvider, setCatalogProvider] = useState<Nullable<ChatProviderId>>(null)
  const [catalogModels, setCatalogModels] = useState<string[]>([])
  const [catalogLoading, setCatalogLoading] = useState(false)

  const providerOptions = useMemo(
    () =>
      listDesktopModelProviderPresets(providerRuntimeConfigs)
        .filter(
          (preset) =>
            BuiltInEmbeddingProviderIds.has(preset.id) ||
            !!preset.providerScript?.embeddingModel
        )
        .map((preset) => ({
          value: preset.id as EmbeddingProviderTarget,
          label: preset.label,
          description: preset.description,
        })),
    [providerRuntimeConfigs]
  )

  const effectiveProvider =
    knowledgeEmbedding.provider === 'auto' || knowledgeEmbedding.provider === 'chat-config'
      ? chatConfig.provider
      : knowledgeEmbedding.provider
  const providerPreset = getDesktopModelProviderPreset(effectiveProvider, providerRuntimeConfigs)
  const runtimeConfig =
    providerRuntimeConfigs.find((config) => config.provider === effectiveProvider) ??
    ({
      provider: effectiveProvider,
      enabled: true,
      apiKey: providerPreset.defaultApiKey ?? '',
      baseURL: providerPreset.defaultBaseURL,
      defaultModel: providerPreset.defaultModel,
    } satisfies AgentProviderRuntimeConfig)
  const apiKey = readProviderDraft(
    apiKeyDrafts,
    effectiveProvider,
    runtimeConfig.apiKey || providerPreset.defaultApiKey || ''
  )
  const baseURL = readProviderDraft(
    baseURLDrafts,
    effectiveProvider,
    runtimeConfig.baseURL || providerPreset.defaultBaseURL
  )
  const enabled = memoryConfig.derivedIndexBackends.includes(MemoryVectorBackendId)

  useEffect(() => {
    setModelDraft(knowledgeEmbedding.model)
  }, [knowledgeEmbedding.model, knowledgeEmbedding.provider])

  useEffect(() => {
    setCatalogProvider(null)
    setCatalogModels([])
  }, [effectiveProvider])

  const loadModels = useCallback((): void => {
    if (catalogLoading || catalogProvider === effectiveProvider) return
    setCatalogLoading(true)
    void rendererIpc.settings
      .listProviderModels(
        createEmbeddingModelCatalogRequest({
          provider: effectiveProvider,
          apiKey,
          baseURL,
          defaultModel: modelDraft,
        })
      )
      .then((result) => {
        if (!result.ok) return
        setCatalogModels(result.data.models.map((model) => model.id))
        setCatalogProvider(effectiveProvider)
      })
      .finally(() => setCatalogLoading(false))
  }, [apiKey, baseURL, catalogLoading, catalogProvider, effectiveProvider, modelDraft])

  const setEnabled = useCallback(
    (nextEnabled: boolean): void => {
      const nextBackends = nextEnabled
        ? [...new Set([...memoryConfig.derivedIndexBackends, MemoryVectorBackendId])]
        : memoryConfig.derivedIndexBackends.filter((id) => id !== MemoryVectorBackendId)
      void setMemoryConfig({ derivedIndexBackends: nextBackends })
    },
    [memoryConfig.derivedIndexBackends, setMemoryConfig]
  )

  const setProvider = useCallback(
    (provider: EmbeddingProviderTarget): void => {
      setModelDraft('')
      setCatalogProvider(null)
      setCatalogModels([])
      void setKnowledgeEmbeddingConfig({ provider, model: '' })
    },
    [setKnowledgeEmbeddingConfig]
  )

  const commitModel = useCallback(
    (value?: string): void => {
      const model = (value ?? modelDraft).trim()
      setModelDraft(model)
      void setKnowledgeEmbeddingConfig({ model })
    },
    [modelDraft, setKnowledgeEmbeddingConfig]
  )

  const commitApiKey = useCallback((): void => {
    void setProviderRuntimeConfig(effectiveProvider, { enabled: true, apiKey })
  }, [apiKey, effectiveProvider, setProviderRuntimeConfig])

  const commitBaseURL = useCallback((): void => {
    void setProviderRuntimeConfig(effectiveProvider, { enabled: true, baseURL })
  }, [baseURL, effectiveProvider, setProviderRuntimeConfig])

  const modelOptions = useMemo(
    () =>
      [...new Set([modelDraft, ...catalogModels])]
        .filter((model) => model.trim().length > 0)
        .map((model) => ({ value: model, label: model })),
    [catalogModels, modelDraft]
  )

  return {
    enabled,
    provider: knowledgeEmbedding.provider,
    providerOptions,
    apiKey,
    apiKeyOptional: !!providerPreset.apiKeyOptional,
    baseURL,
    baseURLConfigurable: !!providerPreset.baseURLConfigurable,
    modelDraft,
    modelOptions,
    catalogLoading,
    setEnabled,
    setProvider,
    setApiKey: (value: string) =>
      setApiKeyDrafts((previous) => ({ ...previous, [effectiveProvider]: value })),
    commitApiKey,
    setBaseURL: (value: string) =>
      setBaseURLDrafts((previous) => ({ ...previous, [effectiveProvider]: value })),
    commitBaseURL,
    setModelDraft,
    commitModel,
    loadModels,
  }
}
