import { useCallback } from 'react'
import { first, Log, optionalWhen, toNullable } from '@velaros-ai/core'
import type {
  AgentProviderAdapterConfig,
  ChatProviderId,
  ModelProviderAdapterKind,
} from '@velaros-ai/model/contracts'

import {
  getDesktopModelProviderPreset,
  listDesktopModelProviderPresets,
} from '@shared/model/DesktopModelCatalog'
import type {
  AuxiliaryModelSettingsCardProps,
  ModelProviderConfigCardControl,
} from '@components/business/model'
import { useAppConfig, useRendererPreferences } from '@hooks/app/provider/AppConfigProvider'
import { useChatConfig } from '@hooks/chat/config/useChatConfig'
import { useAuxiliaryModelSettings } from '@hooks/settings/model/useAuxiliaryModelSettings'
import {
  buildProviderPresetChatConfigPatch,
  type ProviderValidationState,
  useProviderModelSettings,
} from '@hooks/settings/model/useProviderModelSettings'
import { downloadTextFile } from '@utils/dom/download.utils'
import {
  buildVelarManagedModelOptions,
  getVelarManagedModelSelectionValue,
  parseVelarManagedModelOptionValue,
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

interface UseModelSettingsReturn {
  managedByCloud: boolean
  providerCard: {
    control: ModelProviderConfigCardControl
    compatibilityNote?: string
  }
  auxiliaryCard: AuxiliaryModelSettingsCardProps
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
  const { updateManagedModelSelection } = useCloudAccount()
  const { modelProvider } = useAppConfig()
  const { providerRuntimeConfigs, setProviderRuntimeConfig } = modelProvider
  const { config: cfg, error: chatConfigError, saveState, updateConfig } = useChatConfig()
  const providerPresets = listDesktopModelProviderPresets(providerRuntimeConfigs)
  const settingsProvider =
    cloudFeatures.resolved && !cloudFeatures.managedModel && cfg.provider === 'velar'
      ? (first(
          providerPresets.filter((preset) => !preset.managedByCloud).map((preset) => preset.id)
        ) ?? cfg.provider)
      : cfg.provider
  const providerSettings = useProviderModelSettings({
    initialProvider: settingsProvider,
    providerRuntimeConfigs,
    setProviderRuntimeConfig,
    includeDebugProviders: debugFeaturesEnabled,
    includeManagedProviders: cloudFeatures.managedModel,
    t,
  })
  const providerPreset = getDesktopModelProviderPreset(
    providerSettings.provider.selected,
    providerRuntimeConfigs
  )
  const providerManifest = providerPreset
  const managedByCloud = !!providerManifest.managedByCloud
  const managedModelOptions = managedModel ? buildVelarManagedModelOptions(managedModel, t) : []
  const isProviderScriptAdapter = providerManifest.adapterKind === 'provider-script'
  const customAdapterProviderId =
    first(
      providerPresets
        .filter((preset) => preset.adapterKind === ('custom-js' satisfies ModelProviderAdapterKind))
        .map((preset) => preset.id)
    ) ?? 'custom'
  const isCustomAdapterProvider = providerManifest.adapterKind === 'custom-js'
  const canConfigureBaseURL = isCustomAdapterProvider || !!providerManifest.baseURLConfigurable
  const customRuntimeConfig = providerRuntimeConfigs.find(
    (item) => item.provider === customAdapterProviderId
  )
  const customAdapter = toNullable(customRuntimeConfig?.adapter)
  const auxiliaryCard = useAuxiliaryModelSettings()
  const applyProviderPreset = providerSettings.provider.applyPreset
  const commitModelDraft = providerSettings.model.commitDraft
  const handleProviderChange = useCallback(
    (provider: ChatProviderId): void => {
      applyProviderPreset(provider)
      const preset = getDesktopModelProviderPreset(provider, providerRuntimeConfigs)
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
    [applyProviderPreset, providerRuntimeConfigs, setProviderRuntimeConfig, updateConfig]
  )
  const handleDefaultModelCommit = useCallback(
    (value?: string): void => {
      const nextModel = commitModelDraft(value)
      if (!nextModel || providerSettings.provider.selected !== cfg.provider) return

      void updateConfig({ model: nextModel }, { persist: 'immediate' })
    },
    [cfg.provider, commitModelDraft, providerSettings.provider.selected, updateConfig]
  )
  const handleManagedModelChange = useCallback(
    (value: string): void => {
      const model = parseVelarManagedModelOptionValue(value)
      if (!model || !managedModel) return
      void updateManagedModelSelection(model).catch((error) => {
        Log.tag('cloud-account').warn(
          'Failed to update the managed model selection from settings',
          error
        )
      })
    },
    [managedModel, updateManagedModelSelection]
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
          ? getVelarManagedModelSelectionValue(managedModel)
          : providerSettings.model.draft,
      options: managedByCloud ? managedModelOptions : providerSettings.model.options,
      loading: managedByCloud ? !managedModel : providerSettings.model.catalogStatus === 'loading',
      disabled: managedByCloud ? !managedModel : providerSettings.model.disabled,
      onOpen: managedByCloud ? () => undefined : providerSettings.model.loadSuggestions,
      onChange: managedByCloud ? handleManagedModelChange : providerSettings.model.updateDraft,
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
    auxiliaryCard,
    footer: {
      saveState,
      error: chatConfigError,
    },
  }
}

export type { ProviderValidationState }
