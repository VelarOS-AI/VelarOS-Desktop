import { useCallback, useEffect, useRef } from 'react'

import { toNullable } from '@velaros-ai/velaros/core'
import type { ChatProviderId } from '@velaros-ai/velaros/model/contracts'

import {
  getDesktopModelProviderPreset,
  listDesktopModelProviderPresets,
} from '@shared/DesktopModelCatalog'
import type { AuxiliaryModelSettingsCardProps } from '@/components/business/model/AuxiliaryModelSettingsCard'
import { type ModelProviderConfigCardControl } from '@/components/business/model/ModelProviderConfigCard'
import { useAppConfig, useRendererPreferences } from '@/hooks/app/provider/AppConfigProvider'
import type { AppConfigDomainStatus } from '@/hooks/app/provider/appContext.shared'
import { useChatConfig } from '@/hooks/chat/config/useChatConfig'
import { useAuxiliaryModelSettings } from '@/hooks/settings/model/useAuxiliaryModelSettings'
import {
  isProviderSettingsSelectionEnabled,
  type ProviderValidationState,
  useProviderModelSettings,
} from '@/hooks/settings/model/useProviderModelSettings'
import { useI18n } from '@/i18n/core/I18nContext'
import { useCloudManagedModelConfigs } from '@/runtime/account/CloudAccountContext'

interface UseModelSettingsReturn {
  auxiliaryCard: AuxiliaryModelSettingsCardProps
  providerCard: {
    control: ModelProviderConfigCardControl
    compatibilityNote?: string
  }
  footer: {
    configStatus: AppConfigDomainStatus
    saveState: ReturnType<typeof useChatConfig>['saveState']
    error: ReturnType<typeof useChatConfig>['error']
  }
}

export function useModelSettings(): UseModelSettingsReturn {
  const { t } = useI18n()
  const auxiliaryCard = useAuxiliaryModelSettings()
  const { debugFeaturesEnabled } = useRendererPreferences()
  const managedModels = useCloudManagedModelConfigs()
  const { modelProvider } = useAppConfig()
  const { providerRuntimeConfigs, setProviderRuntimeConfig } = modelProvider
  const { config: cfg, error: chatConfigError, saveState, replaceConfig } = useChatConfig()
  const providerSettings = useProviderModelSettings({
    initialProvider: toNullable(cfg?.provider),
    providerRuntimeConfigs,
    setProviderRuntimeConfig,
    includeDebugProviders: debugFeaturesEnabled,
    managedModels,
    t,
  })
  const providerPreset = listDesktopModelProviderPresets(providerRuntimeConfigs).find(
    (preset) => preset.id === providerSettings.provider.selected
  )
  const providerManifest = providerPreset
  const managedByCloud = !!providerManifest?.managedByCloud
  const isProviderScriptAdapter = providerManifest?.adapterKind === 'provider-script'
  const canConfigureBaseURL = !!providerManifest?.baseURLConfigurable
  const applyProviderPreset = providerSettings.provider.applyPreset
  const providerOptions = providerSettings.provider.options
  const selectionTicket = useRef<Nullable<object>>(null)
  useEffect(
    () => () => {
      selectionTicket.current = null
    },
    []
  )
  const handleProviderChange = useCallback(
    (provider: ChatProviderId): void => {
      if (!modelProvider.isReady || !isProviderSettingsSelectionEnabled(provider, providerOptions))
        return
      const ticket = {}
      selectionTicket.current = ticket

      const nextConfig = applyProviderPreset(provider)
      const preset = getDesktopModelProviderPreset(provider, providerRuntimeConfigs)
      const cloudManagedModel = managedModels.find((entry) => entry.providerId === provider)
      const defaultModel =
        cloudManagedModel?.providerId === 'velar-dev'
          ? (cloudManagedModel.defaultModel ??
            cloudManagedModel.models.find((model) => model.status === 'available')?.id ??
            '')
          : nextConfig.model
      const saveSelection = async (): Promise<void> => {
        if (preset.managedByCloud) {
          const result = await setProviderRuntimeConfig(provider, {
            enabled: true,
            apiKey: preset.defaultApiKey ?? '',
            baseURL: '',
            defaultModel,
          })
          if (!result.ok || selectionTicket.current !== ticket) return
        }
        await replaceConfig({ ...nextConfig, model: defaultModel })
      }
      void saveSelection()
    },
    [
      applyProviderPreset,
      managedModels,
      providerOptions,
      providerRuntimeConfigs,
      modelProvider.isReady,
      setProviderRuntimeConfig,
      replaceConfig,
    ]
  )
  const handleApiKeyChange = useCallback(
    (value: string): void => {
      providerSettings.apiKey.update(value)
    },
    [providerSettings.apiKey]
  )
  const handleBaseURLChange = useCallback(
    (value: string): void => {
      providerSettings.baseURL.update(value)
    },
    [providerSettings.baseURL]
  )
  const providerCardControl: ModelProviderConfigCardControl = {
    managedByCloud,
    provider: {
      value: providerSettings.provider.selected,
      disabled: !modelProvider.isReady || modelProvider.isSaving,
      options: providerOptions,
      onChange: handleProviderChange,
    },
    apiKey: {
      value: providerSettings.apiKey.value,
      hint: providerSettings.apiKey.hint,
      disabled: !modelProvider.isReady || !providerPreset || isProviderScriptAdapter,
      validationState: providerSettings.validation.currentState || undefined,
      actionLabel: providerSettings.validation.actionLabel,
      actionDisabled: !modelProvider.isReady || providerSettings.validation.actionDisabled,
      onChange: handleApiKeyChange,
      onBlur: providerSettings.apiKey.handleBlur,
      onValidate: providerSettings.validation.handleAction,
    },
    baseURL: {
      value: providerSettings.baseURL.value,
      visible: canConfigureBaseURL,
      disabled: !modelProvider.isReady,
      onChange: handleBaseURLChange,
    },
  }
  return {
    auxiliaryCard,
    providerCard: {
      control: providerCardControl,
    },
    footer: {
      configStatus: modelProvider,
      saveState,
      error: chatConfigError,
    },
  }
}

export type { ProviderValidationState }
