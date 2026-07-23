import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { first, isBlank, isTrue, isUndefined, toNullable } from '@velaros/core'
import {
  ChatProviderPresets,
  getDefaultProviderRuntimeConfig,
  getModelProviderManifest,
  getProviderModelLabel,
} from '@velaros/core/constants/chat'
import { AppError } from '@velaros/core/error'
import type {
  AgentProviderRuntimeConfig,
  ChatProviderId,
  EmbeddingProviderTarget,
  KnowledgeEmbeddingConfig,
  ProviderModelCatalog,
} from '@velaros/core/types'
import {
  filterEmbeddingModelCandidates,
  resolveAutoEmbeddingSelection,
  resolveDefaultEmbeddingModelForProvider,
} from '@velaros/core/utils/EmbeddingModelSelection'
import { type SelectOption } from '@velaros/ui/primitives/forms/Select'
import type { TextSelectOption } from '@velaros/ui/primitives/forms/TextSelect'

import type { EmbeddingModelSettingsCardProps } from '@components/business/model'
import { useRendererPreferences, useSystemConfig } from '@hooks/app/provider/AppConfigProvider'
import { isProviderAvailableForModelSelection } from '@utils/model/modelOptions.utils'
import { useI18n } from '@/i18n'

const DefaultEmbeddingProviderTarget = 'auto' satisfies EmbeddingProviderTarget

type EmbeddingModelCatalogStatus = 'idle' | 'loading' | 'loaded' | 'error'

interface EmbeddingModelCatalogState {
  provider: Nullable<ChatProviderId>
  signature: string
  status: EmbeddingModelCatalogStatus
  catalog: Nullable<ProviderModelCatalog>
  error: Nullable<string>
}

export interface EmbeddingModelControlState {
  visible: boolean
  disabled: boolean
}

interface UseEmbeddingModelSettingsOptions {
  currentProvider: ChatProviderId
  candidateModels: readonly string[]
}

function isConcreteEmbeddingProviderTarget(
  value: EmbeddingProviderTarget
): value is ChatProviderId {
  return value !== 'auto' && value !== 'chat-config'
}

function resolveRuntimeConfig(
  provider: ChatProviderId,
  providerRuntimeConfigs: AgentProviderRuntimeConfig[]
): AgentProviderRuntimeConfig {
  return (
    providerRuntimeConfigs.find((item) => item.provider === provider) ??
    getDefaultProviderRuntimeConfig(provider)
  )
}

function hashEmbeddingModelCatalogSignaturePart(value: string): string {
  let hash = 2166136261
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0).toString(16).padStart(8, '0')
}

function createEmbeddingModelCatalogSignature({
  provider,
  apiKey,
  baseURL,
  adapter,
}: Pick<AgentProviderRuntimeConfig, 'provider' | 'apiKey' | 'baseURL' | 'adapter'>): string {
  const adapterSource = adapter?.source?.trim() ?? ''
  return JSON.stringify({
    provider,
    apiKeyHash: hashEmbeddingModelCatalogSignaturePart(apiKey.trim()),
    baseURL: baseURL.trim(),
    adapter: isBlank(adapterSource)
      ? null
      : {
          providerId: adapter?.providerId?.trim() ?? '',
          filename: adapter?.filename?.trim() ?? '',
          sourceHash: hashEmbeddingModelCatalogSignaturePart(adapterSource),
        },
  })
}

function appendEmbeddingModelOption(
  options: TextSelectOption[],
  seen: Set<string>,
  provider: ChatProviderId,
  value: string,
  label?: string
): void {
  const trimmed = value.trim()
  if (isBlank(trimmed) || seen.has(trimmed)) return

  seen.add(trimmed)
  options.push({
    value: trimmed,
    label: label?.trim() || getProviderModelLabel(provider, trimmed),
  })
}

export function buildEmbeddingModelOptions({
  provider,
  currentModel,
  catalog,
}: {
  provider: ChatProviderId
  currentModel: string
  catalog: Nullable<ProviderModelCatalog>
}): TextSelectOption[] {
  const options: TextSelectOption[] = []
  const seen = new Set<string>()

  appendEmbeddingModelOption(options, seen, provider, currentModel)
  appendEmbeddingModelOption(
    options,
    seen,
    provider,
    resolveDefaultEmbeddingModelForProvider(provider)
  )

  if (catalog?.provider !== provider) return options

  const embeddingModelIds = new Set(
    filterEmbeddingModelCandidates(catalog.models.map((model) => model.id))
  )
  catalog.models.forEach((entry) => {
    if (!embeddingModelIds.has(entry.id)) return
    appendEmbeddingModelOption(options, seen, provider, entry.id, entry.label)
  })

  return options
}

export function resolveEmbeddingModelControlState(
  providerSelection: EmbeddingProviderTarget
): EmbeddingModelControlState {
  const visible = providerSelection !== 'auto' && providerSelection !== 'chat-config'
  return {
    visible,
    disabled:
      !visible ||
      (isConcreteEmbeddingProviderTarget(providerSelection) &&
        isTrue(getModelProviderManifest(providerSelection).providerScript?.embeddingModelLocked)),
  }
}

export function buildEmbeddingProviderChangePatch({
  value,
  currentProvider,
  candidateModels,
}: {
  value: EmbeddingProviderTarget
  currentProvider: ChatProviderId
  candidateModels: readonly string[]
}): Partial<KnowledgeEmbeddingConfig> {
  if (value === 'auto' || value === 'chat-config') {
    const resolved = resolveAutoEmbeddingSelection({
      provider: currentProvider,
      candidateModels,
    })
    return {
      provider: 'auto',
      model: resolved.model,
    }
  }

  return {
    provider: value,
    model: resolveDefaultEmbeddingModelForProvider(value),
  }
}

export function resolveEmbeddingModelDraft({
  providerSelection,
  configuredModel,
  currentProvider,
  candidateModels,
}: {
  providerSelection: EmbeddingProviderTarget
  configuredModel: string
  currentProvider: ChatProviderId
  candidateModels: readonly string[]
}): string {
  if (
    isConcreteEmbeddingProviderTarget(providerSelection) &&
    getModelProviderManifest(providerSelection).providerScript?.embeddingModelLocked
  )
    return resolveDefaultEmbeddingModelForProvider(providerSelection)

  const model = configuredModel.trim()
  if (!isBlank(model)) return model

  if (providerSelection === 'auto' || providerSelection === 'chat-config')
    return resolveAutoEmbeddingSelection({
      provider: currentProvider,
      candidateModels,
    }).model

  return resolveDefaultEmbeddingModelForProvider(providerSelection)
}

export function useEmbeddingModelSettings({
  currentProvider,
  candidateModels,
}: UseEmbeddingModelSettingsOptions): EmbeddingModelSettingsCardProps {
  const { t } = useI18n()
  const { debugFeaturesEnabled } = useRendererPreferences()
  const { knowledgeEmbedding, providerRuntimeConfigs, setKnowledgeEmbeddingConfig } =
    useSystemConfig().modelProvider
  const providerOptions = useMemo(
    (): Array<SelectOption<EmbeddingProviderTarget>> => [
      {
        value: 'auto',
        label: t('settings.embeddingProviderAutoLabel'),
        description: t('settings.embeddingProviderAutoHint'),
      },
      ...ChatProviderPresets.filter(
        (preset) =>
          isProviderAvailableForModelSelection(preset.id, providerRuntimeConfigs) &&
          (!preset.debugOnly || debugFeaturesEnabled || preset.id === knowledgeEmbedding.provider)
      ).map((preset) => ({
        value: preset.id,
        label: preset.label,
        description: preset.description,
      })),
    ],
    [debugFeaturesEnabled, knowledgeEmbedding.provider, providerRuntimeConfigs, t]
  )

  const optionValueSet = useMemo(
    () => new Set(providerOptions.map((opt) => opt.value)),
    [providerOptions]
  )

  const providerSelection = useMemo((): EmbeddingProviderTarget => {
    if (optionValueSet.has(knowledgeEmbedding.provider)) return knowledgeEmbedding.provider

    return optionValueSet.has(DefaultEmbeddingProviderTarget)
      ? DefaultEmbeddingProviderTarget
      : (first(providerOptions)?.value ?? DefaultEmbeddingProviderTarget)
  }, [knowledgeEmbedding.provider, optionValueSet, providerOptions])
  const resolvedModelDraft = useMemo(
    () =>
      resolveEmbeddingModelDraft({
        providerSelection,
        configuredModel: knowledgeEmbedding.model,
        currentProvider,
        candidateModels,
      }),
    [candidateModels, currentProvider, knowledgeEmbedding.model, providerSelection]
  )
  const [modelDraft, setModelDraft] = useState(resolvedModelDraft)
  const modelControlState = useMemo(
    () => resolveEmbeddingModelControlState(providerSelection),
    [providerSelection]
  )
  const selectedEmbeddingProvider = useMemo(
    () => (isConcreteEmbeddingProviderTarget(providerSelection) ? providerSelection : null),
    [providerSelection]
  )
  const selectedProviderManifest = useMemo(
    () => (selectedEmbeddingProvider ? getModelProviderManifest(selectedEmbeddingProvider) : null),
    [selectedEmbeddingProvider]
  )
  const runtimeConfig = useMemo(
    () =>
      selectedEmbeddingProvider
        ? resolveRuntimeConfig(selectedEmbeddingProvider, providerRuntimeConfigs)
        : null,
    [providerRuntimeConfigs, selectedEmbeddingProvider]
  )
  const apiKeyValue = runtimeConfig?.apiKey || selectedProviderManifest?.defaultApiKey || ''
  const baseURLValue = runtimeConfig?.baseURL || selectedProviderManifest?.defaultBaseURL || ''
  const defaultEmbeddingModel = selectedEmbeddingProvider
    ? resolveDefaultEmbeddingModelForProvider(selectedEmbeddingProvider)
    : ''
  const currentModelCatalogSignature = useMemo(
    () =>
      selectedEmbeddingProvider && runtimeConfig
        ? createEmbeddingModelCatalogSignature({
            provider: selectedEmbeddingProvider,
            apiKey: apiKeyValue,
            baseURL: baseURLValue,
            adapter: runtimeConfig.adapter,
          })
        : '',
    [apiKeyValue, baseURLValue, runtimeConfig, selectedEmbeddingProvider]
  )
  const [modelCatalogState, setModelCatalogState] = useState<EmbeddingModelCatalogState>({
    provider: selectedEmbeddingProvider,
    signature: '',
    status: 'idle',
    catalog: null,
    error: null,
  })
  const modelCatalogStateRef = useRef(modelCatalogState)

  useEffect(() => {
    modelCatalogStateRef.current = modelCatalogState
  }, [modelCatalogState])

  const applyModelCatalogState = useCallback((nextState: EmbeddingModelCatalogState): void => {
    modelCatalogStateRef.current = nextState
    setModelCatalogState(nextState)
  }, [])

  const activeModelCatalog =
    selectedEmbeddingProvider &&
    modelCatalogState.provider === selectedEmbeddingProvider &&
    modelCatalogState.signature === currentModelCatalogSignature
      ? modelCatalogState.catalog
      : null
  const modelCatalogStatus =
    selectedEmbeddingProvider &&
    modelCatalogState.provider === selectedEmbeddingProvider &&
    modelCatalogState.signature === currentModelCatalogSignature
      ? modelCatalogState.status
      : 'idle'
  const modelOptions = useMemo(
    () =>
      selectedEmbeddingProvider
        ? buildEmbeddingModelOptions({
            provider: selectedEmbeddingProvider,
            currentModel: modelDraft,
            catalog: activeModelCatalog,
          })
        : [],
    [activeModelCatalog, modelDraft, selectedEmbeddingProvider]
  )

  useEffect(() => {
    setModelDraft(resolvedModelDraft)
  }, [resolvedModelDraft])

  const handleProviderChange = useCallback(
    (value: EmbeddingProviderTarget) => {
      const patch = buildEmbeddingProviderChangePatch({
        value,
        currentProvider,
        candidateModels,
      })
      if (!isUndefined(patch.model)) setModelDraft(patch.model)
      void setKnowledgeEmbeddingConfig(patch)
    },
    [candidateModels, currentProvider, setKnowledgeEmbeddingConfig]
  )

  const loadModelOptions = useCallback(
    (options: { force?: boolean } = {}): void => {
      if (
        !selectedEmbeddingProvider ||
        !selectedProviderManifest ||
        !runtimeConfig ||
        !modelControlState.visible ||
        modelControlState.disabled
      ) {
        applyModelCatalogState({
          provider: selectedEmbeddingProvider,
          signature: currentModelCatalogSignature,
          status: 'idle',
          catalog: null,
          error: null,
        })
        return
      }

      if (isBlank(apiKeyValue) && !selectedProviderManifest.apiKeyOptional) {
        applyModelCatalogState({
          provider: selectedEmbeddingProvider,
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
        currentState.provider === selectedEmbeddingProvider &&
        currentState.signature === currentModelCatalogSignature &&
        (currentState.status === 'loading' || currentState.status === 'loaded')
      )
        return

      applyModelCatalogState({
        provider: selectedEmbeddingProvider,
        signature: currentModelCatalogSignature,
        status: 'loading',
        catalog: activeModelCatalog,
        error: null,
      })

      void import('@/ipc')
        .then(({ rendererIpc }) =>
          rendererIpc.settings.listProviderModels({
            provider: selectedEmbeddingProvider,
            apiKey: apiKeyValue,
            baseURL: baseURLValue,
            defaultModel: defaultEmbeddingModel || modelDraft,
            adapter: runtimeConfig.adapter,
            purpose: 'embedding',
          })
        )
        .then((result) => {
          if (!result.ok) {
            applyModelCatalogState({
              provider: selectedEmbeddingProvider,
              signature: currentModelCatalogSignature,
              status: 'error',
              catalog: null,
              error: result.error.message,
            })
            return
          }

          applyModelCatalogState({
            provider: selectedEmbeddingProvider,
            signature: currentModelCatalogSignature,
            status: result.data.error ? 'error' : 'loaded',
            catalog: result.data,
            error: toNullable(result.data.error),
          })
        })
        .catch((error) => {
          applyModelCatalogState({
            provider: selectedEmbeddingProvider,
            signature: currentModelCatalogSignature,
            status: 'error',
            catalog: null,
            error: AppError.getMessage(error),
          })
        })
    },
    [
      activeModelCatalog,
      apiKeyValue,
      applyModelCatalogState,
      baseURLValue,
      currentModelCatalogSignature,
      defaultEmbeddingModel,
      modelControlState.disabled,
      modelControlState.visible,
      modelDraft,
      runtimeConfig,
      selectedEmbeddingProvider,
      selectedProviderManifest,
    ]
  )

  useEffect(() => {
    if (!modelControlState.visible || modelControlState.disabled) return
    loadModelOptions()
  }, [loadModelOptions, modelControlState.disabled, modelControlState.visible])

  useEffect(() => {
    if (
      !isConcreteEmbeddingProviderTarget(providerSelection) ||
      !getModelProviderManifest(providerSelection).providerScript?.embeddingModelLocked
    )
      return

    const lockedModel = resolveDefaultEmbeddingModelForProvider(providerSelection)
    if (knowledgeEmbedding.model === lockedModel) return

    void setKnowledgeEmbeddingConfig({ model: lockedModel })
  }, [knowledgeEmbedding.model, providerSelection, setKnowledgeEmbeddingConfig])

  const commitModelDraft = useCallback(
    (value?: string) => {
      if (modelControlState.disabled) return

      const next = (value ?? modelDraft).trim()
      if (next === knowledgeEmbedding.model) return

      void setKnowledgeEmbeddingConfig({ model: next })
    },
    [knowledgeEmbedding.model, modelControlState.disabled, modelDraft, setKnowledgeEmbeddingConfig]
  )

  const copy = useMemo(
    (): EmbeddingModelSettingsCardProps['copy'] => ({
      embeddingProviderLabel: t('settings.embeddingProviderLabel'),
      embeddingProviderHint: t('settings.embeddingProviderHint'),
      embeddingModelLabel: t('settings.embeddingModelLabel'),
      embeddingModelHint: t('settings.embeddingModelHint'),
      embeddingModelPlaceholder: t('settings.embeddingModelPlaceholder'),
    }),
    [t]
  )

  return {
    copy,
    providerSelection,
    providerOptions,
    modelDraft,
    modelOptions,
    modelLoading: modelCatalogStatus === 'loading',
    modelInputVisible: modelControlState.visible,
    modelInputDisabled: modelControlState.disabled,
    setModelDraft,
    onProviderChange: handleProviderChange,
    onModelOptionsOpen: loadModelOptions,
    onModelDraftCommit: commitModelDraft,
  }
}
