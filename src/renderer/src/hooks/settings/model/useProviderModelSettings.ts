import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import {
  type ChatProviderPreset,
  ChatProviderPresets,
  getDefaultProviderRuntimeConfig,
  getModelProviderManifest,
  getResolvedProviderModel,
  getVisibleProviderModels,
} from '@velaros/core/constants/chat'
import { getAirJellyModelLabel } from '@velaros/core/constants/modelCatalog'
import type { Result } from '@velaros/core/result'
import type {
  AgentProviderRuntimeConfig,
  ChatProviderId,
  CloudManagedModelConfig,
  ProviderModelCatalog,
} from '@velaros/core/types'

import {
  type ProviderValidationState,
  useProviderValidation,
} from '@hooks/settings/model/useProviderValidation'
import { createLocalStorageJsonStore } from '@utils/storage'
import type { MessageKey } from '@/i18n'

type Translate = (key: MessageKey, params?: Record<string, string | number>) => string

interface UseProviderModelSettingsOptions {
  initialProvider: ChatProviderId
  providerRuntimeConfigs: AgentProviderRuntimeConfig[]
  setProviderRuntimeConfig: (
    provider: AgentProviderRuntimeConfig['provider'],
    patch: Partial<AgentProviderRuntimeConfig>
  ) => Promise<Result<void>>
  includeDebugProviders?: boolean
  includeManagedProviders?: boolean
  managedModel?: CloudManagedModelConfig
  t: Translate
}

export interface UseProviderModelSettingsReturn {
  provider: {
    selected: ChatProviderId
    options: Array<{ value: ChatProviderId; label: string; description: string }>
    applyPreset: (provider: ChatProviderId) => void
  }
  apiKey: {
    value: string
    hint: string
    update: (nextApiKey: string) => void
    handleBlur: () => void
  }
  baseURL: {
    value: string
    update: (nextBaseURL: string) => void
  }
  validation: {
    currentState?: ProviderValidationState
    actionLabel: string
    actionDisabled: boolean
    handleAction: () => void
  }
  model: {
    draft: string
    options: ProviderSuggestedModelOption[]
    catalogStatus: ProviderModelCatalogStatus
    catalogError: Nullable<string>
    disabled: boolean
    updateDraft: (nextModel: string) => void
    commitDraft: (nextModelDraft?: string) => Nullable<string>
    loadSuggestions: () => void
  }
}

export interface ProviderPresetChatConfigPatch {
  provider: ChatProviderId
  apiKey: string
  baseURL: string
  model: string
}

export interface ProviderSuggestedModelOption {
  value: string
  label: string
  description?: string
  disabled?: boolean
}

export type ProviderModelCatalogStatus = 'idle' | 'loading' | 'loaded' | 'error'

interface ProviderModelCatalogState {
  provider: ChatProviderId
  signature: string
  status: ProviderModelCatalogStatus
  catalog: Nullable<ProviderModelCatalog>
  error: Nullable<string>
}

interface ProviderModelCatalogCacheEntry {
  signature: string
  catalog: ProviderModelCatalog
  cachedAt: number
}

type ProviderModelCatalogCache = Record<string, ProviderModelCatalogCacheEntry>

export const ProviderModelCatalogCacheTtlMs = 24 * 60 * 60 * 1000

const ProviderModelCatalogCacheStorageKey = 'velaros.provider-model-catalog-cache.v1'
const providerModelCatalogCacheStore = createLocalStorageJsonStore<ProviderModelCatalogCache>({
  key: ProviderModelCatalogCacheStorageKey,
  fallback: {},
  normalize: (value) => (value && isObject(value) ? (value as ProviderModelCatalogCache) : {}),
})

function resolveRuntimeConfig(
  provider: ChatProviderId,
  providerRuntimeConfigs: AgentProviderRuntimeConfig[]
): AgentProviderRuntimeConfig {
  return (
    providerRuntimeConfigs.find((item) => item.provider === provider) ??
    getDefaultProviderRuntimeConfig(provider)
  )
}

function resolveRuntimeDefaultModel(
  provider: ChatProviderId,
  runtimeConfig: AgentProviderRuntimeConfig
): string {
  return getResolvedProviderModel(provider, runtimeConfig.defaultModel || undefined)
}

function appendModelOption(
  options: ProviderSuggestedModelOption[],
  seen: Set<string>,
  provider: ChatProviderId,
  value: string,
  label?: string,
  optionsState: { readonly disabled?: boolean; readonly description?: string } = {}
): void {
  const trimmed = value.trim()
  if (trimmed.isBlank || seen.has(trimmed)) return

  seen.add(trimmed)
  options.push({
    value: trimmed,
    label: label?.trim() || (provider === 'airjelly' ? getAirJellyModelLabel(trimmed) : trimmed),
    ...optionsState,
  })
}

function hashModelCatalogSignaturePart(value: string): string {
  let hash = 2166136261
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0).toString(16).padStart(8, '0')
}

export function buildProviderSuggestedModelOptions({
  provider,
  currentModel,
  catalog,
  managedModel,
  disabledDescription,
}: {
  provider: ChatProviderId
  currentModel: string
  catalog: Nullable<ProviderModelCatalog>
  managedModel?: CloudManagedModelConfig
  disabledDescription?: string
}): ProviderSuggestedModelOption[] {
  const options: ProviderSuggestedModelOption[] = []
  const seen = new Set<string>()

  if (provider === 'velar' && managedModel) {
    managedModel.models
      .filter((model) => model.task !== 'embedding')
      .forEach((model) => {
        appendModelOption(options, seen, provider, model.id, model.label, {
          disabled: model.enabled === false,
          description: model.enabled === false ? disabledDescription : undefined,
        })
      })
    if (!seen.has(currentModel.trim())) {
      appendModelOption(options, seen, provider, currentModel, currentModel, {
        disabled: true,
        description: disabledDescription,
      })
    }
    return options
  }

  appendModelOption(options, seen, provider, currentModel)

  getVisibleProviderModels(provider, getModelProviderManifest(provider).modelSuggestions).forEach(
    (model) => {
      appendModelOption(options, seen, provider, model)
    }
  )

  if (catalog?.provider !== provider) return options

  catalog.models.forEach((entry) => {
    appendModelOption(options, seen, provider, entry.id, entry.label)
  })

  return options
}

export function shouldDisableProviderModelSelection({
  apiKey,
  apiKeyOptional,
}: {
  apiKey: string
  apiKeyOptional?: boolean
}): boolean {
  return !apiKeyOptional && apiKey.trim().isBlank
}

function createProviderModelCatalogSignature({
  provider,
  apiKey,
  baseURL,
  adapter,
}: Pick<AgentProviderRuntimeConfig, 'provider' | 'apiKey' | 'baseURL' | 'adapter'>): string {
  const adapterSource = adapter?.source?.trim() ?? ''
  return JSON.stringify({
    provider,
    apiKeyHash: hashModelCatalogSignaturePart(apiKey.trim()),
    baseURL: baseURL.trim(),
    adapter: adapterSource.isBlank
      ? null
      : {
          providerId: adapter?.providerId?.trim() ?? '',
          filename: adapter?.filename?.trim() ?? '',
          sourceHash: hashModelCatalogSignaturePart(adapterSource),
        },
  })
}

export function getCachedProviderModelCatalog({
  cache,
  provider,
  signature,
  now,
}: {
  cache: ProviderModelCatalogCache
  provider: ChatProviderId
  signature: string
  now: number
}): Nullable<ProviderModelCatalog> {
  const entry = cache[provider]
  if (!entry) return null
  if (entry.signature !== signature) return null
  if (entry.catalog.provider !== provider) return null
  if (entry.catalog.source !== 'remote') return null
  if (entry.catalog.models.isEmpty || isPresent(entry.catalog.error)) return null
  if (now - entry.cachedAt >= ProviderModelCatalogCacheTtlMs) return null

  return entry.catalog
}

export function writeProviderModelCatalogCacheEntry({
  cache,
  provider,
  signature,
  catalog,
  now,
}: {
  cache: ProviderModelCatalogCache
  provider: ChatProviderId
  signature: string
  catalog: ProviderModelCatalog
  now: number
}): ProviderModelCatalogCache {
  return {
    ...cache,
    [provider]: {
      signature,
      catalog,
      cachedAt: now,
    },
  }
}

function readCachedProviderModelCatalog(
  provider: ChatProviderId,
  signature: string
): Nullable<ProviderModelCatalog> {
  return getCachedProviderModelCatalog({
    cache: providerModelCatalogCacheStore.read(),
    provider,
    signature,
    now: Date.now(),
  })
}

function rememberProviderModelCatalog(
  provider: ChatProviderId,
  signature: string,
  catalog: ProviderModelCatalog
): void {
  if (catalog.source !== 'remote') return
  if (catalog.models.isEmpty || isPresent(catalog.error)) return

  providerModelCatalogCacheStore.update((cache) =>
    writeProviderModelCatalogCacheEntry({
      cache,
      provider,
      signature,
      catalog,
      now: Date.now(),
    })
  )
}

export function buildProviderPresetChatConfigPatch(
  provider: ChatProviderId,
  providerRuntimeConfigs: AgentProviderRuntimeConfig[]
): ProviderPresetChatConfigPatch {
  const providerPreset = getModelProviderManifest(provider)
  const runtimeConfig = resolveRuntimeConfig(provider, providerRuntimeConfigs)

  return {
    provider,
    apiKey: runtimeConfig.apiKey || providerPreset.defaultApiKey || '',
    baseURL: runtimeConfig.baseURL || providerPreset.defaultBaseURL,
    model: resolveRuntimeDefaultModel(provider, runtimeConfig),
  }
}

export function buildProviderSettingsOptions({
  presets,
  selectedProvider,
  includeDebugProviders,
  includeManagedProviders = false,
}: {
  presets: readonly ChatProviderPreset[]
  selectedProvider: ChatProviderId
  includeDebugProviders: boolean
  includeManagedProviders?: boolean
}): Array<{ value: ChatProviderId; label: string; description: string }> {
  const visiblePresets = presets.filter(
    (preset) =>
      (!preset.debugOnly || includeDebugProviders || preset.id === selectedProvider) &&
      (!preset.managedByCloud || includeManagedProviders)
  )
  const orderedPresets = [
    ...visiblePresets.filter((preset) => !preset.debugOnly),
    ...visiblePresets.filter((preset) => preset.debugOnly),
  ]

  return orderedPresets.map((preset) => ({
    value: preset.id,
    label: preset.label,
    description: preset.description,
  }))
}

export function useProviderModelSettings({
  initialProvider,
  providerRuntimeConfigs,
  setProviderRuntimeConfig,
  includeDebugProviders = false,
  includeManagedProviders = false,
  managedModel,
  t,
}: UseProviderModelSettingsOptions): UseProviderModelSettingsReturn {
  const [selectedProvider, setSelectedProvider] = useState<ChatProviderId>(initialProvider)
  const providerPreset = getModelProviderManifest(selectedProvider)
  const runtimeConfig = useMemo(
    () => resolveRuntimeConfig(selectedProvider, providerRuntimeConfigs),
    [providerRuntimeConfigs, selectedProvider]
  )
  const {
    getProviderValidationState,
    applyProviderValidationState,
    hydrateProviderValidationState,
    runProviderValidation,
  } = useProviderValidation(t)
  const currentProviderValidationState = getProviderValidationState(selectedProvider)
  const shouldUsePassiveProviderValidation = !providerPreset.apiKeyOptional
  const apiKeyValue = runtimeConfig.apiKey || providerPreset.defaultApiKey || ''
  const baseURLValue = runtimeConfig.baseURL || providerPreset.defaultBaseURL
  const defaultModel = resolveRuntimeDefaultModel(selectedProvider, runtimeConfig)
  const modelInputDisabled = shouldDisableProviderModelSelection({
    apiKey: apiKeyValue,
    apiKeyOptional: providerPreset.apiKeyOptional,
  })
  const [modelDraft, setModelDraft] = useState(() =>
    resolveRuntimeDefaultModel(
      initialProvider,
      resolveRuntimeConfig(initialProvider, providerRuntimeConfigs)
    )
  )
  const [modelCatalogState, setModelCatalogState] = useState<ProviderModelCatalogState>({
    provider: selectedProvider,
    signature: '',
    status: 'idle',
    catalog: null,
    error: null,
  })
  const modelCatalogStateRef = useRef(modelCatalogState)
  const didRunInitialModelCatalogLoadRef = useRef(false)

  const providerOptions = buildProviderSettingsOptions({
    presets: ChatProviderPresets,
    selectedProvider,
    includeDebugProviders,
    includeManagedProviders,
  })

  useEffect(() => {
    setSelectedProvider(initialProvider)
  }, [initialProvider])

  useEffect(() => {
    setModelDraft(defaultModel)
  }, [defaultModel])

  useEffect(() => {
    modelCatalogStateRef.current = modelCatalogState
  }, [modelCatalogState])

  const applyModelCatalogState = useCallback((nextState: ProviderModelCatalogState): void => {
    modelCatalogStateRef.current = nextState
    setModelCatalogState(nextState)
  }, [])

  useEffect(() => {
    hydrateProviderValidationState(selectedProvider, apiKeyValue, baseURLValue, {
      autoValidate: shouldUsePassiveProviderValidation,
      useCache: shouldUsePassiveProviderValidation,
    })
  }, [
    apiKeyValue,
    baseURLValue,
    hydrateProviderValidationState,
    selectedProvider,
    shouldUsePassiveProviderValidation,
  ])

  const currentModelCatalogSignature = useMemo(
    () =>
      createProviderModelCatalogSignature({
        provider: selectedProvider,
        apiKey: apiKeyValue,
        baseURL: baseURLValue,
        adapter: runtimeConfig.adapter,
      }),
    [apiKeyValue, baseURLValue, runtimeConfig.adapter, selectedProvider]
  )
  const activeModelCatalog =
    modelCatalogState.provider === selectedProvider &&
    modelCatalogState.signature === currentModelCatalogSignature
      ? modelCatalogState.catalog
      : null
  const modelCatalogStatus =
    modelCatalogState.provider === selectedProvider &&
    modelCatalogState.signature === currentModelCatalogSignature
      ? modelCatalogState.status
      : 'idle'
  const modelCatalogError =
    modelCatalogState.provider === selectedProvider &&
    modelCatalogState.signature === currentModelCatalogSignature
      ? modelCatalogState.error
      : null
  const modelOptions = useMemo(
    () =>
      buildProviderSuggestedModelOptions({
        provider: selectedProvider,
        currentModel: modelDraft,
        catalog: activeModelCatalog,
        managedModel,
        disabledDescription: t('chat.modelDisabledByAdministrator'),
      }),
    [activeModelCatalog, managedModel, modelDraft, selectedProvider, t]
  )

  const loadModelSuggestions = useCallback(
    (options: { force?: boolean } = {}): void => {
      if (modelInputDisabled) {
        applyModelCatalogState({
          provider: selectedProvider,
          signature: currentModelCatalogSignature,
          status: 'idle',
          catalog: null,
          error: null,
        })
        return
      }

      const currentState = modelCatalogStateRef.current
      if (
        !options.force &&
        currentState.provider === selectedProvider &&
        currentState.signature === currentModelCatalogSignature &&
        (currentState.status === 'loading' || currentState.status === 'loaded')
      )
        return

      const cachedCatalog = readCachedProviderModelCatalog(
        selectedProvider,
        currentModelCatalogSignature
      )
      if (cachedCatalog) {
        applyModelCatalogState({
          provider: selectedProvider,
          signature: currentModelCatalogSignature,
          status: 'loaded',
          catalog: cachedCatalog,
          error: toNullable(cachedCatalog.error),
        })
        return
      }

      applyModelCatalogState({
        provider: selectedProvider,
        signature: currentModelCatalogSignature,
        status: 'loading',
        catalog: activeModelCatalog,
        error: null,
      })

      void import('@/ipc')
        .then(({ rendererIpc }) =>
          rendererIpc.settings.listProviderModels({
            provider: selectedProvider,
            apiKey: apiKeyValue,
            baseURL: baseURLValue,
            defaultModel,
            adapter: runtimeConfig.adapter,
          })
        )
        .then((result) => {
          if (!result.ok) {
            applyModelCatalogState({
              provider: selectedProvider,
              signature: currentModelCatalogSignature,
              status: 'error',
              catalog: null,
              error: result.error.message,
            })
            return
          }

          applyModelCatalogState({
            provider: selectedProvider,
            signature: currentModelCatalogSignature,
            status: result.data.error ? 'error' : 'loaded',
            catalog: result.data,
            error: toNullable(result.data.error),
          })
          rememberProviderModelCatalog(selectedProvider, currentModelCatalogSignature, result.data)
        })
        .catch((error) => {
          applyModelCatalogState({
            provider: selectedProvider,
            signature: currentModelCatalogSignature,
            status: 'error',
            catalog: null,
            error: AppError.getMessage(error),
          })
        })
    },
    [
      activeModelCatalog,
      applyModelCatalogState,
      apiKeyValue,
      baseURLValue,
      currentModelCatalogSignature,
      defaultModel,
      modelInputDisabled,
      runtimeConfig.adapter,
      selectedProvider,
    ]
  )

  useEffect(() => {
    if (didRunInitialModelCatalogLoadRef.current) return

    didRunInitialModelCatalogLoadRef.current = true
    loadModelSuggestions({ force: true })
  }, [loadModelSuggestions])

  const applyProviderPreset = useCallback(
    (provider: ChatProviderId): void => {
      const nextPreset = getModelProviderManifest(provider)
      const nextRuntimeConfig = resolveRuntimeConfig(provider, providerRuntimeConfigs)
      const nextApiKey = nextRuntimeConfig.apiKey || nextPreset.defaultApiKey || ''
      const nextBaseURL = nextRuntimeConfig.baseURL || nextPreset.defaultBaseURL
      const shouldUsePassiveValidation = !nextPreset.apiKeyOptional

      setSelectedProvider(provider)
      hydrateProviderValidationState(provider, nextApiKey, nextBaseURL, {
        autoValidate: shouldUsePassiveValidation,
        useCache: shouldUsePassiveValidation,
      })
    },
    [hydrateProviderValidationState, providerRuntimeConfigs]
  )

  const persistCurrentRuntimeConfig = useCallback(
    (patch: Partial<AgentProviderRuntimeConfig>): void => {
      void setProviderRuntimeConfig(selectedProvider, {
        enabled: true,
        defaultModel,
        baseURL: baseURLValue,
        ...patch,
      })
    },
    [baseURLValue, defaultModel, selectedProvider, setProviderRuntimeConfig]
  )

  const apiKeyHint = providerPreset.defaultApiKey
    ? t('settings.apiKeyHintDefaultValue', { value: providerPreset.defaultApiKey })
    : providerPreset.apiKeyOptional
      ? t('settings.apiKeyHintOptional')
      : providerPreset.defaultApiKeyEnv
        ? t('settings.apiKeyHintFallback', { env: providerPreset.defaultApiKeyEnv })
        : t('settings.apiKeyHintDefault')

  const providerValidationActionLabel =
    currentProviderValidationState?.status === 'checking'
      ? t('settings.providerValidationChecking')
      : currentProviderValidationState?.status === 'valid'
        ? t('settings.providerValidationReset')
        : t('settings.providerValidationAction')

  const providerValidationActionDisabled =
    currentProviderValidationState?.status === 'checking' ||
    (currentProviderValidationState?.status !== 'valid' &&
      apiKeyValue.isBlank &&
      !providerPreset.apiKeyOptional)

  const validateCurrentProvider = useCallback((): void => {
    void runProviderValidation({
      ...runtimeConfig,
      provider: selectedProvider,
      enabled: true,
      apiKey: apiKeyValue,
      baseURL: baseURLValue,
      defaultModel,
    })
  }, [
    apiKeyValue,
    baseURLValue,
    defaultModel,
    runProviderValidation,
    runtimeConfig,
    selectedProvider,
  ])

  const updateApiKey = useCallback(
    (nextApiKey: string): void => {
      persistCurrentRuntimeConfig({ apiKey: nextApiKey })
      applyProviderValidationState(selectedProvider, nextApiKey, baseURLValue, {
        status: 'idle',
        message: null,
      })
    },
    [applyProviderValidationState, baseURLValue, persistCurrentRuntimeConfig, selectedProvider]
  )

  const updateBaseURL = useCallback(
    (nextBaseURL: string): void => {
      persistCurrentRuntimeConfig({ baseURL: nextBaseURL })
      applyProviderValidationState(selectedProvider, apiKeyValue, nextBaseURL, {
        status: 'idle',
        message: null,
      })
    },
    [apiKeyValue, applyProviderValidationState, persistCurrentRuntimeConfig, selectedProvider]
  )

  const updateModelDraft = useCallback((nextModel: string): void => {
    setModelDraft(nextModel)
  }, [])

  const commitModelDraft = useCallback(
    (nextModelDraft?: string): Nullable<string> => {
      const nextModel =
        (nextModelDraft ?? modelDraft).trim() ||
        getResolvedProviderModel(selectedProvider, undefined)
      if (nextModel === defaultModel) {
        setModelDraft(nextModel)
        return null
      }

      setModelDraft(nextModel)
      persistCurrentRuntimeConfig({ defaultModel: nextModel })
      return nextModel
    },
    [defaultModel, modelDraft, persistCurrentRuntimeConfig, selectedProvider]
  )

  const handleApiKeyBlur = useCallback((): void => {
    if (
      providerPreset.apiKeyOptional ||
      apiKeyValue.isBlank ||
      currentProviderValidationState?.status === 'valid'
    )
      return

    validateCurrentProvider()
  }, [
    apiKeyValue,
    currentProviderValidationState?.status,
    providerPreset.apiKeyOptional,
    validateCurrentProvider,
  ])

  const handleProviderValidationAction = useCallback((): void => {
    if (currentProviderValidationState?.status === 'valid') {
      const resetApiKey = providerPreset.defaultApiKey || ''

      persistCurrentRuntimeConfig({ apiKey: resetApiKey })
      applyProviderValidationState(selectedProvider, resetApiKey, baseURLValue, {
        status: 'idle',
        message: null,
      })
      return
    }

    validateCurrentProvider()
  }, [
    applyProviderValidationState,
    baseURLValue,
    currentProviderValidationState?.status,
    persistCurrentRuntimeConfig,
    providerPreset.defaultApiKey,
    selectedProvider,
    validateCurrentProvider,
  ])

  return {
    provider: {
      selected: selectedProvider,
      options: providerOptions,
      applyPreset: applyProviderPreset,
    },
    apiKey: {
      value: apiKeyValue,
      hint: apiKeyHint,
      update: updateApiKey,
      handleBlur: handleApiKeyBlur,
    },
    baseURL: {
      value: baseURLValue,
      update: updateBaseURL,
    },
    validation: {
      currentState: currentProviderValidationState,
      actionLabel: providerValidationActionLabel,
      actionDisabled: providerValidationActionDisabled,
      handleAction: handleProviderValidationAction,
    },
    model: {
      draft: modelDraft,
      options: modelOptions,
      catalogStatus: modelCatalogStatus,
      catalogError: modelCatalogError,
      disabled: modelInputDisabled,
      updateDraft: updateModelDraft,
      commitDraft: commitModelDraft,
      loadSuggestions: loadModelSuggestions,
    },
  }
}

export type { ProviderValidationState }
