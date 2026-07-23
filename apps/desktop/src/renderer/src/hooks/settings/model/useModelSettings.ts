import { useCallback } from 'react'

import { first, Log, optionalWhen,toNullable } from '@velaros/core'
import {
  getModelProviderIdsByAdapterKind,
  getModelProviderManifest,
} from '@velaros/core/constants/chat'
import { isOpenRouterCompatibleProvider } from '@velaros/core/constants/modelCatalog'
import type { AgentProviderAdapterConfig, ChatProviderId } from '@velaros/core/types'

import type {
  AuxiliaryModelSettingsCardProps,
  ContextSummarizerModelSettingsCardProps,
  EmbeddingModelSettingsCardProps,
  ModelProviderConfigCardControl,
  TeamModelConfigImportCardProps,
} from '@components/business/model'
import { useRendererPreferences, useSystemConfig } from '@hooks/app/provider/AppConfigProvider'
import { useChatConfig } from '@hooks/chat/config/useChatConfig'
import {
  GeneralAuxiliaryModelTaskOrder,
  useAuxiliaryModelSettings,
} from '@hooks/settings/model/useAuxiliaryModelSettings'
import { useContextSummarizerModelSettings } from '@hooks/settings/model/useContextSummarizerModelSettings'
import { useEmbeddingModelSettings } from '@hooks/settings/model/useEmbeddingModelSettings'
import {
  buildProviderPresetChatConfigPatch,
  type ProviderValidationState,
  useProviderModelSettings,
} from '@hooks/settings/model/useProviderModelSettings'
import { useTeamModelConfigImportSettings } from '@hooks/settings/model/useTeamModelConfigImportSettings'
import { downloadTextFile } from '@utils/dom/download.utils'
import {
  buildVelarManagedTierOptions,
  getVelarManagedTierSelectionValue,
  parseVelarManagedTierOptionValue,
} from '@utils/model/modelOptions.utils'
import { useI18n } from '@/i18n'
import {
  useCloudAccount,
  useCloudFeatureAccess,
  useCloudManagedModelConfig,
} from '@/runtime/account/CloudAccountContext'

const CustomAdapterTemplateFilename = 'velaros-custom-model-adapter.template.js'

function createCustomAdapterTemplate(): string {
  return `module.exports = {
  createLanguageModelFactory({ config, helpers }) {
    const provider = helpers.createOpenAI({
      apiKey: config.apiKey,
      baseURL: config.baseURL,
      name: config.adapter?.providerId || 'custom',
    })

    return (modelId) => provider.chat(modelId)
  },
}
`
}

export interface UseModelSettingsReturn {
  managedByCloud: boolean
  providerCard: {
    control: ModelProviderConfigCardControl
    compatibilityNote?: string
  }
  embeddingCard: EmbeddingModelSettingsCardProps
  summarizerCard: ContextSummarizerModelSettingsCardProps
  auxiliaryCard: AuxiliaryModelSettingsCardProps
  teamConfigImport: Nullable<TeamModelConfigImportCardProps>
  footer: {
    saveState: ReturnType<typeof useChatConfig>['saveState']
    error: ReturnType<typeof useChatConfig>['error']
  }
}

export function useModelSettings(): UseModelSettingsReturn {
  const { t } = useI18n()
  const { debugFeaturesEnabled } = useRendererPreferences()
  const cloudFeatures = useCloudFeatureAccess()
  const managedModel = useCloudManagedModelConfig()
  const { updateManagedModelTier } = useCloudAccount()
  const { modelProvider } = useSystemConfig()
  const { providerRuntimeConfigs, setProviderRuntimeConfig } = modelProvider
  const { config: cfg, error: chatConfigError, saveState, updateConfig } = useChatConfig()
  const providerSettings = useProviderModelSettings({
    initialProvider: cfg.provider,
    providerRuntimeConfigs,
    setProviderRuntimeConfig,
    includeDebugProviders: debugFeaturesEnabled,
    includeManagedProviders: cloudFeatures.managedModel,
    t,
  })
  const providerPreset = getModelProviderManifest(providerSettings.provider.selected)
  const providerManifest = getModelProviderManifest(providerSettings.provider.selected)
  const managedByCloud = !!providerManifest.managedByCloud
  const managedTierOptions = managedModel ? buildVelarManagedTierOptions(managedModel, t) : []
  const isProviderScriptAdapter = providerManifest.adapterKind === 'provider-script'
  const canConfigureTeamModel = isOpenRouterCompatibleProvider(providerSettings.provider.selected)
  const customAdapterProviderId = first(getModelProviderIdsByAdapterKind('custom-js')) ?? 'custom'
  const isCustomAdapterProvider = providerManifest.adapterKind === 'custom-js'
  const canConfigureBaseURL = isCustomAdapterProvider || !!providerManifest.baseURLConfigurable
  const customRuntimeConfig = providerRuntimeConfigs.find(
    (item) => item.provider === customAdapterProviderId
  )
  const customAdapter = toNullable(customRuntimeConfig?.adapter)
  const embeddingCard = useEmbeddingModelSettings({
    currentProvider: providerSettings.provider.selected,
    candidateModels: providerSettings.model.options.map((option) => option.value),
  })
  const summarizerCard = useContextSummarizerModelSettings()
  const auxiliaryCard = useAuxiliaryModelSettings(GeneralAuxiliaryModelTaskOrder)
  const teamConfigImport = useTeamModelConfigImportSettings()
  const handleProviderChange = useCallback(
    (provider: ChatProviderId): void => {
      providerSettings.provider.applyPreset(provider)
      const preset = getModelProviderManifest(provider)
      if (preset.managedByCloud) {
        void setProviderRuntimeConfig(provider, {
          enabled: true,
          apiKey: preset.defaultApiKey ?? '',
          baseURL: '',
          defaultModel: preset.defaultModel,
        })
      }
      void updateConfig(buildProviderPresetChatConfigPatch(provider, providerRuntimeConfigs), {
        persist: 'immediate',
      })
    },
    [
      providerRuntimeConfigs,
      providerSettings.provider.applyPreset,
      setProviderRuntimeConfig,
      updateConfig,
    ]
  )
  const handleDefaultModelCommit = useCallback(
    (value?: string): void => {
      const nextModel = providerSettings.model.commitDraft(value)
      if (!nextModel || providerSettings.provider.selected !== cfg.provider) return

      void updateConfig({ model: nextModel }, { persist: 'immediate' })
    },
    [
      cfg.provider,
      providerSettings.model.commitDraft,
      providerSettings.provider.selected,
      updateConfig,
    ]
  )
  const handleManagedTierChange = useCallback(
    (value: string): void => {
      const tier = parseVelarManagedTierOptionValue(value)
      if (!tier || !managedModel) return
      void updateManagedModelTier(tier).catch((error) => {
        Log.tag('cloud-account').warn(
          'Failed to update the managed model tier from settings',
          error
        )
      })
    },
    [managedModel, updateManagedModelTier]
  )

  const providerCardControl: ModelProviderConfigCardControl = {
    managedByCloud,
    provider: {
      value: providerSettings.provider.selected,
      options: providerSettings.provider.options,
      onChange: handleProviderChange,
    },
    apiKey: {
      value: providerSettings.apiKey.value,
      hint: providerSettings.apiKey.hint,
      disabled: isProviderScriptAdapter,
      validationState: providerSettings.validation.currentState || undefined,
      actionLabel: providerSettings.validation.actionLabel,
      actionDisabled: providerSettings.validation.actionDisabled,
      onChange: providerSettings.apiKey.update,
      onBlur: providerSettings.apiKey.handleBlur,
      onValidate: providerSettings.validation.handleAction,
    },
    baseURL: {
      value: providerSettings.baseURL.value,
      visible: canConfigureBaseURL,
      onChange: providerSettings.baseURL.update,
    },
    model: {
      value:
        managedByCloud && managedModel
          ? getVelarManagedTierSelectionValue(managedModel)
          : providerSettings.model.draft,
      options: managedByCloud ? managedTierOptions : providerSettings.model.options,
      loading: managedByCloud ? !managedModel : providerSettings.model.catalogStatus === 'loading',
      disabled: managedByCloud ? !managedModel : providerSettings.model.disabled,
      onOpen: managedByCloud ? () => undefined : providerSettings.model.loadSuggestions,
      onChange: managedByCloud ? handleManagedTierChange : providerSettings.model.updateDraft,
      onCommit: managedByCloud ? () => undefined : handleDefaultModelCommit,
    },
    adapter: optionalWhen(isCustomAdapterProvider, {
      providerId: customAdapter?.providerId ?? '',
      filename: customAdapter?.filename ?? '',
      onProviderIdChange: (providerId: string) => {
        const nextAdapter: AgentProviderAdapterConfig = {
          kind: 'js',
          providerId,
          filename: customAdapter?.filename ?? '',
          source: customAdapter?.source ?? '',
        }
        void setProviderRuntimeConfig(customAdapterProviderId, {
          enabled: true,
          adapter: nextAdapter,
        })
      },
      onFileImport: (file: File) => {
        const reader = new FileReader()
        reader.onload = (): void => {
          const source = String(reader.result ?? '')
          void setProviderRuntimeConfig(customAdapterProviderId, {
            enabled: true,
            adapter: {
              kind: 'js',
              providerId: customAdapter?.providerId ?? '',
              filename: file.name,
              source,
            },
          })
        }
        reader.readAsText(file, 'UTF-8')
      },
      onDownloadTemplate: () => {
        downloadTextFile(CustomAdapterTemplateFilename, createCustomAdapterTemplate(), {
          mimeType: 'text/javascript;charset=utf-8',
        })
      },
    }),
  }
  return {
    managedByCloud,
    providerCard: {
      control: providerCardControl,
      compatibilityNote: providerPreset.compatibilityNote,
    },
    embeddingCard,
    summarizerCard,
    auxiliaryCard,
    teamConfigImport: canConfigureTeamModel ? teamConfigImport : null,
    footer: {
      saveState,
      error: chatConfigError,
    },
  }
}

export type { ProviderValidationState }
