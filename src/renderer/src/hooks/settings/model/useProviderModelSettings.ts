import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AppError, isBlank, isEmpty, isObject, isPresent, toNullable } from '@velaros-ai/core'
import type { Result } from '@velaros-ai/core/result'
import type {
  AgentProviderRuntimeConfig,
  ChatProviderId,
  ModelProviderPreset,
  ProviderModelCatalog,
} from '@velaros-ai/model/contracts'

import {
  getDesktopDefaultProviderRuntimeConfig,
  getDesktopModelProviderPreset,
  listDesktopModelProviderPresets,
  resolveDesktopProviderModel,
} from '@shared/model/DesktopModelCatalog'
import {
  type ProviderValidationState,
  useProviderValidation,
} from '@hooks/settings/model/useProviderValidation'
import { isProviderAvailableForModelSelection } from '@utils/model/modelOptions.utils'
import { getProviderValidationSignature } from '@utils/model/providerValidation.utils'
import {
  buildProviderSuggestedModelOptions,
  type ProviderSuggestedModelOption,
} from '@utils/model/providerSuggestedModelOptions.utils'
import { createLocalStorageJsonStore } from '@utils/storage'
import type { MessageKey } from '@/i18n'
import { rendererIpc } from '@/ipc'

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
  t: Translate
}

interface UseProviderModelSettingsReturn {
  provider: {
    selected: ChatProviderId
    options: Array<{ value: ChatProviderId; label: string; description: string }>
    applyPreset: (provider: ChatProviderId) => ProviderPresetChatConfigPatch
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

interface ProviderPresetChatConfigPatch {
  provider: ChatProviderId
  apiKey: string
  baseURL: string
  model: string
}

type ProviderModelCatalogStatus = 'idle' | 'loading' | 'loaded' | 'error'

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
type ProviderInputDrafts = Partial<Record<ChatProviderId, string>>

const ProviderModelCatalogCacheTtlMs = 24 * 60 * 60 * 1000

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
    getDesktopDefaultProviderRuntimeConfig(provider, providerRuntimeConfigs)
  )
}

function resolveProviderInputValue(
  provider: ChatProviderId,
  drafts: ProviderInputDrafts,
  persistedValue: string,
  fallbackValue: string
): string {
  if (Object.hasOwn(drafts, provider)) return drafts[provider] ?? ''
  return persistedValue || fallbackValue
}

export function resolveProviderApiKeyInputValue(
  provider: ChatProviderId,
  drafts: ProviderInputDrafts,
  runtimeConfig: Pick<AgentProviderRuntimeConfig, 'apiKey'>,
  preset: Pick<ModelProviderPreset, 'defaultApiKey'>
): string {
  return resolveProviderInputValue(
    provider,
    drafts,
    runtimeConfig.apiKey,
    preset.defaultApiKey || ''
  )
}

export function resolveProviderBaseURLInputValue(
  provider: ChatProviderId,
  drafts: ProviderInputDrafts,
  runtimeConfig: Pick<AgentProviderRuntimeConfig, 'baseURL'>,
  preset: Pick<ModelProviderPreset, 'defaultBaseURL'>
): string {
  return resolveProviderInputValue(provider, drafts, runtimeConfig.baseURL, preset.defaultBaseURL)
}

function resolveRuntimeDefaultModel(
  provider: ChatProviderId,
  runtimeConfig: AgentProviderRuntimeConfig,
  providerRuntimeConfigs: AgentProviderRuntimeConfig[]
): string {
  return resolveDesktopProviderModel(
    provider,
    runtimeConfig.defaultModel || undefined,
    providerRuntimeConfigs
  )
}

function hashModelCatalogSignaturePart(value: string): string {
  let hash = 2166136261
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0).toString(16).padStart(8, '0')
}

function shouldDisableProviderModelSelection({
  apiKey,
  apiKeyOptional,
}: {
  apiKey: string
  apiKeyOptional?: boolean
}): boolean {
  return !apiKeyOptional && isBlank(apiKey.trim())
}

function createProviderModelCatalogSignature({
  provider,
  apiKey,
  baseURL,
}: Pick<AgentProviderRuntimeConfig, 'provider' | 'apiKey' | 'baseURL'>): string {
  return JSON.stringify({
    provider,
    apiKeyHash: hashModelCatalogSignaturePart(apiKey.trim()),
    baseURL: baseURL.trim(),
  })
}

function getCachedProviderModelCatalog({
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
  if (isEmpty(entry.catalog.models) || isPresent(entry.catalog.error)) return null
  if (now - entry.cachedAt >= ProviderModelCatalogCacheTtlMs) return null

  return entry.catalog
}

function writeProviderModelCatalogCacheEntry({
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
  if (isEmpty(catalog.models) || isPresent(catalog.error)) return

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

function buildProviderPresetChatConfigPatch(
  provider: ChatProviderId,
  providerRuntimeConfigs: AgentProviderRuntimeConfig[]
): ProviderPresetChatConfigPatch {
  const providerPreset = getDesktopModelProviderPreset(provider, providerRuntimeConfigs)
  const runtimeConfig = resolveRuntimeConfig(provider, providerRuntimeConfigs)

  return {
    provider,
    apiKey: runtimeConfig.apiKey || providerPreset.defaultApiKey || '',
    baseURL: runtimeConfig.baseURL || providerPreset.defaultBaseURL,
    model: resolveRuntimeDefaultModel(provider, runtimeConfig, providerRuntimeConfigs),
  }
}

function buildProviderSettingsOptions({
  presets,
  selectedProvider,
  providerRuntimeConfigs,
  includeDebugProviders,
  includeManagedProviders = false,
}: {
  presets: readonly ModelProviderPreset[]
  selectedProvider: ChatProviderId
  providerRuntimeConfigs: AgentProviderRuntimeConfig[]
  includeDebugProviders: boolean
  includeManagedProviders?: boolean
}): Array<{ value: ChatProviderId; label: string; description: string }> {
  const visiblePresets = presets.filter(
    (preset) =>
      isProviderAvailableForModelSelection(preset.id, providerRuntimeConfigs) &&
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
  t,
}: UseProviderModelSettingsOptions): UseProviderModelSettingsReturn {
  const [selectedProvider, setSelectedProvider] = useState<ChatProviderId>(initialProvider)
  const providerPreset = getDesktopModelProviderPreset(selectedProvider, providerRuntimeConfigs)
  const runtimeConfig = useMemo(
    () => resolveRuntimeConfig(selectedProvider, providerRuntimeConfigs),
    [providerRuntimeConfigs, selectedProvider]
  )
  const {
    getProviderValidationState,
    applyProviderValidationState,
    hydrateProviderValidationState,
    runProviderValidation,
  } = useProviderValidation(t, providerRuntimeConfigs)
  const shouldUsePassiveProviderValidation = !providerPreset.apiKeyOptional
  const [apiKeyDrafts, setApiKeyDrafts] = useState<ProviderInputDrafts>({})
  const [baseURLDrafts, setBaseURLDrafts] = useState<ProviderInputDrafts>({})
  const apiKeyValue = resolveProviderApiKeyInputValue(
    selectedProvider,
    apiKeyDrafts,
    runtimeConfig,
    providerPreset
  )
  const baseURLValue = resolveProviderBaseURLInputValue(
    selectedProvider,
    baseURLDrafts,
    runtimeConfig,
    providerPreset
  )
  const currentProviderValidationSignature = getProviderValidationSignature(
    selectedProvider,
    apiKeyValue,
    baseURLValue
  )
  const storedProviderValidationState = getProviderValidationState(selectedProvider)
  const currentProviderValidationState =
    storedProviderValidationState?.signature === currentProviderValidationSignature
      ? storedProviderValidationState
      : undefined
  const defaultModel = resolveRuntimeDefaultModel(
    selectedProvider,
    runtimeConfig,
    providerRuntimeConfigs
  )
  const modelInputDisabled = shouldDisableProviderModelSelection({
    apiKey: apiKeyValue,
    apiKeyOptional: providerPreset.apiKeyOptional,
  })
  const [modelDraft, setModelDraft] = useState(() =>
    resolveRuntimeDefaultModel(
      initialProvider,
      resolveRuntimeConfig(initialProvider, providerRuntimeConfigs),
      providerRuntimeConfigs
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
  const handledProviderValidationSignatureRef = useRef<Nullable<string>>(null)

  const providerOptions = buildProviderSettingsOptions({
    presets: listDesktopModelProviderPresets(providerRuntimeConfigs),
    selectedProvider,
    providerRuntimeConfigs,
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
    if (handledProviderValidationSignatureRef.current === currentProviderValidationSignature) return

    handledProviderValidationSignatureRef.current = currentProviderValidationSignature
    hydrateProviderValidationState(selectedProvider, apiKeyValue, baseURLValue, {
      autoValidate: shouldUsePassiveProviderValidation,
      useCache: shouldUsePassiveProviderValidation,
    })
  }, [
    apiKeyValue,
    baseURLValue,
    currentProviderValidationSignature,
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
      }),
    [apiKeyValue, baseURLValue, selectedProvider]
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
        providerRuntimeConfigs,
      }),
    [activeModelCatalog, modelDraft, providerRuntimeConfigs, selectedProvider]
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

      void rendererIpc.settings
        .listProviderModels({
          provider: selectedProvider,
          apiKey: apiKeyValue,
          baseURL: baseURLValue,
          defaultModel,
        })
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
      selectedProvider,
    ]
  )

  useEffect(() => {
    if (didRunInitialModelCatalogLoadRef.current) return

    didRunInitialModelCatalogLoadRef.current = true
    loadModelSuggestions({ force: true })
  }, [loadModelSuggestions])

  const applyProviderPreset = useCallback(
    (provider: ChatProviderId): ProviderPresetChatConfigPatch => {
      const nextPreset = getDesktopModelProviderPreset(provider, providerRuntimeConfigs)
      const nextRuntimeConfig = resolveRuntimeConfig(provider, providerRuntimeConfigs)
      const nextApiKey = resolveProviderApiKeyInputValue(
        provider,
        apiKeyDrafts,
        nextRuntimeConfig,
        nextPreset
      )
      const nextBaseURL = resolveProviderBaseURLInputValue(
        provider,
        baseURLDrafts,
        nextRuntimeConfig,
        nextPreset
      )

      handledProviderValidationSignatureRef.current = getProviderValidationSignature(
        provider,
        nextApiKey,
        nextBaseURL
      )
      setSelectedProvider(provider)
      applyProviderValidationState(provider, nextApiKey, nextBaseURL, {
        status: 'idle',
        message: null,
      })

      return {
        provider,
        apiKey: nextApiKey,
        baseURL: nextBaseURL,
        model: resolveRuntimeDefaultModel(provider, nextRuntimeConfig, providerRuntimeConfigs),
      }
    },
    [applyProviderValidationState, apiKeyDrafts, baseURLDrafts, providerRuntimeConfigs]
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
      ? t('settings.providerValidationCheckingAction')
      : currentProviderValidationState?.status === 'valid'
        ? t('settings.providerValidationVerified')
        : t('settings.providerValidationAction')

  const providerValidationActionDisabled =
    currentProviderValidationState?.status === 'checking' ||
    currentProviderValidationState?.status === 'valid' ||
    (isBlank(apiKeyValue) && !providerPreset.apiKeyOptional)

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
      handledProviderValidationSignatureRef.current = getProviderValidationSignature(
        selectedProvider,
        nextApiKey,
        baseURLValue
      )
      setApiKeyDrafts((previous) => ({ ...previous, [selectedProvider]: nextApiKey }))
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
      handledProviderValidationSignatureRef.current = getProviderValidationSignature(
        selectedProvider,
        apiKeyValue,
        nextBaseURL
      )
      setBaseURLDrafts((previous) => ({ ...previous, [selectedProvider]: nextBaseURL }))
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
        resolveDesktopProviderModel(selectedProvider, undefined, providerRuntimeConfigs)
      if (nextModel === defaultModel) {
        setModelDraft(nextModel)
        return null
      }

      setModelDraft(nextModel)
      persistCurrentRuntimeConfig({ defaultModel: nextModel })
      return nextModel
    },
    [
      defaultModel,
      modelDraft,
      persistCurrentRuntimeConfig,
      providerRuntimeConfigs,
      selectedProvider,
    ]
  )

  const handleApiKeyBlur = useCallback((): void => {
    if (
      providerPreset.apiKeyOptional ||
      isBlank(apiKeyValue) ||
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
    if (
      currentProviderValidationState?.status === 'checking' ||
      currentProviderValidationState?.status === 'valid'
    )
      return

    validateCurrentProvider()
  }, [currentProviderValidationState?.status, validateCurrentProvider])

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
