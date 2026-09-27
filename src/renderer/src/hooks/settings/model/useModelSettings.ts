import { useCallback } from 'react'

import { first } from '@velaros-ai/core'
import type { ChatProviderId } from '@velaros-ai/model/contracts'

import {
  getDesktopModelProviderPreset,
  listDesktopModelProviderPresets,
} from '@shared/model/DesktopModelCatalog'
import type {
  AuxiliaryModelSettingsCardProps,
  ModelProviderConfigCardControl,
} from '@/components/business/model'
import { useAppConfig, useRendererPreferences } from '@/hooks/app/provider/AppConfigProvider'
import { useChatConfig } from '@/hooks/chat/config/useChatConfig'
import { useAuxiliaryModelSettings } from '@/hooks/settings/model/useAuxiliaryModelSettings'
import {
  isProviderSettingsSelectionEnabled,
  type ProviderValidationState,
  useProviderModelSettings,
} from '@/hooks/settings/model/useProviderModelSettings'
import { useI18n } from '@/i18n'
import {
  useCloudFeatureAccess,
  useCloudManagedModelConfigs,
} from '@/runtime/account/CloudAccountContext'

interface UseModelSettingsReturn {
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
  const managedModels = useCloudManagedModelConfigs()
  const { modelProvider } = useAppConfig()
  const { providerRuntimeConfigs, setProviderRuntimeConfig } = modelProvider
  const { config: cfg, error: chatConfigError, saveState, updateConfig } = useChatConfig()
  const providerPresets = listDesktopModelProviderPresets(providerRuntimeConfigs)
  const configuredProviderPreset = getDesktopModelProviderPreset(
    cfg.provider,
    providerRuntimeConfigs
  )
  const settingsProvider =
    cloudFeatures.resolved &&
    configuredProviderPreset.managedByCloud &&
    !(cloudFeatures.managedProviderIds as readonly string[]).includes(cfg.provider)
      ? (first(
          providerPresets.filter((preset) => !preset.managedByCloud).map((preset) => preset.id)
        ) ?? cfg.provider)
      : cfg.provider
  const providerSettings = useProviderModelSettings({
    initialProvider: settingsProvider,
    providerRuntimeConfigs,
    setProviderRuntimeConfig,
    includeDebugProviders: debugFeaturesEnabled,
    managedModels,
    t,
  })
  const providerPreset = getDesktopModelProviderPreset(
    providerSettings.provider.selected,
    providerRuntimeConfigs
  )
  const providerManifest = providerPreset
  const managedByCloud = !!providerManifest.managedByCloud
  const isProviderScriptAdapter = providerManifest.adapterKind === 'provider-script'
  const canConfigureBaseURL = !!providerManifest.baseURLConfigurable
  const auxiliaryCard = useAuxiliaryModelSettings()
  const applyProviderPreset = providerSettings.provider.applyPreset
  const providerOptions = providerSettings.provider.options
  const handleProviderChange = useCallback(
    (provider: ChatProviderId): void => {
      if (!isProviderSettingsSelectionEnabled(provider, providerOptions)) return

      const nextConfig = applyProviderPreset(provider)
      const preset = getDesktopModelProviderPreset(provider, providerRuntimeConfigs)
      const cloudManagedModel = managedModels.find((entry) => entry.providerId === provider)
      const defaultModel =
        cloudManagedModel?.providerId === 'velar-dev'
          ? (cloudManagedModel.defaultModel ??
            cloudManagedModel.models.find((model) => model.status === 'available')?.id ??
            '')
          : nextConfig.model
      if (preset.managedByCloud) {
        void setProviderRuntimeConfig(provider, {
          enabled: true,
          apiKey: preset.defaultApiKey ?? '',
          baseURL: '',
          defaultModel,
        })
      }
      void updateConfig(
        { ...nextConfig, model: defaultModel },
        {
          persist: 'immediate',
        }
      )
    },
    [
      applyProviderPreset,
      managedModels,
      providerOptions,
      providerRuntimeConfigs,
      setProviderRuntimeConfig,
      updateConfig,
    ]
  )
  const handleApiKeyChange = useCallback(
    (value: string): void => {
      providerSettings.apiKey.update(value)
      if (providerSettings.provider.selected !== cfg.provider) return

      void updateConfig({ apiKey: value }, { persist: 'debounced' })
    },
    [cfg.provider, providerSettings.apiKey, providerSettings.provider.selected, updateConfig]
  )
  const handleBaseURLChange = useCallback(
    (value: string): void => {
      providerSettings.baseURL.update(value)
      if (providerSettings.provider.selected !== cfg.provider) return

      void updateConfig({ baseURL: value }, { persist: 'debounced' })
    },
    [cfg.provider, providerSettings.baseURL, providerSettings.provider.selected, updateConfig]
  )
  const providerCardControl: ModelProviderConfigCardControl = {
    managedByCloud,
    provider: {
      value: providerSettings.provider.selected,
      options: providerOptions,
      onChange: handleProviderChange,
    },
    apiKey: {
      value: providerSettings.apiKey.value,
      hint: providerSettings.apiKey.hint,
      disabled: isProviderScriptAdapter,
      validationState: providerSettings.validation.currentState || undefined,
      actionLabel: providerSettings.validation.actionLabel,
      actionDisabled: providerSettings.validation.actionDisabled,
      onChange: handleApiKeyChange,
      onBlur: providerSettings.apiKey.handleBlur,
      onValidate: providerSettings.validation.handleAction,
    },
    baseURL: {
      value: providerSettings.baseURL.value,
      visible: canConfigureBaseURL,
      onChange: handleBaseURLChange,
    },
  }
  return {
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
